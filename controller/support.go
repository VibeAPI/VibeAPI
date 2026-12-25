package controller

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type supportAccess struct {
	user   int
	staff  bool
	config service.SupportSettings
}

func supportFail(c *gin.Context, code int) {
	key := "SUPPORT_REQUEST_FAILED"
	switch code {
	case 409:
		key = "SUPPORT_CONFLICT"
	case 412:
		key = "SUPPORT_KEY_REQUIRED"
	case 422:
		key = "SUPPORT_LIMIT"
	case 502:
		key = "SUPPORT_DELIVERY"
	case 400:
		if strings.HasPrefix(c.FullPath(), "/api/support/settings") {
			key = "SUPPORT_SETTINGS"
		}
	}
	c.AbortWithStatusJSON(code, gin.H{"success": false, "message": "Request failed", "code": key})
}

func supportViewer(c *gin.Context) (supportAccess, bool) {
	cfg, err := service.LoadSupportSettings()
	if err != nil {
		supportFail(c, 503)
		return supportAccess{}, false
	}
	a := supportAccess{c.GetInt("id"), c.Query("staff") == "1", cfg}
	if !cfg.Enabled || a.staff && !cfg.StaffAllowed(a.user, c.GetInt("role")) {
		supportFail(c, 403)
		return a, false
	}
	return a, true
}

func supportDecode(c *gin.Context, v any) bool {
	if common.DecodeJson(http.MaxBytesReader(c.Writer, c.Request.Body, 65536), v) != nil {
		supportFail(c, 400)
		return false
	}
	return true
}

func (a supportAccess) thread(c *gin.Context) (model.SupportThread, bool) {
	id, _ := strconv.Atoi(c.Param("id"))
	var t model.SupportThread
	if id <= 0 || model.SupportScope(model.DB, a.user, a.staff).First(&t, id).Error != nil {
		supportFail(c, 404)
		return t, false
	}
	return t, true
}

func SupportInfo(c *gin.Context) {
	cfg, err := service.LoadSupportSettings()
	if err != nil {
		supportFail(c, 503)
		return
	}
	uid := c.GetInt("id")
	staff := cfg.StaffAllowed(uid, c.GetInt("role"))
	out := gin.H{"enabled": cfg.Enabled, "staff": staff, "floating": cfg.Floating, "ai": cfg.HasAI() && cfg.Mode != "manual", "welcome": cfg.Welcome, "external_ai": cfg.HasAI() && (cfg.Mode != "manual" || cfg.Translate)}
	if cfg.Enabled {
		agents, e := cfg.Available(model.DB, time.Now().Unix())
		if e != nil {
			supportFail(c, 503)
			return
		}
		out["online"] = len(agents)
		var unread, waiting int64
		if model.DB.Model(&model.SupportThread{}).Where("user_id = ? AND last_reply > customer_read", uid).Count(&unread).Error != nil {
			supportFail(c, 503)
			return
		}
		out["unread"] = unread
		if staff {
			if model.DB.Model(&model.SupportThread{}).Where("(agent_id = ? OR agent_id = 0) AND ticket = ? AND state NOT IN ? AND (last_customer > staff_read OR state IN ?)", uid, true, []string{"closed", "resolved"}, []string{"open", "queued", "offered"}).Count(&waiting).Error != nil {
				supportFail(c, 503)
				return
			}
			out["waiting"] = waiting
			out["agents"] = agents
			out["replies"] = cfg.Replies
			out["translate"] = cfg.Translate
			out["language"] = cfg.AgentLanguage
		}
	}
	common.ApiSuccess(c, out)
}

func SupportSettings(c *gin.Context) {
	if c.Request.Method == http.MethodPut {
		var next service.SupportSettings
		if !supportDecode(c, &next) {
			return
		}
		if err := next.Save(); err != nil {
			if errors.Is(err, service.ErrSupportKey) {
				supportFail(c, 412)
				return
			}
			supportFail(c, 400)
			return
		}
	}
	cfg, err := service.LoadSupportSettings()
	if err != nil {
		supportFail(c, 503)
		return
	}
	if c.Request.Method == http.MethodPost {
		if c.Param("test") == "ai" {
			_, err = cfg.Complete(c.Request.Context(), model.SupportThread{}, "test", "Hello", "en")
		} else {
			if !cfg.Email && cfg.Webhook == "" && cfg.Feishu == "" {
				supportFail(c, 400)
				return
			}
			for _, ch := range []string{"email", "webhook", "feishu"} {
				if e := cfg.Deliver(c.Request.Context(), model.SupportJob{Channel: ch, Event: "test"}, model.SupportThread{}); e != nil {
					err = e
				}
			}
		}
		if err != nil {
			supportFail(c, 502)
			return
		}
		common.ApiSuccess(c, true)
		return
	}
	cfg.APIKey = ""
	cfg.Webhook = ""
	cfg.SigningSecret = ""
	cfg.Feishu = ""
	common.ApiSuccess(c, cfg)
}

