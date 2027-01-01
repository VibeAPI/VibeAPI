package model

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestInsertWithTxPersistsInviterId(t *testing.T) {
	setupUserUpdateTestState(t)

	inviter := &User{
		Username: "oauth-inviter",
		AffCode:  "inviter-aff-1",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(inviter).Error)

	invitee := &User{
		Username: "oauth-invitee",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return invitee.InsertWithTx(tx, inviter.Id)
	}))

	var stored User
	require.NoError(t, DB.First(&stored, invitee.Id).Error)
	assert.Equal(t, inviter.Id, stored.InviterId)
}

func TestInsertWithTxKeepsZeroForEmptyOrInvalidInviterId(t *testing.T) {
	setupUserUpdateTestState(t)

	cases := []struct {
		name      string
		username  string
		inviterId int
	}{
		{name: "zero inviter", username: "oauth-no-inviter", inviterId: 0},
		{name: "negative inviter", username: "oauth-negative-inviter", inviterId: -1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			user := &User{
				Username: tc.username,
				Role:     common.RoleCommonUser,
				Status:   common.UserStatusEnabled,
			}
			require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
				return user.InsertWithTx(tx, tc.inviterId)
			}))

			var stored User
			require.NoError(t, DB.First(&stored, user.Id).Error)
			assert.Zero(t, stored.InviterId)
		})
	}
}

func TestInsertWithTxPreservesExistingInviterIdAndBlocksSelfInvite(t *testing.T) {
	setupUserUpdateTestState(t)

	firstInviter := &User{
		Username: "first-inviter",
		AffCode:  "inviter-first",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	secondInviter := &User{
		Username: "second-inviter",
		AffCode:  "inviter-second",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(firstInviter).Error)
	require.NoError(t, DB.Create(secondInviter).Error)

	preset := &User{
		Username:  "preset-inviter-user",
		InviterId: firstInviter.Id,
		Role:      common.RoleCommonUser,
		Status:    common.UserStatusEnabled,
	}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return preset.InsertWithTx(tx, secondInviter.Id)
	}))

	var storedPreset User
	require.NoError(t, DB.First(&storedPreset, preset.Id).Error)
	assert.Equal(t, firstInviter.Id, storedPreset.InviterId)

	selfInvite := &User{
		Id:       9001,
		Username: "self-invite-user",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return selfInvite.InsertWithTx(tx, selfInvite.Id)
	}))

	var storedSelf User
	require.NoError(t, DB.First(&storedSelf, selfInvite.Id).Error)
	assert.Zero(t, storedSelf.InviterId)

	// Preset self-invite or negative preset must also be cleared instead of bypassing checks.
	presetSelf := &User{
		Id:        9002,
		Username:  "preset-self-invite-user",
		InviterId: 9002,
		Role:      common.RoleCommonUser,
		Status:    common.UserStatusEnabled,
	}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return presetSelf.InsertWithTx(tx, 0)
	}))

	var storedPresetSelf User
	require.NoError(t, DB.First(&storedPresetSelf, presetSelf.Id).Error)
	assert.Zero(t, storedPresetSelf.InviterId)
}

