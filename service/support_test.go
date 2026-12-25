package service

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func supportFixture(t *testing.T) (SupportSettings, model.SupportThread) {
	t.Helper()
	u := setupAuthSessionTestDB(t)
	db := model.DB
	require.NoError(t, db.AutoMigrate(&model.SupportConfig{}, &model.SupportMessage{}, &model.SupportThread{}, &model.SupportFile{}, &model.SupportPresence{}, &model.SupportJob{}))
	cfg, err := LoadSupportSettings()
	require.NoError(t, err)
	for _, name := range []string{"alice", "bob"} {
		agent := model.User{Username: name, AffCode: name, Status: common.UserStatusEnabled, Role: common.RoleCommonUser}
		require.NoError(t, db.Create(&agent).Error)
		cfg.Staff = append(cfg.Staff, agent.Id)
	}
	thread := model.SupportThread{UserID: u.Id, Language: "ja", Priority: 1}
	require.NoError(t, db.Create(&thread).Error)
	return cfg, thread
}

func TestSupportQueueAndTranscript(t *testing.T) {
	cfg, thread := supportFixture(t)
	cfg.Webhook = "https://example.invalid/alerts"
	cfg.Capacity = 1
	agent, other := cfg.Staff[0], cfg.Staff[1]
	now := time.Now().Unix()
	require.NoError(t, model.SetSupportPresence(model.SupportPresence{AgentID: agent, Seen: now, Status: "online"}))
	current, err := model.UpdateSupportThread(thread.ID, thread.UserID, false, func(tx *gorm.DB, row *model.SupportThread) error {
		return cfg.CustomerMessage(tx, row, &model.SupportMessage{Kind: "customer", Body: "支払い", AuthorID: thread.UserID}, false)
	})
	require.NoError(t, err)
	assert.Equal(t, "queued", current.State)
	assert.True(t, current.Ticket)
	var deliveries []string
	require.NoError(t, model.DB.Model(&model.SupportJob{}).Pluck("channel", &deliveries).Error)
	assert.ElementsMatch(t, []string{"email", "webhook", "queue"}, deliveries)
	require.NoError(t, cfg.Dispatch(now))
	require.NoError(t, model.DB.First(&current, thread.ID).Error)
	assert.Equal(t, "offered", current.State)
	assert.Equal(t, agent, current.AgentID)
	transition := func(id int, staff bool, action string, value int) error {
		_, e := model.UpdateSupportThread(thread.ID, id, staff, func(tx *gorm.DB, row *model.SupportThread) error {
			return cfg.Transition(tx, row, id, staff, SupportAction{action, value})
		})
		return e
	}
	require.ErrorIs(t, transition(other, true, "take", 0), model.ErrSupportConflict)
	require.NoError(t, transition(agent, true, "take", 0))
	assert.ErrorIs(t, transition(other, false, "resolve", 0), gorm.ErrRecordNotFound)
	assert.ErrorIs(t, transition(thread.UserID, false, "priority", 3), model.ErrSupportConflict)
	require.NoError(t, current.Append(model.DB, &model.SupportMessage{Kind: "note", AuthorID: agent, Body: "staff-only", Files: []model.SupportFile{{Name: "private.txt"}}}))
	for _, staff := range []bool{false, true} {
		history, e := model.SupportTranscript(thread.ID, 0, 60, staff)
		require.NoError(t, e)
		if staff {
			require.Equal(t, "staff-only", history[0].Body)
			require.Len(t, history[0].Files, 1)
		} else {
			for _, entry := range history {
				assert.NotEqual(t, "staff-only", entry.Body)
				assert.Empty(t, entry.Files)
			}
		}
	}
	require.NoError(t, transition(agent, true, "waiting", 0))
	require.NoError(t, transition(agent, true, "resolve", 0))
	require.NoError(t, transition(thread.UserID, false, "reopen", 0))
	require.NoError(t, transition(thread.UserID, false, "resolve", 0))
	require.NoError(t, cfg.Dispatch(now+int64(cfg.ReopenDays+1)*86400))
	assert.ErrorIs(t, transition(thread.UserID, false, "reopen", 0), model.ErrSupportConflict)
}

