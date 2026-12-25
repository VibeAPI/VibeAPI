package service

import (
	"errors"
	"net/mail"
	"net/url"
	"os"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"gorm.io/gorm"
)

type SupportSettings struct {
	Enabled        bool              `json:"enabled"`
	Floating       bool              `json:"floating"`
	Mode           string            `json:"mode"`
	Protocol       string            `json:"protocol"`
	Endpoint       string            `json:"endpoint"`
	APIKey         string            `json:"api_key"`
	Model          string            `json:"model"`
	Instructions   string            `json:"instructions"`
	Knowledge      string            `json:"knowledge"`
	Staff          []int             `json:"staff"`
	Welcome        map[string]string `json:"welcome"`
	Replies        map[string]string `json:"replies"`
	AgentLanguage  string            `json:"agent_language"`
	AutoAssign     bool              `json:"auto_assign"`
	Translate      bool              `json:"translate"`
	Capacity       int               `json:"capacity"`
	QueueMinutes   int               `json:"queue_minutes"`
	ReopenDays     int               `json:"reopen_days"`
	Email          bool              `json:"email"`
	NotifyCustomer bool              `json:"notify_customer"`
	Address        string            `json:"address"`
	Webhook        string            `json:"webhook"`
	SigningSecret  string            `json:"signing_secret"`
	Feishu         string            `json:"feishu"`
	Clear          bool              `json:"clear,omitempty"`
}

func LoadSupportSettings() (SupportSettings, error) {
	cfg := SupportSettings{
		Enabled: true, Floating: true, Mode: "manual", Protocol: "chat", Staff: []int{},
		Welcome: map[string]string{}, Replies: map[string]string{}, AgentLanguage: "zhCN",
		AutoAssign: true, Capacity: 5, QueueMinutes: 10, ReopenDays: 7, Email: true, NotifyCustomer: true,
	}
	var row model.SupportConfig
	res := model.DB.Limit(1).Where("id = ?", 1).Find(&row)
	if res.Error != nil || res.RowsAffected == 0 {
		return cfg, res.Error
	}
	payload, err := common.DecryptSecret(row.Payload)
	if err != nil {
		return SupportSettings{}, err
	}
	if err = common.UnmarshalJsonStr(payload, &cfg); err != nil {
		return SupportSettings{}, err
	}
	return cfg, nil
}

func (s SupportSettings) StaffAllowed(id, role int) bool {
	if role >= common.RoleAdminUser {
		return authz.Can(id, role, authz.SupportManage)
	}
	return role == common.RoleCommonUser && id > 0 && slices.Contains(s.Staff, id)
}

func (s SupportSettings) AuthorizedAgent(db *gorm.DB, id int) bool {
	if id <= 0 {
		return false
	}
	var user model.User
	return db.Select("id", "status", "role").First(&user, id).Error == nil && user.Status == common.UserStatusEnabled && s.StaffAllowed(id, user.Role)
}

func (s SupportSettings) HasAI() bool { return s.Endpoint != "" && s.APIKey != "" && s.Model != "" }

var ErrSupportKey = errors.New("persistent support encryption key required")

func (s SupportSettings) Save() error {
	// Without either variable the gateway chooses a fresh key on each restart.
	if os.Getenv("CRYPTO_SECRET") == "" && os.Getenv("SESSION_SECRET") == "" {
		return ErrSupportKey
	}
	old, err := LoadSupportSettings()
	if err != nil {
		return err
	}
	if !s.Clear {
		if s.APIKey == "" && s.Endpoint == old.Endpoint {
			s.APIKey = old.APIKey
		}
		if s.Webhook == "" {
			s.Webhook = old.Webhook
		}
		if s.SigningSecret == "" && s.Webhook == old.Webhook {
			s.SigningSecret = old.SigningSecret
		}
		if s.Feishu == "" {
			s.Feishu = old.Feishu
		}
	}
	s.Clear = false
	if s.Staff == nil {
		s.Staff = []int{}
	}
	if s.Replies == nil {
		s.Replies = map[string]string{}
	}
	if s.Welcome == nil {
		s.Welcome = map[string]string{}
	}
	if s.Capacity < 1 || s.Capacity > 100 || s.QueueMinutes < 1 || s.QueueMinutes > 1440 ||
		s.ReopenDays < 1 || s.ReopenDays > 365 || len(s.Staff) > 100 {
		return model.ErrSupportConflict
	}
	if !slices.Contains([]string{"ai", "human", "manual"}, s.Mode) ||
		!slices.Contains([]string{"chat", "responses", "custom"}, s.Protocol) ||
		(s.Mode != "manual" || s.Translate) && !s.HasAI() {
		return model.ErrSupportConflict
	}
	if s.Address != "" {
		a, e := mail.ParseAddress(s.Address)
		if e != nil || a.Address != s.Address {
			return model.ErrSupportConflict
		}
	}
	for _, id := range s.Staff {
		if id <= 0 || !s.AuthorizedAgent(model.DB, id) {
			return model.ErrSupportConflict
		}
	}
	if s.Endpoint != "" {
		u, e := url.Parse(s.Endpoint)
		if e != nil || u.RawQuery != "" {
			return model.ErrSupportConflict
		}
	}
	for _, target := range []string{s.Endpoint, s.Webhook, s.Feishu} {
		if target != "" && ValidatePromptAuditEndpoint(target, false) != nil {
			return model.ErrSupportConflict
		}
	}
	b, err := common.Marshal(s)
	if err != nil || len(b) > 44000 {
		return model.ErrSupportConflict
	}
	cipher, err := common.EncryptSecret(string(b))
	if err != nil {
		return err
	}
	return model.DB.Save(&model.SupportConfig{ID: 1, Payload: cipher}).Error
}