func TestInsertRewardsValidatedEffectiveInviterOnly(t *testing.T) {
	setupUserUpdateTestState(t)

	prevQuotaInviter := common.QuotaForInviter
	prevQuotaInvitee := common.QuotaForInvitee
	ps := operation_setting.GetPaymentSetting()
	prevCompliance := ps.ComplianceConfirmed
	prevTerms := ps.ComplianceTermsVersion
	common.QuotaForInviter = 100
	common.QuotaForInvitee = 50
	ps.ComplianceConfirmed = true
	ps.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
	t.Cleanup(func() {
		common.QuotaForInviter = prevQuotaInviter
		common.QuotaForInvitee = prevQuotaInvitee
		ps.ComplianceConfirmed = prevCompliance
		ps.ComplianceTermsVersion = prevTerms
	})

	firstInviter := &User{
		Username: "reward-first-inviter",
		AffCode:  "reward-first",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	secondInviter := &User{
		Username: "reward-second-inviter",
		AffCode:  "reward-second",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(firstInviter).Error)
	require.NoError(t, DB.Create(secondInviter).Error)

	// Preset inviter takes precedence; reward must credit firstInviter, never secondInviter.
	invitee := &User{
		Username:  "reward-preset-invitee",
		InviterId: firstInviter.Id,
		Role:      common.RoleCommonUser,
		Status:    common.UserStatusEnabled,
	}
	require.NoError(t, invitee.Insert(secondInviter.Id))

	var firstAfter, secondAfter User
	require.NoError(t, DB.First(&firstAfter, firstInviter.Id).Error)
	require.NoError(t, DB.First(&secondAfter, secondInviter.Id).Error)
	assert.Equal(t, 1, firstAfter.AffCount)
	assert.Equal(t, 100, firstAfter.AffQuota)
	assert.Zero(t, secondAfter.AffCount)
	assert.Zero(t, secondAfter.AffQuota)

	// Self-invite must not receive any invitee or inviter reward (ordinary Quota stays at QuotaForNewUser).
	prevNewUserQuota := common.QuotaForNewUser
	common.QuotaForNewUser = 25
	t.Cleanup(func() { common.QuotaForNewUser = prevNewUserQuota })

	selfUser := &User{
		Id:        9010,
		Username:  "reward-self-user",
		InviterId: 9010,
		Role:      common.RoleCommonUser,
		Status:    common.UserStatusEnabled,
	}
	require.NoError(t, selfUser.Insert(9010))

	var storedSelf User
	require.NoError(t, DB.First(&storedSelf, selfUser.Id).Error)
	assert.Zero(t, storedSelf.InviterId)
	assert.Zero(t, storedSelf.AffCount)
	assert.Zero(t, storedSelf.AffQuota)
	assert.Equal(t, common.QuotaForNewUser, storedSelf.Quota)

	// OAuth path (InsertWithTx + FinalizeOAuthUserCreation) must also credit validated effective inviter only.
	oauthInvitee := &User{
		Username:  "reward-oauth-preset-invitee",
		InviterId: firstInviter.Id,
		Role:      common.RoleCommonUser,
		Status:    common.UserStatusEnabled,
	}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return oauthInvitee.InsertWithTx(tx, secondInviter.Id)
	}))
	oauthInvitee.FinalizeOAuthUserCreation(secondInviter.Id)

	require.NoError(t, DB.First(&firstAfter, firstInviter.Id).Error)
	require.NoError(t, DB.First(&secondAfter, secondInviter.Id).Error)
	assert.Equal(t, 2, firstAfter.AffCount)
	assert.Equal(t, 200, firstAfter.AffQuota)
	assert.Zero(t, secondAfter.AffCount)
	assert.Zero(t, secondAfter.AffQuota)

	var storedOAuthInvitee User
	require.NoError(t, DB.First(&storedOAuthInvitee, oauthInvitee.Id).Error)
	assert.Equal(t, common.QuotaForNewUser+common.QuotaForInvitee, storedOAuthInvitee.Quota)

	// OAuth self-invite (InsertWithTx + FinalizeOAuthUserCreation) must neither persist inviter_id nor grant invitee bonus.
	oauthSelf := &User{
		Id:        99011,
		Username:  "reward-oauth-self-user",
		InviterId: 99011,
		Role:      common.RoleCommonUser,
		Status:    common.UserStatusEnabled,
	}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return oauthSelf.InsertWithTx(tx, 99011)
	}))
	oauthSelf.FinalizeOAuthUserCreation(99011)

	var storedOAuthSelf User
	require.NoError(t, DB.First(&storedOAuthSelf, oauthSelf.Id).Error)
	assert.Zero(t, storedOAuthSelf.InviterId)
	assert.Zero(t, storedOAuthSelf.AffCount)
	assert.Zero(t, storedOAuthSelf.AffQuota)
	assert.Equal(t, common.QuotaForNewUser, storedOAuthSelf.Quota)
}

func TestInsertPersistsInviterIdWithoutPreAssignment(t *testing.T) {
	setupUserUpdateTestState(t)

	inviter := &User{
		Username: "direct-inviter",
		AffCode:  "inviter-direct",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(inviter).Error)

	invitee := &User{
		Username: "direct-invitee",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, invitee.Insert(inviter.Id))

	var stored User
	require.NoError(t, DB.First(&stored, invitee.Id).Error)
	assert.Equal(t, inviter.Id, stored.InviterId)

	organic := &User{
		Username: "direct-organic",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, organic.Insert(0))

	var storedOrganic User
	require.NoError(t, DB.First(&storedOrganic, organic.Id).Error)
	assert.Zero(t, storedOrganic.InviterId)
}

