package model

import (
	"errors"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A thread becomes a ticket on handoff without copying (or losing) its transcript.
// Public and internal activities deliberately have separate counters.
type SupportThread struct {
	ID               int    `json:"id"`
	UserID           int    `json:"user_id" gorm:"index:idx_support_owner"`
	AgentID          int    `json:"agent_id" gorm:"index:idx_support_agent"`
	Title            string `json:"title" gorm:"size:256"`
	Category         string `json:"category" gorm:"size:40"`
	Language         string `json:"language" gorm:"size:16"`
	RefKind          string `json:"ref_kind" gorm:"size:16"`
	Reference        string `json:"reference" gorm:"size:255"`
	Ticket           bool   `json:"ticket"`
	State            string `json:"state" gorm:"size:24;index:idx_support_queue"`
	Priority         int    `json:"priority"`
	WaitingSince     int64  `json:"waiting_since" gorm:"index:idx_support_queue"`
	OfferedAt        int64  `json:"-"`
	LastAgent        int    `json:"-"`
	ResolvedAt       int64  `json:"resolved_at"`
	CreatedAt        int64  `json:"created_at"`
	Modified         int64  `json:"modified" gorm:"index"`
	Rating           int    `json:"rating"`
	LastCustomer     int    `json:"last_customer"`
	LastReply        int    `json:"last_reply"`
	LastPublic       int    `json:"last_public"`
	StaffRead        int    `json:"staff_read"`
	CustomerRead     int    `json:"customer_read"`
	StaffReceived    int    `json:"staff_received"`
	CustomerReceived int    `json:"customer_received"`
	PendingAI        int    `json:"pending_ai"`
	Ahead            int64  `json:"ahead" gorm:"-"`
}

type SupportMessage struct {
	ID        int           `json:"id"`
	ThreadID  int           `json:"thread_id" gorm:"index:idx_support_history"`
	AuthorID  int           `json:"author_id"`
	Kind      string        `json:"kind" gorm:"size:24;index:idx_support_history"`
	Body      string        `json:"body" gorm:"type:text"`
	CreatedAt int64         `json:"created_at"`
	Dedup     string        `json:"-" gorm:"size:150;uniqueIndex"`
	Files     []SupportFile `json:"files,omitempty" gorm:"-"`
}

type SupportFile struct {
	ID        int    `json:"id"`
	MessageID int    `json:"-" gorm:"index"`
	Name      string `json:"name" gorm:"size:240"`
	Mime      string `json:"mime" gorm:"size:100"`
	Storage   string `json:"-" gorm:"size:64"`
}

type SupportPresence struct {
	AgentID int    `json:"agent_id" gorm:"primaryKey;autoIncrement:false"`
	Status  string `json:"status" gorm:"size:16"`
	Seen    int64  `json:"seen" gorm:"index"`
	Load    int64  `json:"load" gorm:"-"`
}

// Credentials and notification destinations never go through the public options API.
type SupportConfig struct {
	ID      int    `gorm:"primaryKey;autoIncrement:false"`
	Payload string `gorm:"type:text"`
}

// One durable delivery per channel. A failed webhook cannot cause another email.
type SupportJob struct {
	ID        int
	ThreadID  int `gorm:"index"`
	MessageID int
	Event     string `gorm:"size:32"`
	Channel   string `gorm:"size:16"`
	Due       int64  `gorm:"index"`
	Attempts  int
}

var ErrSupportLimit = errors.New("support limit reached")
var ErrSupportConflict = errors.New("support state changed")

func SupportScope(db *gorm.DB, userID int, staff bool) *gorm.DB {
	if !staff {
		return db.Where("user_id = ?", userID)
	}
	return db
}

func UpdateSupportThread(id, userID int, staff bool, fn func(*gorm.DB, *SupportThread) error) (SupportThread, error) {
	var thread SupportThread
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := SupportScope(lockForUpdate(tx), userID, staff).First(&thread, id).Error; err != nil {
			return err
		}
		if err := fn(tx, &thread); err != nil {
			return err
		}
		return tx.Model(&thread).Select("*").Updates(&thread).Error
	})
	return thread, err
}

func (s *SupportThread) Append(tx *gorm.DB, m *SupportMessage) error {
	m.ThreadID = s.ID
	if m.Dedup == "" {
		m.Dedup = common.GetUUID()
	}
	if err := tx.Create(m).Error; err != nil {
		return err
	}
	for i := range m.Files {
		m.Files[i].MessageID = m.ID
	}
	if len(m.Files) > 0 {
		if err := tx.Create(&m.Files).Error; err != nil {
			return err
		}
	}
	if m.Kind == "note" || m.Kind == "summary" || m.Kind == "audit" {
		return nil
	}
	s.Modified = m.CreatedAt
	s.LastPublic = m.ID
	switch m.Kind {
	case "customer":
		s.LastCustomer = m.ID
	case "agent", "ai":
		s.LastReply = m.ID
	}
	return nil
}