func SupportPresence(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	if !a.staff {
		supportFail(c, 403)
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if !supportDecode(c, &input) {
		return
	}
	if !slices.Contains([]string{"online", "busy", "away", "invisible", "offline"}, input.Status) {
		supportFail(c, 400)
		return
	}
	if err := model.SetSupportPresence(model.SupportPresence{AgentID: a.user, Status: input.Status, Seen: time.Now().Unix()}); err != nil {
		supportFail(c, 503)
		return
	}
	common.ApiSuccess(c, true)
}

func SupportIndex(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	q := model.SupportScope(model.DB.Model(&model.SupportThread{}), a.user, a.staff)
	if search := strings.TrimSpace(c.Query("q")); search != "" {
		id, _ := strconv.Atoi(strings.TrimPrefix(search, "#"))
		q = q.Where("id = ? OR LOWER(title) LIKE ?", id, "%"+strings.ToLower(search)+"%")
	}
	if v := c.Query("state"); v != "" {
		q = q.Where("state = ?", v)
	}
	if a.staff {
		if c.Query("scope") != "all" && c.Query("scope") != "ai" {
			q = q.Where("ticket = ?", true)
		}
		switch c.Query("scope") {
		case "mine":
			q = q.Where("agent_id = ?", a.user)
		case "queue":
			q = q.Where("state IN ?", []string{"queued", "offered", "open"})
		case "ai":
			q = q.Where("state = ?", "ai")
		}
	}
	offset, _ := strconv.Atoi(c.Query("offset"))
	var rows []model.SupportThread
	if err := q.Order("modified DESC, id DESC").Limit(50).Offset(max(0, offset)).Find(&rows).Error; err != nil {
		supportFail(c, 500)
		return
	}
	common.ApiSuccess(c, rows)
}

func SupportDetail(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	t, ok := a.thread(c)
	if !ok {
		return
	}
	before, _ := strconv.Atoi(c.Query("before"))
	messages, err := model.SupportTranscript(t.ID, before, 60, a.staff)
	if err != nil {
		supportFail(c, 500)
		return
	}
	if t.State == "queued" {
		if err := model.DB.Model(&model.SupportThread{}).Where("state = ? AND (priority > ? OR (priority = ? AND (waiting_since < ? OR (waiting_since = ? AND id < ?))))", "queued", t.Priority, t.Priority, t.WaitingSince, t.WaitingSince, t.ID).Count(&t.Ahead).Error; err != nil {
			supportFail(c, 500)
			return
		}
	}
	out := gin.H{"thread": t, "messages": messages}
	if a.staff && before == 0 {
		out["reference"] = t.ReferenceSummary()
		var previous []struct {
			ID    int    `json:"id"`
			Title string `json:"title"`
			State string `json:"state"`
		}
		if err := model.DB.Model(&model.SupportThread{}).Select("id", "title", "state").Where("user_id = ? AND id <> ? AND ticket = ?", t.UserID, t.ID, true).Order("modified DESC,id DESC").Limit(5).Find(&previous).Error; err != nil {
			supportFail(c, 500)
			return
		}
		out["history"] = previous
	}
	common.ApiSuccess(c, out)
}

type supportPost struct {
	Body      string `json:"body"`
	Nonce     string `json:"nonce"`
	Direct    bool   `json:"direct"`
	Note      bool   `json:"note"`
	Language  string `json:"language"`
	Category  string `json:"category"`
	RefKind   string `json:"ref_kind"`
	Reference string `json:"reference"`
}

func SupportSend(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	id, _ := strconv.Atoi(c.Param("id"))
	if id < 0 || id == 0 && (a.staff || c.Param("id") != "") {
		supportFail(c, 400)
		return
	}
	var in supportPost
	files, err := receiveSupportFiles(c, &in)
	if err != nil {
		supportFail(c, 400)
		return
	}
	saved := false
	defer func() {
		if !saved {
			discardSupportFiles(files)
		}
	}()
	in.Body = strings.TrimSpace(in.Body)
	if (in.Body == "" && len(files) == 0) || utf8.RuneCountInString(in.Body) > 4000 || len(in.Nonce) < 12 || len(in.Nonce) > 64 || strings.ContainsAny(in.Nonce, "\x00\n\r:") || in.Note && !a.staff {
		supportFail(c, 400)
		return
	}
	kind := "customer"
	if a.staff {
		kind = "agent"
		if in.Note {
			kind = "note"
		}
	}
	m := model.SupportMessage{Body: in.Body, Kind: kind, AuthorID: a.user, Files: files, Dedup: fmt.Sprintf("%d:%d:%s:%s", a.user, id, kind, in.Nonce)}
	var prev model.SupportMessage
	if model.DB.Where("dedup = ? AND author_id = ?", m.Dedup, a.user).Limit(1).Find(&prev).Error != nil {
		supportFail(c, 500)
		return
	}
	if prev.ID > 0 {
		common.ApiSuccess(c, gin.H{"id": prev.ThreadID})
		return
	}
	var t model.SupportThread
	if id == 0 {
		if !slices.Contains([]string{"api", "billing", "account", "task", "other"}, in.Category) || !model.SupportReferenceOwned(a.user, in.RefKind, in.Reference) {
			supportFail(c, 400)
			return
		}
		title := []rune(in.Body)
		t = model.SupportThread{UserID: a.user, Title: string(title[:min(90, len(title))]), Category: in.Category, Language: service.SupportLanguage(in.Language), RefKind: in.RefKind, Reference: in.Reference, Priority: 1}
		err = model.DB.Transaction(func(tx *gorm.DB) error {
			if e := model.CheckSupportLimit(tx, a.user); e != nil {
				return e
			}
			if e := tx.Create(&t).Error; e != nil {
				return e
			}
			if e := a.config.CustomerMessage(tx, &t, &m, in.Direct); e != nil {
				return e
			}
			return tx.Model(&t).Select("*").Updates(&t).Error
		})
	} else {
		t, err = model.UpdateSupportThread(id, a.user, a.staff, func(tx *gorm.DB, current *model.SupportThread) error {
			if current.State == "closed" || current.State == "resolved" {
				return model.ErrSupportConflict
			}
			if !a.staff {
				return a.config.CustomerMessage(tx, current, &m, false)
			}
			if in.Note {
				return current.Append(tx, &m)
			}
			if current.AgentID != a.user || (current.State != "active" && current.State != "waiting") {
				return model.ErrSupportConflict
			}
			if current.State == "waiting" {
				if err := model.ReserveSupportSlot(tx, a.user, a.config.Capacity, false); err != nil {
					return err
				}
			}
			current.State = "active"
			if e := current.Append(tx, &m); e != nil {
				return e
			}
			return a.config.Notify(tx, current, "reply")
		})
	}
	if errors.Is(err, model.ErrSupportLimit) {
		supportFail(c, 422)
		return
	}
	if err != nil {
		supportFail(c, 409)
		return
	}
	saved = true
	if in.Note {
		service.PublishSupport(t, "internal", "")
	} else if t.State == "ai" {
		service.PublishSupport(t, "changed", "")
	} else {
		service.PublishSupport(t, "message", kind)
	}
	common.ApiSuccess(c, gin.H{"id": t.ID})
}

func SupportChange(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	var in service.SupportAction
	if !supportDecode(c, &in) {
		return
	}
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		supportFail(c, 400)
		return
	}
	if in.Action == "typing" {
		t, found := a.thread(c)
		if !found {
			return
		}
		side := "customer"
		if a.staff {
			if t.AgentID != a.user {
				supportFail(c, 403)
				return
			}
			side = "agent"
		}
		service.PublishSupport(t, "typing", side)
		common.ApiSuccess(c, true)
		return
	}
	t, err := model.UpdateSupportThread(id, a.user, a.staff, func(tx *gorm.DB, t *model.SupportThread) error {
		if in.Action == "read" || in.Action == "received" {
			var m model.SupportMessage
			if in.Value <= 0 || tx.Where("thread_id = ? AND kind IN ?", id, []string{"customer", "agent", "ai", "event"}).First(&m, in.Value).Error != nil {
				return model.ErrSupportConflict
			}
			if a.staff {
				if t.AgentID != a.user || t.State == "ai" || m.Kind != "customer" {
					return model.ErrSupportConflict
				}
				t.StaffReceived = max(t.StaffReceived, m.ID)
				if in.Action == "read" {
					t.StaffRead = max(t.StaffRead, m.ID)
				}
			} else {
				if m.Kind != "agent" && m.Kind != "ai" {
					return model.ErrSupportConflict
				}
				t.CustomerReceived = max(t.CustomerReceived, m.ID)
				if in.Action == "read" {
					t.CustomerRead = max(t.CustomerRead, m.ID)
				}
			}
			return nil
		}
		return a.config.Transition(tx, t, a.user, a.staff, in)
	})
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			supportFail(c, 404)
		} else {
			supportFail(c, 409)
		}
		return
	}
	if in.Action == "transfer" {
		service.PublishSupport(t, "assigned", "")
	} else if in.Action == "handoff" || in.Action == "leave" || in.Action == "reopen" {
		service.PublishSupport(t, "message", "customer")
	} else {
		service.PublishSupport(t, "changed", "")
	}
	common.ApiSuccess(c, t)
}

func SupportTranslate(c *gin.Context) {
	a, ok := supportViewer(c)
	if !ok {
		return
	}
	if !a.staff || !a.config.Translate {
		supportFail(c, 403)
		return
	}
	t, ok := a.thread(c)
	if !ok {
		return
	}
	var in struct {
		Text       string `json:"text"`
		ToCustomer bool   `json:"to_customer"`
	}
	if !supportDecode(c, &in) {
		return
	}
	if len(in.Text) > 24000 || in.Text == "" {
		supportFail(c, 400)
		return
	}
	lang := a.config.AgentLanguage
	if in.ToCustomer {
		lang = t.Language
	}
	result, err := a.config.Complete(c.Request.Context(), t, "translate", in.Text, lang)
	if err != nil {
		supportFail(c, 502)
		return
	}
	common.ApiSuccess(c, result)
}