func TestSignupAttributionNormalizeSeparatesSourceAndLanding(t *testing.T) {
	// Empty input must remain empty (never fabricate "organic" or "direct").
	empty := (SignupAttribution{}).Normalize()
	assert.True(t, empty.IsEmpty())
	assert.Equal(t, SignupAttribution{}, empty)

	// Portal handoff alone must not pollute utm_source or referrer.
	portalOnly := (SignupAttribution{
		EntrySite:   " ExamplePortal! ",
		LandingPage: "/pricing?token=secret#hero",
		CtaPos:      " HERO_Top ",
	}).Normalize()
	assert.Equal(t, "", portalOnly.UtmSource)
	assert.Equal(t, "", portalOnly.Referrer)
	assert.Equal(t, "exampleportal", portalOnly.EntrySite)
	assert.Equal(t, "/pricing", portalOnly.LandingPage)
	assert.Equal(t, "hero_top", portalOnly.CtaPos)

	// Bare hostnames normalize to canonical https://<host>/ and remain idempotent.
	bareRef := (SignupAttribution{Referrer: " Google.COM "}).Normalize()
	assert.Equal(t, "https://google.com/", bareRef.Referrer)
	assert.Equal(t, bareRef, bareRef.Normalize())

	chatgptRef := (SignupAttribution{Referrer: "chatgpt.com"}).Normalize()
	assert.Equal(t, "https://chatgpt.com/", chatgptRef.Referrer)

	// Referrer strips query/fragment/userinfo and strips supplementary-plane runes in UTM.
	withSource := (SignupAttribution{
		UtmSource:   " google\n🚀 ",
		UtmMedium:   "cpc",
		UtmCampaign: strings.Repeat("a", 200),
		Referrer:    "HTTPS://user:pass@Docs.Example.com/guides/getting-started?secret=1#top",
		EntrySite:   "exampleportal",
		LandingPage: "https://portal.example.com/guides/getting-started?utm_source=google",
	}).Normalize()
	assert.Equal(t, "google", withSource.UtmSource)
	assert.Equal(t, "cpc", withSource.UtmMedium)
	assert.Len(t, withSource.UtmCampaign, maxAttributionParamLen)
	assert.Equal(t, "https://docs.example.com/guides/getting-started", withSource.Referrer)
	assert.Equal(t, "/guides/getting-started", withSource.LandingPage)

	// Invalid referrers (non-HTTP(S), ports, spaces, private/raw IPs, local hosts, oversized) are rejected.
	invalidRefs := []string{
		"javascript:alert(1)",
		"ftp://example.com/file",
		"data:text/html,hi",
		"//evil.example.com/path",
		"google.com:8080",
		"https://google.com:443/search",
		"https://google.com:8443/search",
		"google com",
		"https://google.com/with space",
		"127.0.0.1",
		"http://127.0.0.1/admin",
		"10.0.0.1",
		"192.168.1.1",
		"172.16.0.1",
		"http://169.254.169.254/latest",
		"http://[::1]/",
		"localhost",
		"home.arpa",
		"box.home.arpa",
		"http://localhost/login",
		"service.internal",
		"printer.local",
		"singlelabel",
		"user@google.com",
		"https://example.com/a%ZZb",
		"https://example.com/a\u00a0b",
		strings.Repeat("a", 64) + ".com",
		strings.Repeat("ab.", 90) + "com",
	}
	for _, rawRef := range invalidRefs {
		got := (SignupAttribution{Referrer: rawRef}).Normalize()
		assert.Empty(t, got.Referrer, "expected referrer %q to be rejected", rawRef)
	}

	// Dot-segments, encoded dot-segments, duplicate slashes, and pathless URLs normalize identically across Go and TS.
	dotNormalized := (SignupAttribution{
		Referrer:    "https://example.com/a/../b",
		LandingPage: "https://portal.example.com//entry",
	}).Normalize()
	assert.Equal(t, "https://example.com/b", dotNormalized.Referrer)
	assert.Equal(t, "/entry", dotNormalized.LandingPage)
	assert.Equal(t, dotNormalized, dotNormalized.Normalize())

	for _, tc := range []struct {
		inRef, wantRef, inLP, wantLP string
	}{
		{"https://example.com/a//b", "https://example.com/a/b", "/a//b", "/a/b"},
		{"https://example.com/a//../b", "https://example.com/b", "/a//../b", "/b"},
		{"https://example.com/a/%2e%2e/b", "https://example.com/b", "/a/%2e%2e/b", "/b"},
		{"https://example.com", "https://example.com/", "https://portal.example.com", "/"},
		{"https://example.com/docs", "https://example.com/docs", "/pricing?next=https://example.com/", "/pricing"},
	} {
		got := (SignupAttribution{Referrer: tc.inRef, LandingPage: tc.inLP}).Normalize()
		assert.Equal(t, tc.wantRef, got.Referrer, "referrer=%q", tc.inRef)
		assert.Equal(t, tc.wantLP, got.LandingPage, "landing=%q", tc.inLP)
		assert.Equal(t, got, got.Normalize())
	}

	badLanding := (SignupAttribution{LandingPage: "//evil.example.com/phish"}).Normalize()
	assert.Empty(t, badLanding.LandingPage)

	// Truncation preserves complete %XX sequences so repeated Normalize() is idempotent.
	base := "https://docs.example.com/"
	// Position "%20" right across the 255-byte boundary (index 253..255).
	padLen := maxAttributionPathLen - len(base) - 2
	encodedRef := base + strings.Repeat("a", padLen) + "%20tail"
	firstNorm := (SignupAttribution{Referrer: encodedRef}).Normalize()
	assert.NotEmpty(t, firstNorm.Referrer)
	assert.LessOrEqual(t, len(firstNorm.Referrer), maxAttributionPathLen)
	assert.False(t, strings.HasSuffix(firstNorm.Referrer, "%"))
	assert.False(t, strings.HasSuffix(firstNorm.Referrer, "%2"))
	assert.Equal(t, firstNorm.Referrer, firstNorm.Normalize().Referrer)
}

