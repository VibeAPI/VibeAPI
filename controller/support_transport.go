package controller

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func discardSupportFiles(files []model.SupportFile) {
	for _, f := range files {
		store, err := service.NewSupportStorage(strings.HasPrefix(f.Storage, "s3:"))
		if err == nil {
			store.Discard(f.Storage)
		}
	}
}

func receiveSupportFiles(c *gin.Context, input *supportPost) (files []model.SupportFile, err error) {
	if c.ContentType() != "multipart/form-data" {
		return nil, common.DecodeJson(http.MaxBytesReader(c.Writer, c.Request.Body, 65536), input)
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 52<<20)
	if err = c.Request.ParseMultipartForm(1 << 20); err != nil {
		return nil, err
	}
	form := c.Request.MultipartForm
	defer form.RemoveAll()
	defer func() {
		if err != nil {
			discardSupportFiles(files)
		}
	}()
	if err = common.UnmarshalJsonStr(c.PostForm("message"), input); err != nil {
		return nil, err
	}
	if len(form.File["files"]) > 5 {
		return nil, model.ErrSupportConflict
	}
	store, err := service.NewSupportStorage(os.Getenv("SUPPORT_S3_ENDPOINT") != "")
	if err != nil {
		return nil, err
	}
	for _, fh := range form.File["files"] {
		if fh.Size <= 0 || fh.Size > service.MaxSupportFileBytes || len(fh.Filename) > 240 || strings.ContainsAny(fh.Filename, "\r\n/\\") {
			return files, model.ErrSupportConflict
		}
		src, e := fh.Open()
		if e != nil {
			return files, e
		}
		defer src.Close()
		var sample [512]byte
		n, e := io.ReadFull(src, sample[:])
		if e != nil && !errors.Is(e, io.ErrUnexpectedEOF) {
			return files, e
		}
		typ := http.DetectContentType(sample[:n])
		allowed := map[string]string{"image/png": ".png", "image/jpeg": ".jpg .jpeg", "image/webp": ".webp", "application/pdf": ".pdf", "text/plain; charset=utf-8": ".txt .log .json"}
		ext := strings.ToLower(filepath.Ext(fh.Filename))
		if ext == "" || !strings.Contains(" "+allowed[typ]+" ", " "+ext+" ") {
			return files, model.ErrSupportConflict
		}
		name, e := store.Save(c.Request.Context(), src, fh.Size)
		if e != nil {
			return files, e
		}
		files = append(files, model.SupportFile{Name: fh.Filename, Mime: typ, Storage: name})
	}
	return files, nil
}

func SupportDownload(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	t, ok := a.thread(c)
	if !ok {
		return
	}
	id, _ := strconv.Atoi(c.Param("file"))
	var f model.SupportFile
	q := model.DB.Model(&model.SupportMessage{}).Select("id").Where("thread_id = ?", t.ID)
	if !a.staff {
		q = q.Where("kind IN ?", []string{"agent", "customer"})
	}
	if id <= 0 || model.DB.Where("message_id IN (?)", q).First(&f, id).Error != nil {
		supportFail(c, 404)
		return
	}
	store, err := service.NewSupportStorage(strings.HasPrefix(f.Storage, "s3:"))
	if err != nil {
		supportFail(c, 503)
		return
	}
	body, err := store.Open(c.Request.Context(), f.Storage)
	if err != nil {
		supportFail(c, 404)
		return
	}
	defer body.Close()
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": f.Name}))
	c.Header("Content-Type", "application/octet-stream")
	_, _ = io.Copy(c.Writer, io.LimitReader(body, service.MaxSupportFileBytes))
}

// Browsers cannot set the dashboard Authorization header during upgrade.
// Authenticate the first frame; never put tokens in URLs or subprotocols.
func SupportSocket(c *gin.Context) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool {
		u, err := url.Parse(r.Header.Get("Origin"))
		return err == nil && u.User == nil && strings.EqualFold(u.Host, r.Host) && (u.Scheme == "https" || u.Scheme == "http" && r.TLS == nil)
	}}
	ws, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(8192)
	_ = ws.SetReadDeadline(time.Now().Add(5 * time.Second))
	kind, b, err := ws.ReadMessage()
	if err != nil || kind != websocket.TextMessage {
		return
	}
	token := string(b)
	identity, err := service.ParseAccessToken(token)
	if err != nil {
		return
	}
	_, user, err := service.ValidateLoginSession(identity)
	if err != nil || user.Status != common.UserStatusEnabled {
		return
	}
	cfg, err := service.LoadSupportSettings()
	if err != nil || !cfg.Enabled {
		return
	}
	staff := cfg.StaffAllowed(identity.UserID, user.Role)
	signals, stop := service.SubscribeSupport(identity.UserID, staff)
	if stop == nil {
		return
	}
	defer stop()
	if ws.WriteMessage(websocket.TextMessage, []byte(`{"event":"ready"}`)) != nil {
		return
	}
	_ = ws.SetReadDeadline(time.Now().Add(55 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(55 * time.Second)) })
	done := make(chan struct{})
	go func() { defer close(done); _, _, _ = ws.ReadMessage() }()
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	valid := func() bool {
		if _, err := service.ParseAccessToken(token); err != nil {
			return false
		}
		_, current, err := service.ValidateLoginSession(identity)
		if err != nil {
			return false
		}
		latest, err := service.LoadSupportSettings()
		return err == nil && latest.Enabled && latest.StaffAllowed(identity.UserID, current.Role) == staff
	}
	for {
		select {
		case <-done:
			return
		case <-tick.C:
			if !valid() {
				return
			}
			if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
				return
			}
		case e := <-signals:
			if !valid() {
				return
			}
			e.Source = ""
			raw, err := common.Marshal(e)
			if err != nil {
				return
			}
			_ = ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if ws.WriteMessage(websocket.TextMessage, raw) != nil {
				return
			}
		}
	}
}
