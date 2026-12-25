package service

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

type SupportSignal struct {
	User    int    `json:"user"`
	Thread  int    `json:"thread"`
	Event   string `json:"event"`
	Agent   int    `json:"agent,omitempty"`
	Data    string `json:"data,omitempty"`
	Pending int    `json:"pending,omitempty"`
	Source  string `json:"source"`
}

type supportListener struct {
	user   int
	staff  bool
	events chan SupportSignal
}

var supportBus = struct {
	sync.Mutex
	listeners map[*supportListener]bool
	source    string
}{listeners: make(map[*supportListener]bool), source: common.GetUUID()}

func SubscribeSupport(user int, staff bool) (<-chan SupportSignal, func()) {
	supportBus.Lock()
	defer supportBus.Unlock()
	n := 0
	for l := range supportBus.listeners {
		if l.user == user {
			n++
		}
	}
	if n >= 8 {
		return nil, nil
	}
	l := &supportListener{user, staff, make(chan SupportSignal, 32)}
	supportBus.listeners[l] = true
	return l.events, func() { supportBus.Lock(); delete(supportBus.listeners, l); supportBus.Unlock() }
}

func deliverSupportSignal(e SupportSignal) {
	supportBus.Lock()
	defer supportBus.Unlock()
	for l := range supportBus.listeners {
		if e.Event == "internal" && !l.staff {
			continue
		}
		if e.User != l.user && (!l.staff || e.Event == "delta") {
			continue
		}
		select {
		case l.events <- e:
		default:
		} // Recover missed invalidations via periodic HTTP sync.
	}
}

func supportTopic() string { return fmt.Sprintf("new-api:support:%d", common.RDB.Options().DB) }

func PublishSupport(t model.SupportThread, event, data string) {
	e := SupportSignal{User: t.UserID, Thread: t.ID, Agent: t.AgentID, Event: event, Data: data, Pending: t.PendingAI, Source: supportBus.source}
	deliverSupportSignal(e)
	if common.RedisEnabled && common.RDB != nil {
		b, err := common.Marshal(e)
		if err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			common.RDB.Publish(ctx, supportTopic(), b)
		}
	}
}

func StartSupport(ctx context.Context) {
	if common.RedisEnabled && common.RDB != nil {
		go func() {
			sub := common.RDB.Subscribe(ctx, supportTopic())
			defer sub.Close()
			messages := sub.Channel()
			for {
				select {
				case <-ctx.Done():
					return
				case msg, ok := <-messages:
					if !ok {
						return
					}
					var e SupportSignal
					if common.UnmarshalJsonStr(msg.Payload, &e) == nil && e.Source != supportBus.source {
						deliverSupportSignal(e)
					}
				}
			}
		}()
	}
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				cfg, err := LoadSupportSettings()
				if err != nil || !cfg.Enabled {
					continue
				}
				if err = cfg.Dispatch(now.Unix()); err != nil {
					common.SysError("support queue unavailable")
				}
				cfg.RunSupportJobs(ctx, now.Unix())
			}
		}
	}()
}