func TestSupportAgentAndWebhook(t *testing.T) {
	cfg, thread := supportFixture(t)
	cfg.Mode = "ai"
	cfg.Model = "fixture"
	cfg.APIKey = "test-only"
	cfg.SigningSecret = "hook-test"
	cfg.AgentLanguage = "en"
	var deliveries []string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		assert.NotContains(t, string(b), "sk-sensitive")
		assert.NotContains(t, string(b), "staff-only")
		switch r.URL.Path {
		case "/chat/completions":
			assert.Equal(t, "Bearer test-only", r.Header.Get("Authorization"))
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\ndata: [DONE]\n\n")
		case "/responses":
			fmt.Fprint(w, `{"output":[{"content":[{"text":"translated"}]}]}`)
		case "/custom":
			fmt.Fprint(w, `{"handoff":true}`)
		case "/hook":
			assert.Empty(t, r.Header.Get("Authorization"))
			assert.Equal(t, generateSignature(cfg.SigningSecret, b), r.Header.Get("X-Webhook-Signature"))
			assert.NotContains(t, string(b), "hello")
			assert.Contains(t, string(b), "support.request")
			deliveries = append(deliveries, "webhook")
		case "/feishu":
			assert.Contains(t, string(b), `"msg_type":"text"`)
			deliveries = append(deliveries, "feishu")
			fmt.Fprint(w, `{"code":0}`)
		default:
			w.WriteHeader(503)
		}
	}))
	defer srv.Close()
	old := supportClient
	supportClient = srv.Client()
	defer func() { supportClient = old }()
	cfg.Endpoint = srv.URL
	cfg.Webhook = srv.URL + "/hook"
	cfg.Feishu = srv.URL + "/feishu"
	require.NoError(t, thread.Append(model.DB, &model.SupportMessage{Kind: "note", Body: "staff-only"}))
	row, err := model.UpdateSupportThread(thread.ID, thread.UserID, false, func(tx *gorm.DB, r *model.SupportThread) error {
		return cfg.CustomerMessage(tx, r, &model.SupportMessage{Kind: "customer", Body: "hello sk-sensitive"}, false)
	})
	require.NoError(t, err)
	assert.False(t, row.Ticket)
	assert.Equal(t, "ai", row.State)
	var job model.SupportJob
	require.NoError(t, model.DB.First(&job).Error)
	ctx := context.Background()
	require.NoError(t, cfg.processSupportJob(ctx, job))
	require.NoError(t, cfg.processSupportJob(ctx, job))
	history, err := model.SupportTranscript(row.ID, 0, 20, false)
	require.NoError(t, err)
	require.Len(t, history, 2)
	assert.Equal(t, "hello", history[0].Body)
	cfg.Protocol = "responses"
	reply, err := cfg.Complete(ctx, row, "translate", "hi", "ja")
	require.NoError(t, err)
	assert.Equal(t, "translated", reply)
	cfg.Protocol = "custom"
	cfg.Endpoint = srv.URL + "/custom"
	_, err = cfg.Complete(ctx, row, "ai", "", "ja")
	require.Error(t, err)
	for _, channel := range []string{"webhook", "feishu"} {
		require.NoError(t, cfg.Deliver(ctx, model.SupportJob{Channel: channel, Event: "request"}, row))
	}
	assert.Equal(t, []string{"webhook", "feishu"}, deliveries)
	cfg.Webhook = srv.URL + "/failure"
	assert.Error(t, cfg.Deliver(ctx, model.SupportJob{Channel: "webhook"}, row))
}

func TestSupportDelayedNotifications(t *testing.T) {
	var alerts []string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Content struct {
				Text string `json:"text"`
			} `json:"content"`
			Type string `json:"type"`
		}
		assert.NoError(t, common.DecodeJson(r.Body, &body))
		alerts = append(alerts, body.Content.Text+body.Type)
		fmt.Fprint(w, `{"code":0}`)
	}))
	defer srv.Close()
	old := supportClient
	supportClient = srv.Client()
	defer func() { supportClient = old }()
	cfg := SupportSettings{Feishu: srv.URL, Webhook: srv.URL, AgentLanguage: "zh-TW"}
	row := model.SupportThread{ID: 17, State: "active", StaffRead: 8, Title: "private customer question"}
	for _, event := range []string{"followup", "transfer", "escalate", "timeout", "urgent"} {
		require.NoError(t, cfg.Deliver(t.Context(), model.SupportJob{Event: event, Channel: "feishu", MessageID: 8}, row))
	}
	row.State = "closed"
	require.NoError(t, cfg.Deliver(t.Context(), model.SupportJob{Event: "request", Channel: "feishu"}, row))
	require.NoError(t, cfg.Deliver(t.Context(), model.SupportJob{Event: "followup", Channel: "webhook", MessageID: 8}, row))
	require.Len(t, alerts, 2)
	assert.Contains(t, alerts[0], "緊急工單，請儘快處理 #17")
	assert.NotContains(t, alerts[0], row.Title)
	assert.Equal(t, "support.followup", alerts[1])
}