func SupportTranscript(id, before, limit int, staff bool) ([]SupportMessage, error) {
	var messages []SupportMessage
	q := DB.Where("thread_id = ?", id)
	if !staff {
		q = q.Where("kind IN ?", []string{"agent", "customer", "ai", "event"})
	}
	if before > 0 {
		q = q.Where("id < ?", before)
	}
	if err := q.Order("id DESC").Limit(limit).Find(&messages).Error; err != nil {
		return nil, err
	}
	ids := make([]int, 0, len(messages))
	byID := map[int]*SupportMessage{}
	for i := range messages {
		ids = append(ids, messages[i].ID)
		byID[messages[i].ID] = &messages[i]
	}
	if len(ids) > 0 {
		var files []SupportFile
		if err := DB.Where("message_id IN ?", ids).Find(&files).Error; err != nil {
			return nil, err
		}
		for _, f := range files {
			m := byID[f.MessageID]
			m.Files = append(m.Files, f)
		}
	}
	return messages, nil
}

func SupportReferenceOwned(userID int, kind, ref string) bool {
	if ref == "" {
		return kind == ""
	}
	if len(ref) > 255 || strings.TrimSpace(ref) != ref {
		return false
	}
	var q *gorm.DB
	switch kind {
	case "request":
		q = LOG_DB.Model(&Log{}).Where("request_id = ?", ref)
	case "order":
		q = DB.Model(&TopUp{}).Where("trade_no = ?", ref)
	case "task":
		q = DB.Model(&Task{}).Where("task_id = ?", ref)
	default:
		return false
	}
	var count int64
	return q.Where("user_id = ?", userID).Count(&count).Error == nil && count > 0
}

func SetSupportPresence(p SupportPresence) error {
	return DB.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "agent_id"}}, DoUpdates: clause.AssignmentColumns([]string{"seen", "status"})}).Create(&p).Error
}

func AvailableSupportAgents(tx *gorm.DB, now int64) ([]SupportPresence, error) {
	var agents []SupportPresence
	err := tx.Where("seen > ? AND status = ?", now-60, "online").Order("agent_id").Find(&agents).Error
	if err != nil || len(agents) == 0 {
		return agents, err
	}
	var loads []struct {
		AgentID int
		Total   int64
	}
	err = tx.Model(&SupportThread{}).Select("agent_id, count(*) AS total").Where("state IN ?", []string{"active", "offered"}).Group("agent_id").Scan(&loads).Error
	if err != nil {
		return nil, err
	}
	counts := map[int]int64{}
	for _, l := range loads {
		counts[l.AgentID] = l.Total
	}
	for i := range agents {
		agents[i].Load = counts[agents[i].AgentID]
	}
	return agents, nil
}

// Serialize capacity reservations across dispatchers as well as manual claims.
func ReserveSupportSlot(tx *gorm.DB, agentID, capacity int, online bool) error {
	var p SupportPresence
	if err := lockForUpdate(tx).First(&p, "agent_id = ?", agentID).Error; err != nil {
		return err
	}
	if online && (p.Seen <= time.Now().Unix()-60 || p.Status != "online") {
		return ErrSupportConflict
	}
	var count int64
	if err := tx.Model(&SupportThread{}).Where("agent_id = ? AND state IN ?", agentID, []string{"active", "offered"}).Count(&count).Error; err != nil {
		return err
	}
	if count >= int64(capacity) {
		return ErrSupportConflict
	}
	return nil
}

func CheckSupportLimit(tx *gorm.DB, uid int) error {
	var user User
	if err := lockForUpdate(tx).Select("id").First(&user, uid).Error; err != nil {
		return err
	}
	var count int64
	if err := tx.Model(&SupportThread{}).Where("user_id = ? AND state NOT IN ?", uid, []string{"closed", "resolved"}).Count(&count).Error; err != nil {
		return err
	}
	if count >= 5 {
		return ErrSupportLimit
	}
	return nil
}

// Manual claims are allowed from the notification drawer without going on duty.
func EnsureSupportAgent(tx *gorm.DB, uid int) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&SupportPresence{AgentID: uid, Status: "offline"}).Error
}

// Only the selected, owner-scoped record is visible to an agent. Never return
// prompts, full logs, provider IDs, payment proofs, or other account history.
type SupportReference struct {
	Status  string `json:"status"`
	Created int64  `json:"created"`
	Model   string `json:"model,omitempty"`
}

func (t SupportThread) ReferenceSummary() *SupportReference {
	if t.Reference == "" {
		return nil
	}
	switch t.RefKind {
	case "request":
		var log Log
		if LOG_DB.Select("type", "created_at", "model_name").Where("user_id = ? AND request_id = ? AND type IN ?", t.UserID, t.Reference, []int{LogTypeConsume, LogTypeError}).Order("created_at DESC").Take(&log).Error != nil {
			return nil
		}
		status := "success"
		if log.Type == LogTypeError {
			status = "failed"
		}
		return &SupportReference{Status: status, Created: log.CreatedAt, Model: log.ModelName}
	case "task":
		var task Task
		if DB.Select("status", "created_at").Where("user_id = ? AND task_id = ?", t.UserID, t.Reference).Take(&task).Error != nil {
			return nil
		}
		status := "pending"
		switch task.Status {
		case TaskStatusSuccess:
			status = "success"
		case TaskStatusFailure:
			status = "failed"
		case TaskStatusInProgress:
			status = "active"
		}
		return &SupportReference{Status: status, Created: task.CreatedAt}
	case "order":
		var order TopUp
		if DB.Select("status", "create_time").Where("user_id = ? AND trade_no = ?", t.UserID, t.Reference).Take(&order).Error != nil {
			return nil
		}
		return &SupportReference{Status: order.Status, Created: order.CreateTime}
	}
	return nil
}
