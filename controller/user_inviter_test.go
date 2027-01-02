package controller

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateUserPersistsManualInviter(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}))

	inviter := &model.User{Username: "controller-inviter", AffCode: "controller-inviter-code", Role: common.RoleCommonUser}
	invitee := &model.User{Username: "controller-invitee", DisplayName: "Controller Invitee", AffCode: "controller-invitee-code", Group: "default", Role: common.RoleCommonUser}
	require.NoError(t, db.Create(inviter).Error)
	require.NoError(t, db.Create(invitee).Error)

	body := strings.NewReader(`{"id":` + strconv.Itoa(invitee.Id) + `,"username":"controller-invitee","display_name":"Controller Invitee","group":"default","inviter_id":` + strconv.Itoa(inviter.Id) + `}`)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPut, "/api/user/", body)
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Set("id", 999)
	ctx.Set("role", common.RoleAdminUser)

	UpdateUser(ctx)

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":true`)

	var updated model.User
	require.NoError(t, db.First(&updated, invitee.Id).Error)
	assert.Equal(t, inviter.Id, updated.InviterId)
}

func TestFindOrCreateOAuthUserPersistsInviterIdAndAttribution(t *testing.T) {
	provider := setupAuthFlowControllerTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Log{}, &model.UserOAuthBinding{}))

	previousRegisterEnabled := common.RegisterEnabled
	common.RegisterEnabled = true
	t.Cleanup(func() { common.RegisterEnabled = previousRegisterEnabled })

	inviter := &model.User{
		Username: "oauth-aff-inviter",
		AffCode:  "oauth-aff-code",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, model.DB.Create(inviter).Error)

	cases := []struct {
		name          string
		provider      oauth.Provider
		oauthUser     *oauth.OAuthUser
		affiliateCode string
		attribution   *model.SignupAttribution
		wantInviterId int
		wantAttr      model.SignupAttribution
	}{
		{
			name:     "built-in oauth provider with valid affiliate code and dual-track attribution",
			provider: provider,
			oauthUser: &oauth.OAuthUser{
				ProviderUserID: "builtin-invited-1",
				Username:       "oauth_invited",
				DisplayName:    "OAuth Invited",
			},
			affiliateCode: inviter.AffCode,
			attribution: &model.SignupAttribution{
				UtmSource:   "google",
				UtmMedium:   "cpc",
				UtmCampaign: "launch",
				Referrer:    "google.com",
				EntrySite:   "ExamplePortal",
				LandingPage: "/pricing?from=nav",
				CtaPos:      "Hero",
			},
			wantInviterId: inviter.Id,
			wantAttr: model.SignupAttribution{
				UtmSource:   "google",
				UtmMedium:   "cpc",
				UtmCampaign: "launch",
				Referrer:    "https://google.com/",
				EntrySite:   "exampleportal",
				LandingPage: "/pricing",
				CtaPos:      "hero",
			},
		},
		{
			name: "custom oauth provider with portal metadata only keeps utm fields blank",
			provider: oauth.NewGenericOAuthProvider(&model.CustomOAuthProvider{
				Id:      101,
				Name:    "Custom OAuth",
				Slug:    "custom-oauth",
				Enabled: true,
			}),
			oauthUser: &oauth.OAuthUser{
				ProviderUserID: "custom-invited-1",
				Username:       "custom_invited",
				DisplayName:    "Custom Invited",
			},
			affiliateCode: inviter.AffCode,
			attribution: &model.SignupAttribution{
				EntrySite:   "exampleportal",
				LandingPage: "/guides/getting-started",
				CtaPos:      "article_banner",
			},
			wantInviterId: inviter.Id,
			wantAttr: model.SignupAttribution{
				EntrySite:   "exampleportal",
				LandingPage: "/guides/getting-started",
				CtaPos:      "article_banner",
			},
		},
		{
			name:     "oauth signup without affiliate code or attribution keeps zero and empty",
			provider: provider,
			oauthUser: &oauth.OAuthUser{
				ProviderUserID: "builtin-organic-1",
				Username:       "oauth_organic",
				DisplayName:    "OAuth Organic",
			},
			affiliateCode: "",
			attribution:   nil,
			wantInviterId: 0,
			wantAttr:      model.SignupAttribution{},
		},
		{
			name:     "oauth signup with unknown affiliate code keeps inviter_id zero",
			provider: provider,
			oauthUser: &oauth.OAuthUser{
				ProviderUserID: "builtin-unknown-aff-1",
				Username:       "oauth_bad_aff",
				DisplayName:    "OAuth Bad Aff",
			},
			affiliateCode: "nonexistent-aff-code",
			attribution:   nil,
			wantInviterId: 0,
			wantAttr:      model.SignupAttribution{},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/oauth/auth-flow-test", nil)

			created, migration, err := findOrCreateOAuthUser(ctx, tc.provider, tc.oauthUser, &oauth.OAuthToken{}, tc.affiliateCode, tc.attribution)
			require.NoError(t, err)
			require.Nil(t, migration)
			require.NotNil(t, created)

			var stored model.User
			require.NoError(t, model.DB.First(&stored, created.Id).Error)
			assert.Equal(t, tc.wantInviterId, stored.InviterId)
			assert.Equal(t, tc.wantAttr, stored.SignupAttribution)
		})
	}
}