func TestSupportSMTPNotification(t *testing.T) {
	cfg, thread := supportFixture(t)
	cfg.Address = "support@example.org"
	cfg.AgentLanguage = "zhCN"
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	defer listener.Close()
	oldServer, oldPort, oldFrom, account, ssl, start := common.SMTPServer, common.SMTPPort, common.SMTPFrom, common.SMTPAccount, common.SMTPSSLEnabled, common.SMTPStartTLSEnabled
	defer func() {
		common.SMTPServer, common.SMTPPort, common.SMTPFrom, common.SMTPAccount, common.SMTPSSLEnabled, common.SMTPStartTLSEnabled = oldServer, oldPort, oldFrom, account, ssl, start
	}()
	common.SMTPServer, common.SMTPPort, common.SMTPFrom, common.SMTPAccount, common.SMTPSSLEnabled, common.SMTPStartTLSEnabled = "127.0.0.1", listener.Addr().(*net.TCPAddr).Port, "test@example.org", "", false, false
	received := make(chan string, 1)
	go func() {
		c, e := listener.Accept()
		if e != nil {
			return
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		rd := textproto.NewReader(bufio.NewReader(c))
		fmt.Fprint(c, "220 local ESMTP\r\n")
		for {
			line, e := rd.ReadLine()
			if e != nil {
				return
			}
			switch {
			case line == "DATA":
				fmt.Fprint(c, "354 proceed\r\n")
				body, e := rd.ReadDotBytes()
				if e != nil {
					return
				}
				received <- string(body)
			case line == "QUIT":
				fmt.Fprint(c, "221 bye\r\n")
				return
			case strings.HasPrefix(line, "RCPT TO:"):
				assert.Contains(t, line, cfg.Address)
			}
			fmt.Fprint(c, "250 ok\r\n")
		}
	}()
	require.NoError(t, cfg.Deliver(context.Background(), model.SupportJob{Channel: "email", Event: "request"}, thread))
	body := <-received
	assert.Contains(t, body, "新的客服请求")
	assert.Contains(t, body, "/support?id=")
	assert.NotContains(t, body, "staff-only")
}

func TestSupportPrivateAttachments(t *testing.T) {
	t.Setenv("SUPPORT_FILE_DIR", t.TempDir())
	local, err := NewSupportStorage(false)
	require.NoError(t, err)
	for _, store := range []*SupportStorage{local, {bucket: "private", client: &corporateProofObjectClientStub{}}} {
		content := "private screenshot"
		name, e := store.Save(t.Context(), strings.NewReader(content), int64(len(content)))
		require.NoError(t, e)
		body, e := store.Open(t.Context(), name)
		require.NoError(t, e)
		raw, e := io.ReadAll(body)
		require.NoError(t, e)
		require.NoError(t, body.Close())
		assert.Equal(t, content, string(raw))
		store.Discard(name)
	}
}

func TestSupportTimeoutAndLateAIReply(t *testing.T) {
	cfg, row := supportFixture(t)
	cfg.Mode = "ai"
	cfg.APIKey = "test-only"
	cfg.Model = "fixture"
	agent := cfg.Staff[0]
	now := time.Now().Unix()
	require.NoError(t, model.SetSupportPresence(model.SupportPresence{AgentID: agent, Seen: now, Status: "online"}))
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := model.UpdateSupportThread(row.ID, row.UserID, false, func(tx *gorm.DB, current *model.SupportThread) error {
			return cfg.Transition(tx, current, row.UserID, false, SupportAction{Action: "handoff"})
		})
		assert.NoError(t, err)
		fmt.Fprint(w, `{"choices":[{"message":{"content":"late answer"}}]}`)
	}))
	defer srv.Close()
	old := supportClient
	supportClient = srv.Client()
	defer func() { supportClient = old }()
	cfg.Endpoint = srv.URL
	_, err := model.UpdateSupportThread(row.ID, row.UserID, false, func(tx *gorm.DB, current *model.SupportThread) error {
		return cfg.CustomerMessage(tx, current, &model.SupportMessage{Kind: "customer", Body: "help"}, false)
	})
	require.NoError(t, err)
	var job model.SupportJob
	require.NoError(t, model.DB.First(&job).Error)
	require.NoError(t, cfg.processSupportJob(t.Context(), job))
	require.NoError(t, model.DB.First(&row, row.ID).Error)
	require.Equal(t, "queued", row.State)
	assert.Zero(t, row.PendingAI)
	assert.Zero(t, row.LastReply)
	require.NoError(t, cfg.Dispatch(now+int64(cfg.QueueMinutes+1)*60))
	require.NoError(t, model.DB.First(&row, row.ID).Error)
	assert.Equal(t, "open", row.State)
	assert.Zero(t, row.AgentID)
	var count int64
	require.NoError(t, model.DB.Model(&model.SupportJob{}).Where("event = ? AND channel = ?", "timeout", "email").Count(&count).Error)
	assert.EqualValues(t, 1, count)
}