func (s SupportSettings) Available(tx *gorm.DB, now int64) ([]model.SupportPresence, error) {
	agents, err := model.AvailableSupportAgents(tx, now)
	if err != nil {
		return nil, err
	}
	agents = slices.DeleteFunc(agents, func(p model.SupportPresence) bool { return !s.AuthorizedAgent(tx, p.AgentID) })
	slices.SortStableFunc(agents, func(a, b model.SupportPresence) int { return int(a.Load - b.Load) })
	return agents, nil
}

func (s SupportSettings) Notify(tx *gorm.DB, t *model.SupportThread, event string) error {
	var channels []string
	if s.Webhook != "" {
		channels = append(channels, "webhook")
	}
	if event == "reply" || event == "resolved" {
		if s.NotifyCustomer {
			channels = append(channels, "customer")
		}
	} else {
		if s.Email {
			channels = append(channels, "email")
		}
		if s.Feishu != "" {
			channels = append(channels, "feishu")
		}
	}
	for _, channel := range channels {
		due := time.Now().Unix()
		if event == "reply" || event == "followup" {
			due += 30
			if err := tx.Where("thread_id = ? AND channel = ? AND event = ? AND attempts = 0", t.ID, channel, event).Delete(&model.SupportJob{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Create(&model.SupportJob{ThreadID: t.ID, MessageID: t.LastPublic, Event: event, Channel: channel, Due: due}).Error; err != nil {
			return err
		}
	}
	return nil
}

func (s SupportSettings) Handoff(tx *gorm.DB, t *model.SupportThread, direct bool) error {
	now := time.Now().Unix()
	wasAI := t.State == "ai"
	t.Ticket = true
	t.LastAgent = 0
	t.PendingAI = 0
	t.State = "open"
	t.AgentID = 0
	t.WaitingSince = 0
	t.OfferedAt = 0
	if !direct {
		agents, err := s.Available(tx, now)
		if err != nil {
			return err
		}
		if len(agents) > 0 {
			t.State = "queued"
			t.WaitingSince = now
		}
	}
	if t.State == "queued" && s.QueueMinutes > 5 {
		if err := tx.Create(&model.SupportJob{ThreadID: t.ID, MessageID: t.LastCustomer, Event: "escalate", Channel: "queue", Due: now + 300}).Error; err != nil {
			return err
		}
	}
	if wasAI && s.Mode != "manual" && s.HasAI() {
		if err := tx.Create(&model.SupportJob{ThreadID: t.ID, MessageID: t.LastCustomer, Channel: "summary", Due: now}).Error; err != nil {
			return err
		}
	}
	if err := t.Append(tx, &model.SupportMessage{Kind: "event", Body: t.State}); err != nil {
		return err
	}
	return s.Notify(tx, t, "request")
}

func (s SupportSettings) CustomerMessage(tx *gorm.DB, t *model.SupportThread, m *model.SupportMessage, direct bool) error {
	if err := t.Append(tx, m); err != nil {
		return err
	}
	if t.State == "" && (direct || len(m.Files) > 0 || s.Mode == "manual" || !s.HasAI() || t.Category == "billing" || t.Category == "account") {
		return s.Handoff(tx, t, direct)
	}
	if t.State == "" {
		if s.Mode == "human" {
			agents, err := s.Available(tx, time.Now().Unix())
			if err != nil {
				return err
			}
			if len(agents) > 0 {
				return s.Handoff(tx, t, false)
			}
		}
		t.State = "ai"
	}
	if t.State == "ai" {
		if s.Mode == "manual" || len(m.Files) > 0 || !s.HasAI() {
			return s.Handoff(tx, t, false)
		}
		t.PendingAI = m.ID
		return tx.Create(&model.SupportJob{ThreadID: t.ID, MessageID: m.ID, Channel: "ai", Due: time.Now().Unix()}).Error
	}
	if t.State == "waiting" {
		if !s.AuthorizedAgent(tx, t.AgentID) {
			return s.Handoff(tx, t, false)
		}
		if e := model.ReserveSupportSlot(tx, t.AgentID, s.Capacity, true); e != nil {
			if errors.Is(e, model.ErrSupportConflict) || errors.Is(e, gorm.ErrRecordNotFound) {
				return s.Handoff(tx, t, false)
			}
			return e
		}
		t.State = "active"
	}
	return s.Notify(tx, t, "followup")
}

type SupportAction struct {
	Action string `json:"action"`
	Value  int    `json:"value"`
}

func (s SupportSettings) Transition(tx *gorm.DB, t *model.SupportThread, uid int, staff bool, a SupportAction) error {
	now := time.Now().Unix()
	owner := staff && t.AgentID == uid
	done := t.State == "resolved" || t.State == "closed"
	switch a.Action {
	case "handoff", "leave":
		if staff || !(t.State == "ai" || a.Action == "leave" && (t.State == "queued" || t.State == "offered")) {
			return model.ErrSupportConflict
		}
		return s.Handoff(tx, t, a.Action == "leave")
	case "cancel":
		if staff || (t.State != "queued" && t.State != "offered") {
			return model.ErrSupportConflict
		}
		t.AgentID = 0
		t.WaitingSince = 0
		t.OfferedAt = 0
		t.State = "closed"
	case "take":
		if !staff || done || t.AgentID != 0 && (!owner || t.State != "offered") {
			return model.ErrSupportConflict
		}
		if !owner {
			if err := model.EnsureSupportAgent(tx, uid); err != nil {
				return err
			}
			if err := model.ReserveSupportSlot(tx, uid, s.Capacity, false); err != nil {
				return err
			}
		}
		if t.State == "ai" && s.HasAI() {
			if err := tx.Create(&model.SupportJob{ThreadID: t.ID, MessageID: t.LastCustomer, Channel: "summary", Due: now}).Error; err != nil {
				return err
			}
		}
		t.Ticket = true
		t.AgentID = uid
		t.PendingAI = 0
		t.State = "active"
		t.OfferedAt = 0
		t.WaitingSince = 0
	case "transfer":
		if !owner || done || a.Value == uid || !s.AuthorizedAgent(tx, a.Value) {
			return model.ErrSupportConflict
		}
		if err := model.ReserveSupportSlot(tx, a.Value, s.Capacity, true); err != nil {
			return err
		}
		t.AgentID = a.Value
		t.State = "offered"
		t.OfferedAt = now
		t.WaitingSince = now
	case "priority":
		if !staff || done || a.Value == t.Priority || a.Value < 0 || a.Value > 3 {
			return model.ErrSupportConflict
		}
		t.Priority = a.Value
		if err := t.Append(tx, &model.SupportMessage{AuthorID: uid, Kind: "audit", Body: "priority"}); err != nil {
			return err
		}
		if a.Value == 3 {
			return s.Notify(tx, t, "urgent")
		}
		return nil
	case "waiting":
		if !owner || t.State != "active" {
			return model.ErrSupportConflict
		}
		t.State = "waiting"
	case "resolve":
		if done || staff && !owner {
			return model.ErrSupportConflict
		}
		t.State = "resolved"
		t.ResolvedAt = now
		t.PendingAI = 0
		t.WaitingSince = 0
		t.OfferedAt = 0
	case "reopen":
		if t.State != "resolved" || now >= t.ResolvedAt+int64(s.ReopenDays)*86400 {
			return model.ErrSupportConflict
		}
		if err := model.CheckSupportLimit(tx, t.UserID); err != nil {
			return err
		}
		t.ResolvedAt = 0
		return s.Handoff(tx, t, true)
	case "close":
		if t.State != "resolved" {
			return model.ErrSupportConflict
		}
		t.State = "closed"
	case "rate":
		if staff || !done || a.Value < 1 || a.Value > 5 {
			return model.ErrSupportConflict
		}
		t.Rating = a.Value
		return nil
	default:
		return model.ErrSupportConflict
	}
	if err := t.Append(tx, &model.SupportMessage{AuthorID: uid, Kind: "event", Body: t.State}); err != nil {
		return err
	}
	if a.Action == "transfer" {
		return s.Notify(tx, t, "transfer")
	}
	if a.Action == "resolve" && staff {
		return s.Notify(tx, t, "resolved")
	}
	return nil
}

func (s SupportSettings) Dispatch(now int64) error {
	var pending []model.SupportThread
	cutoff := now - int64(s.ReopenDays)*86400
	live := model.DB.Model(&model.SupportPresence{}).Select("agent_id").Where("seen > ? AND status <> ?", now-120, "offline")
	// Keep stale/expired work separate so a full queue cannot starve the timeout sweep.
	if err := model.DB.Where("(state = ? AND offered_at <= ?) OR (state = ? AND resolved_at <= ?) OR (state = ? AND modified <= ? AND agent_id NOT IN (?)) OR (state = ? AND waiting_since <= ?)", "offered", now-30, "resolved", cutoff, "active", now-120, live, "queued", now-int64(s.QueueMinutes)*60).Order("id").Limit(200).Find(&pending).Error; err != nil {
		return err
	}
	var queue []model.SupportThread
	if err := model.DB.Where("state = ? AND waiting_since > ?", "queued", now-int64(s.QueueMinutes)*60).Order("priority DESC, waiting_since, id").Limit(200).Find(&queue).Error; err != nil {
		return err
	}
	pending = append(pending, queue...)
	if len(pending) == 0 {
		return nil
	}
	agents, err := s.Available(model.DB, now)
	if err != nil {
		return err
	}
	for _, item := range pending {
		if item.State == "queued" && len(agents) > 0 && now-item.WaitingSince < int64(s.QueueMinutes)*60 && (!s.AutoAssign || !slices.ContainsFunc(agents, func(p model.SupportPresence) bool { return p.Load < int64(s.Capacity) && p.AgentID != item.LastAgent })) {
			continue
		}
		if item.State == "active" {
			var n int64
			if err := model.DB.Model(&model.SupportPresence{}).Where("agent_id = ? AND seen > ? AND status <> ?", item.AgentID, now-120, "offline").Count(&n).Error; err != nil {
				return err
			}
			if n != 0 && s.AuthorizedAgent(model.DB, item.AgentID) {
				continue
			}
		}
		updated, e := model.UpdateSupportThread(item.ID, 0, true, func(tx *gorm.DB, t *model.SupportThread) error {
			if t.State != item.State || t.AgentID != item.AgentID || t.Modified != item.Modified {
				return model.ErrSupportConflict
			}
			switch t.State {
			case "resolved":
				t.State = "closed"
			case "active", "offered":
				if t.State == "active" {
					t.WaitingSince = now
				}
				t.LastAgent = t.AgentID
				t.AgentID = 0
				t.State = "queued"
				t.OfferedAt = 0
			case "queued":
				slices.SortStableFunc(agents, func(a, b model.SupportPresence) int { return int(a.Load - b.Load) })
				if len(agents) == 0 || now-t.WaitingSince >= int64(s.QueueMinutes)*60 {
					t.State = "open"
					t.WaitingSince = 0
					if err := s.Notify(tx, t, "timeout"); err != nil {
						return err
					}
				} else {
					if !s.AutoAssign {
						return model.ErrSupportConflict
					}
					for i, p := range agents {
						if p.Load >= int64(s.Capacity) || p.AgentID == t.LastAgent {
							continue
						}
						if err := model.ReserveSupportSlot(tx, p.AgentID, s.Capacity, true); err != nil {
							return err
						}
						t.AgentID = p.AgentID
						t.State = "offered"
						t.OfferedAt = now
						agents[i].Load++
						break
					}
					if t.AgentID == 0 {
						return model.ErrSupportConflict
					}
				}
			}
			return t.Append(tx, &model.SupportMessage{Kind: "event", Body: t.State})
		})
		if e == nil {
			if updated.State == "offered" {
				PublishSupport(updated, "assigned", "")
			} else {
				PublishSupport(updated, "changed", "")
			}
		} else if !errors.Is(e, model.ErrSupportConflict) {
			return e
		}
	}
	return nil
}