func TestFindOrCreateOAuthUserReauthPreservesAttribution(t *testing.T) {
	setupAuthFlowControllerTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Log{}, &model.UserOAuthBinding{}))

	prevRegisterEnabled := common.RegisterEnabled
	common.RegisterEnabled = true
	t.Cleanup(func() { common.RegisterEnabled = prevRegisterEnabled })

	inviter := &model.User{
		Username: "reauth-inviter",
		AffCode:  "reauth-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, model.DB.Create(inviter).Error)

	customProvider := oauth.NewGenericOAuthProvider(&model.CustomOAuthProvider{
		Id:      102,
		Name:    "Custom OAuth Reauth",
		Slug:    "custom-oauth-reauth",
		Enabled: true,
	})
	rec1 := httptest.NewRecorder()
	ctx1, _ := gin.CreateTestContext(rec1)
	ctx1.Request = httptest.NewRequest(http.MethodGet, "/api/oauth/custom-oauth-reauth", nil)
	created, _, err := findOrCreateOAuthUser(ctx1, customProvider, &oauth.OAuthUser{
		ProviderUserID: "custom-reauth-1",
		Username:       "custom_reauth",
		DisplayName:    "Custom Reauth",
	}, &oauth.OAuthToken{}, inviter.AffCode, &model.SignupAttribution{
		EntrySite:   "exampleportal",
		LandingPage: "/guides/getting-started",
		CtaPos:      "article_banner",
	})
	require.NoError(t, err)
	require.NotNil(t, created)

	// Re-authenticating the existing OAuth user must not overwrite original inviter or first-touch attribution.
	rec2 := httptest.NewRecorder()
	ctx2, _ := gin.CreateTestContext(rec2)
	ctx2.Request = httptest.NewRequest(http.MethodGet, "/api/oauth/custom-oauth-reauth", nil)
	existing, _, err := findOrCreateOAuthUser(ctx2, customProvider, &oauth.OAuthUser{
		ProviderUserID: "custom-reauth-1",
		Username:       "custom_reauth",
	}, &oauth.OAuthToken{}, "", &model.SignupAttribution{
		UtmSource: "other-channel",
		EntrySite: "other-site",
	})
	require.NoError(t, err)
	assert.Equal(t, created.Id, existing.Id)
	assert.Equal(t, inviter.Id, existing.InviterId)
	assert.Equal(t, "", existing.UtmSource)
	assert.Equal(t, "exampleportal", existing.EntrySite)
	assert.Equal(t, "/guides/getting-started", existing.LandingPage)
	assert.Equal(t, "article_banner", existing.CtaPos)
}

