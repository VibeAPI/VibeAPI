package router

import (
	"bytes"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestTopupExportRouteRequiresAdmin(t *testing.T) {
	previousMode := gin.Mode()
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() { gin.SetMode(previousMode) })

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.AuditLog{}))

	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	previousRedis, previousRateLimit := common.RedisEnabled, common.GlobalApiRateLimitEnable
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled, common.GlobalApiRateLimitEnable = false, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMainType, previousLogType)
		common.RedisEnabled, common.GlobalApiRateLimitEnable = previousRedis, previousRateLimit
	})

	for _, role := range []int{common.RoleCommonUser, common.RoleAdminUser} {
		username, token := "user", "topup-export-user-token"
		if role == common.RoleAdminUser {
			username, token = "admin", "topup-export-admin-token"
		}
		require.NoError(t, db.Create(&model.User{
			Username: username, Role: role, Status: common.UserStatusEnabled,
			AccessToken: &token, AffCode: username, Group: "default",
		}).Error)
	}

	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name   string
		token  string
		status int
		body   string
	}{
		{name: "anonymous", status: http.StatusUnauthorized},
		{name: "ordinary user", token: "topup-export-user-token", status: http.StatusForbidden, body: "AUTH_INSUFFICIENT_PRIVILEGE"},
		// An invalid range proves the real export handler was reached without querying logs.
		{name: "admin", token: "topup-export-admin-token", status: http.StatusBadRequest, body: "invalid time range"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, "/api/log/topup/export", nil)
			if tc.token != "" {
				request.Header.Set("Authorization", "Bearer "+tc.token)
			}
			response := httptest.NewRecorder()
			engine.ServeHTTP(response, request)
			require.Equal(t, tc.status, response.Code, response.Body.String())
			if tc.body != "" {
				assert.Contains(t, response.Body.String(), tc.body)
			}
		})
	}
}

func TestSupportRoutesProtectConversationAndReceipts(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	conn, err := db.DB()
	require.NoError(t, err)
	conn.SetMaxOpenConns(1)
	defer conn.Close()
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserSession{}, &model.SupportConfig{}, &model.SupportPresence{}, &model.SupportThread{}, &model.SupportMessage{}, &model.SupportFile{}, &model.SupportJob{}, &model.AuditLog{}))
	oldDB, oldLog, oldRedis, oldAPI, oldType := model.DB, model.LOG_DB, common.RedisEnabled, common.GlobalApiRateLimitEnable, common.MainDatabaseType()
	model.DB, model.LOG_DB, common.RedisEnabled, common.GlobalApiRateLimitEnable = db, db, false, false
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	defer func() {
		model.DB, model.LOG_DB, common.RedisEnabled, common.GlobalApiRateLimitEnable = oldDB, oldLog, oldRedis, oldAPI
		common.SetMainDatabaseType(oldType)
	}()
	t.Setenv("SUPPORT_FILE_DIR", t.TempDir())
	t.Setenv("SUPPORT_S3_ENDPOINT", "")
	t.Setenv("CRYPTO_SECRET", "fixture-only")
	engine := gin.New()
	SetApiRouter(engine)
	users := []string{"customer", "other", "agent"}
	sessions := make([]string, 3)
	for i, name := range users {
		u := model.User{Username: name, AffCode: name, Status: common.UserStatusEnabled, Role: common.RoleCommonUser, AuthVersion: 1}
		require.NoError(t, db.Create(&u).Error)
		bundle, e := service.CreateLoginSession(u.Id, "password", "127.0.0.1", "support-test")
		require.NoError(t, e)
		sessions[i] = bundle.AccessToken
	}
	cfg, err := service.LoadSupportSettings()
	require.NoError(t, err)
	cfg.Staff = []int{3}
	require.NoError(t, cfg.Save())
	call := func(who int, method, path, body string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/api/support"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+sessions[who])
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		require.Equal(t, status, w.Code, w.Body.String())
		return w.Body.String()
	}
	call(1, "GET", "/threads?staff=1", "", 403)
	call(2, "GET", "/settings", "", 403)
	payload := `{"body":"Need help","category":"api","direct":true,"nonce":"ticket-1234567"}`
	created := call(0, "POST", "/threads", payload, 200)
	assert.JSONEq(t, created, call(0, "POST", "/threads", payload, 200))
	call(1, "GET", "/threads/1", "", 404)
	call(0, "POST", "/threads/1/action", `{"action":"take"}`, 409)
	call(2, "POST", "/threads/1/action?staff=1", `{"action":"take"}`, 200)
	call(2, "POST", "/threads/1/messages?staff=1", `{"body":"staff-only","note":true,"nonce":"internal-1234"}`, 200)
	call(2, "POST", "/threads/1/messages?staff=1", `{"body":"Reply","nonce":"message-12345"}`, 200)
	view := call(0, "GET", "/threads/1", "", 200)
	assert.NotContains(t, view, "staff-only")
	assert.Contains(t, view, "Reply")
	var row model.SupportThread
	require.NoError(t, db.First(&row, 1).Error)
	call(0, "POST", "/threads/1/action", fmt.Sprintf(`{"action":"read","value":%d}`, row.LastReply), 200)
	call(0, "POST", "/threads/1/action", fmt.Sprintf(`{"action":"read","value":%d}`, row.LastCustomer), 409)
	require.NoError(t, db.First(&row, 1).Error)
	assert.Equal(t, row.LastReply, row.CustomerRead)
	var upload bytes.Buffer
	form := multipart.NewWriter(&upload)
	require.NoError(t, form.WriteField("message", `{"nonce":"attachment-1","note":true}`))
	part, err := form.CreateFormFile("files", "private.txt")
	require.NoError(t, err)
	_, err = part.Write([]byte("staff attachment"))
	require.NoError(t, err)
	require.NoError(t, form.Close())
	req := httptest.NewRequest("POST", "/api/support/threads/1/messages?staff=1", &upload)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+sessions[2])
	w := httptest.NewRecorder()
	engine.ServeHTTP(w, req)
	require.Equal(t, 200, w.Code, w.Body.String())
	call(0, "GET", "/threads/1/files/1", "", 404)
	call(1, "GET", "/threads/1/files/1", "", 404)
	assert.Equal(t, "staff attachment", call(2, "GET", "/threads/1/files/1?staff=1", "", 200))
	server := httptest.NewServer(engine)
	defer server.Close()
	url := "ws" + strings.TrimPrefix(server.URL, "http") + "/api/support/live"
	_, bad, err := websocket.DefaultDialer.Dial(url, http.Header{"Origin": []string{"https://other.invalid"}})
	require.Error(t, err)
	require.NotNil(t, bad)
	assert.Equal(t, 403, bad.StatusCode)
	bad.Body.Close()
	ws, _, err := websocket.DefaultDialer.Dial(url, http.Header{"Origin": []string{server.URL}})
	require.NoError(t, err)
	defer ws.Close()
	require.NoError(t, ws.SetReadDeadline(time.Now().Add(3*time.Second)))
	require.NoError(t, ws.WriteMessage(websocket.TextMessage, []byte(sessions[0])))
	_, ready, err := ws.ReadMessage()
	require.NoError(t, err)
	assert.JSONEq(t, `{"event":"ready"}`, string(ready))
	_, err = model.RevokeAllUserSessions(1, "test")
	require.NoError(t, err)
	service.PublishSupport(row, "changed", "")
	_, _, err = ws.ReadMessage()
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "timeout")
	call(0, "GET", "/threads/1", "", 401)
}