func TestInsertPersistsNormalizedSignupAttributionAndStaysImmutableOnUpdate(t *testing.T) {
	setupUserUpdateTestState(t)

	user := &User{
		Username: "attr-user",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		SignupAttribution: SignupAttribution{
			UtmSource:   "google",
			UtmMedium:   "organic",
			UtmCampaign: "docs-q1",
			UtmContent:  "cta-top",
			UtmTerm:     "api-proxy",
			Referrer:    "google.com",
			EntrySite:   "ExamplePortal",
			LandingPage: "/guides/getting-started?ref=123",
			CtaPos:      "Hero",
		},
	}
	require.NoError(t, user.Insert(0))

	var stored User
	require.NoError(t, DB.First(&stored, user.Id).Error)
	assert.Equal(t, "google", stored.UtmSource)
	assert.Equal(t, "organic", stored.UtmMedium)
	assert.Equal(t, "docs-q1", stored.UtmCampaign)
	assert.Equal(t, "cta-top", stored.UtmContent)
	assert.Equal(t, "api-proxy", stored.UtmTerm)
	assert.Equal(t, "https://google.com/", stored.Referrer)
	assert.Equal(t, "exampleportal", stored.EntrySite)
	assert.Equal(t, "/guides/getting-started", stored.LandingPage)
	assert.Equal(t, "hero", stored.CtaPos)

	// User JSON serialization must not expose any of the 9 embedded attribution fields.
	encoded, err := common.Marshal(&stored)
	require.NoError(t, err)
	for _, key := range []string{"utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "referrer", "entry_site", "landing_page", "cta_pos"} {
		assert.NotContains(t, string(encoded), `"`+key+`"`)
	}

	// Updating user profile must not overwrite any of the 9 first-touch attribution columns (<-:create).
	stored.DisplayName = "Updated Name"
	stored.UtmSource = "mutated-source"
	stored.UtmMedium = "mutated-medium"
	stored.UtmCampaign = "mutated-campaign"
	stored.UtmContent = "mutated-content"
	stored.UtmTerm = "mutated-term"
	stored.Referrer = "https://other.example.com/"
	stored.EntrySite = "mutated-site"
	stored.LandingPage = "/mutated"
	stored.CtaPos = "mutated-cta"
	require.NoError(t, stored.Update(false))

	var afterUpdate User
	require.NoError(t, DB.First(&afterUpdate, user.Id).Error)
	assert.Equal(t, "Updated Name", afterUpdate.DisplayName)
	assert.Equal(t, "google", afterUpdate.UtmSource)
	assert.Equal(t, "organic", afterUpdate.UtmMedium)
	assert.Equal(t, "docs-q1", afterUpdate.UtmCampaign)
	assert.Equal(t, "cta-top", afterUpdate.UtmContent)
	assert.Equal(t, "api-proxy", afterUpdate.UtmTerm)
	assert.Equal(t, "https://google.com/", afterUpdate.Referrer)
	assert.Equal(t, "exampleportal", afterUpdate.EntrySite)
	assert.Equal(t, "/guides/getting-started", afterUpdate.LandingPage)
	assert.Equal(t, "hero", afterUpdate.CtaPos)
}