func TestGenerateOAuthCodeCarriesAttributionInLoginFlow(t *testing.T) {
	setupAuthFlowControllerTest(t)

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/oauth/state", strings.NewReader(`{
		"provider":"auth-flow-test",
		"intent":"login",
		"aff":"invite-code",
		"attribution":{
			"utm_source":"google",
			"utm_medium":"organic",
			"referrer":"google.com",
			"entry_site":"ExamplePortal",
			"landing_page":"/pricing?ignored=1",
			"cta_pos":"nav"
		}
	}`))
	c.Request.Header.Set("Content-Type", "application/json")

	GenerateOAuthCode(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool `json:"success"`
		Data    struct {
			FlowToken string `json:"flow_token"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)

	flow, err := model.GetAuthFlow(response.Data.FlowToken, model.AuthFlowMatch{
		Purpose: model.AuthFlowPurposeOAuth, Provider: "auth-flow-test", Intent: model.AuthFlowIntentLogin,
	})
	require.NoError(t, err)
	var payload oauthFlowPayload
	require.NoError(t, common.UnmarshalJsonStr(flow.Payload, &payload))
	require.NotNil(t, payload.Attribution)
	assert.Equal(t, "invite-code", payload.AffiliateCode)
	assert.Equal(t, model.SignupAttribution{
		UtmSource:   "google",
		UtmMedium:   "organic",
		Referrer:    "https://google.com/",
		EntrySite:   "exampleportal",
		LandingPage: "/pricing",
		CtaPos:      "nav",
	}, *payload.Attribution)
}

func TestGenerateOAuthCodeRejectsAttributionOnAuthenticatedBindAndVerify(t *testing.T) {
	// 1. Authenticated bind flow with valid security proof succeeds without attribution,
	//    but rejects both non-empty and empty {} attribution objects.
	t.Run("bind intent with valid session and proof", func(t *testing.T) {
		_, identity := setupSecurityEnrollmentTest(t)
		oauth.Register("auth-flow-test", &authFlowTestOAuthProvider{})
		t.Cleanup(func() { oauth.Unregister("auth-flow-test") })

		for _, tc := range []struct {
			name        string
			body        string
			wantSuccess bool
		}{
			{
				name:        "baseline without attribution succeeds",
				body:        `{"provider":"auth-flow-test","intent":"bind"}`,
				wantSuccess: true,
			},
			{
				name:        "non-empty attribution is rejected",
				body:        `{"provider":"auth-flow-test","intent":"bind","attribution":{"entry_site":"exampleportal"}}`,
				wantSuccess: false,
			},
			{
				name:        "empty attribution object is rejected",
				body:        `{"provider":"auth-flow-test","intent":"bind","attribution":{}}`,
				wantSuccess: false,
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				proof := issueSecurityEnrollmentProof(
					t,
					identity,
					service.VerificationOperation{Scope: service.VerificationScopeAccountBind, Context: []byte(`{"provider":"auth-flow-test"}`)},
					service.VerificationMethodPassword,
				)
				rec := securityEnrollmentRequest(http.MethodPost, "/api/oauth/state", tc.body, proof, identity, GenerateOAuthCode)
				require.Equal(t, http.StatusOK, rec.Code)
				var res struct {
					Success bool   `json:"success"`
					Message string `json:"message"`
				}
				require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &res))
				assert.Equal(t, tc.wantSuccess, res.Success, rec.Body.String())
			})
		}
	})

	// 2. Authenticated verify flow succeeds without attribution,
	//    but rejects both non-empty and empty {} attribution objects.
	t.Run("verify intent with valid session", func(t *testing.T) {
		user, identity := setupSecurityEnrollmentTest(t)
		require.NoError(t, model.DB.Model(user).Updates(map[string]any{"password": "", "github_id": "linked-user", "email": "same@example.com"}).Error)
		oauth.Register("enrollment-oauth", &enrollmentOAuthProvider{externalID: "linked-user"})
		t.Cleanup(func() { oauth.Unregister("enrollment-oauth") })

		for _, tc := range []struct {
			name        string
			body        string
			wantSuccess bool
		}{
			{
				name:        "baseline without attribution succeeds",
				body:        `{"provider":"enrollment-oauth","intent":"verify","scope":"2fa.setup"}`,
				wantSuccess: true,
			},
			{
				name:        "non-empty attribution is rejected",
				body:        `{"provider":"enrollment-oauth","intent":"verify","scope":"2fa.setup","attribution":{"utm_source":"google"}}`,
				wantSuccess: false,
			},
			{
				name:        "empty attribution object is rejected",
				body:        `{"provider":"enrollment-oauth","intent":"verify","scope":"2fa.setup","attribution":{}}`,
				wantSuccess: false,
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				rec := securityEnrollmentRequest(http.MethodPost, "/api/oauth/state", tc.body, "", identity, GenerateOAuthCode)
				require.Equal(t, http.StatusOK, rec.Code)
				var res struct {
					Success bool   `json:"success"`
					Message string `json:"message"`
				}
				require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &res))
				assert.Equal(t, tc.wantSuccess, res.Success, rec.Body.String())
			})
		}
	})
}

func TestRegisterPersistsDualTrackAttributionAndBackwardCompatibility(t *testing.T) {
	setupAuthFlowControllerTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Log{}, &model.Token{}))

	prevReg := common.RegisterEnabled
	prevPwd := common.PasswordRegisterEnabled
	prevEmail := common.EmailVerificationEnabled
	prevDefTok := constant.GenerateDefaultToken
	common.RegisterEnabled = true
	common.PasswordRegisterEnabled = true
	common.EmailVerificationEnabled = false
	constant.GenerateDefaultToken = false
	t.Cleanup(func() {
		common.RegisterEnabled = prevReg
		common.PasswordRegisterEnabled = prevPwd
		common.EmailVerificationEnabled = prevEmail
		constant.GenerateDefaultToken = prevDefTok
	})

	inviter := &model.User{
		Username: "pwd-inviter",
		AffCode:  "pwd1",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, model.DB.Create(inviter).Error)

	// 1. Legacy registration payload without any attribution fields stays compatible and blank.
	legacyRec := httptest.NewRecorder()
	legacyCtx, _ := gin.CreateTestContext(legacyRec)
	legacyCtx.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(`{
		"username":"legacy_user",
		"password":"Password123!"
	}`))
	legacyCtx.Request.Header.Set("Content-Type", "application/json")
	Register(legacyCtx)
	require.Equal(t, http.StatusOK, legacyRec.Code)
	require.Contains(t, legacyRec.Body.String(), `"success":true`)

	var legacyUser model.User
	require.NoError(t, model.DB.Where("username = ?", "legacy_user").First(&legacyUser).Error)
	assert.Zero(t, legacyUser.InviterId)
	assert.Equal(t, model.SignupAttribution{}, legacyUser.SignupAttribution)

	// 2. Nested attribution payload with affiliate code and dual-track parameters (including bare hostname referrer).
	attrRec := httptest.NewRecorder()
	attrCtx, _ := gin.CreateTestContext(attrRec)
	attrCtx.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(`{
		"username":"attr_nested_user",
		"password":"Password123!",
		"aff_code":"pwd1",
		"attribution":{
			"utm_source":"github",
			"utm_medium":"referral",
			"utm_campaign":"readme",
			"referrer":"https://github.com/org/repo?tab=readme#top",
			"entry_site":"exampleportal",
			"landing_page":"/docs/quickstart?src=1",
			"cta_pos":"hero"
		}
	}`))
	attrCtx.Request.Header.Set("Content-Type", "application/json")
	Register(attrCtx)
	require.Equal(t, http.StatusOK, attrRec.Code)
	require.Contains(t, attrRec.Body.String(), `"success":true`)

	var nestedUser model.User
	require.NoError(t, model.DB.Where("username = ?", "attr_nested_user").First(&nestedUser).Error)
	assert.Equal(t, inviter.Id, nestedUser.InviterId)
	assert.Equal(t, model.SignupAttribution{
		UtmSource:   "github",
		UtmMedium:   "referral",
		UtmCampaign: "readme",
		Referrer:    "https://github.com/org/repo",
		EntrySite:   "exampleportal",
		LandingPage: "/docs/quickstart",
		CtaPos:      "hero",
	}, nestedUser.SignupAttribution)

	// 3. Flat attribution fields with portal path and bare referrer hostname (no utm_* pollution).
	flatRec := httptest.NewRecorder()
	flatCtx, _ := gin.CreateTestContext(flatRec)
	flatCtx.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(`{
		"username":"attr_flat_user",
		"password":"Password123!",
		"referrer":"google.com",
		"entry_site":"exampleportal",
		"landing_page":"/pricing"
	}`))
	flatCtx.Request.Header.Set("Content-Type", "application/json")
	Register(flatCtx)
	require.Equal(t, http.StatusOK, flatRec.Code)
	require.Contains(t, flatRec.Body.String(), `"success":true`)

	var flatUser model.User
	require.NoError(t, model.DB.Where("username = ?", "attr_flat_user").First(&flatUser).Error)
	assert.Equal(t, model.SignupAttribution{
		Referrer:    "https://google.com/",
		EntrySite:   "exampleportal",
		LandingPage: "/pricing",
	}, flatUser.SignupAttribution)
}
