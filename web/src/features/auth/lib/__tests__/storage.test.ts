/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

async function loadFreshStorage() {
  vi.resetModules()
  return import('../storage')
}

describe('signup attribution storage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('returns undefined when no attribution parameters exist', async () => {
    const storage = await loadFreshStorage()
    expect(
      storage.captureSignupAttribution(
        '',
        'https://app.example.com/sign-in',
        'https://app.example.com',
        '/sign-in'
      )
    ).toBeUndefined()
    expect(storage.getSignupAttribution()).toBeUndefined()
  })

  test('captures explicit bare hostname referrer with empty browser referrer', async () => {
    const storage = await loadFreshStorage()
    const captured = storage.captureSignupAttribution(
      '?referrer=google.com&entry_site=exampleportal&landing_page=/pricing&cta_pos=hero',
      '',
      'https://app.example.com',
      '/sign-up'
    )

    expect(captured).toEqual({
      referrer: 'https://google.com/',
      entry_site: 'exampleportal',
      landing_page: '/pricing',
      cta_pos: 'hero',
    })
  })

  test('prefers explicit bare hostname referrer over portal browser referrer', async () => {
    const storage = await loadFreshStorage()
    const captured = storage.captureSignupAttribution(
      '?referrer=google.com&entry_site=exampleportal&landing_page=/pricing&cta_pos=hero',
      'https://portal.example.com/pricing?secret=1#top',
      'https://app.example.com',
      '/sign-up'
    )

    expect(captured).toEqual({
      referrer: 'https://google.com/',
      entry_site: 'exampleportal',
      landing_page: '/pricing',
      cta_pos: 'hero',
    })
  })

  test('captures explicit full URL referrer with empty browser referrer', async () => {
    const storage = await loadFreshStorage()
    const captured = storage.captureSignupAttribution(
      '?referrer=https%3A%2F%2Fgoogle.com%2F',
      '',
      'https://app.example.com',
      '/sign-up'
    )

    expect(captured).toEqual({
      referrer: 'https://google.com/',
    })
  })

  test('does not fabricate portal browser referrer on initial arrival or later SPA navigation', async () => {
    const storage = await loadFreshStorage()
    const portalBrowserRef = 'https://portal.example.com/pricing?secret=1#top'

    const initial = storage.captureSignupAttribution(
      '?aff=ab12&entry_site=ExamplePortal&landing_page=/pricing?foo=bar&cta_pos=Hero',
      portalBrowserRef,
      'https://app.example.com',
      '/'
    )
    expect(initial).toEqual({
      entry_site: 'exampleportal',
      landing_page: '/pricing',
      cta_pos: 'hero',
    })

    // Subsequent SPA navigation to /sign-up drops query params while document.referrer stays portalBrowserRef.
    const afterSpaNav = storage.captureSignupAttribution(
      '',
      portalBrowserRef,
      'https://app.example.com',
      '/sign-up'
    )
    expect(afterSpaNav).toEqual({
      entry_site: 'exampleportal',
      landing_page: '/pricing',
      cta_pos: 'hero',
    })
    expect(storage.getSignupAttribution()?.referrer).toBeUndefined()
  })

  test('captures browser referrer on direct non-portal external arrivals', async () => {
    const storage = await loadFreshStorage()
    const captured = storage.captureSignupAttribution(
      '?utm_source=newsletter',
      'https://docs.example.com/guides/getting-started?secret=1#top',
      'https://app.example.com',
      '/sign-up'
    )

    expect(captured).toEqual({
      utm_source: 'newsletter',
      referrer: 'https://docs.example.com/guides/getting-started',
    })
  })

  test('rejects invalid referrers and matches backend URL normalization parity', async () => {
    const invalidInputs = [
      'javascript:alert(1)',
      'ftp://example.com',
      'google.com:8080',
      'https://google.com:443/',
      'https://google.com:8443/path',
      '127.0.0.1',
      'http://10.0.0.1/internal',
      '192.168.1.1',
      'localhost',
      'home.arpa',
      'box.home.arpa',
      'service.internal',
      'google com',
      'https://example.com/a%ZZb',
      'https://example.com/a\u00a0b',
    ]

    for (const raw of invalidInputs) {
      window.localStorage.clear()
      const storage = await loadFreshStorage()
      const captured = storage.captureSignupAttribution(
        `?referrer=${encodeURIComponent(raw)}`,
        '',
        'https://app.example.com',
        '/sign-up'
      )
      expect(captured, `expected ${raw} to be rejected`).toBeUndefined()
    }

    // Dot-segments and double-slash URL paths normalize idempotently across reads.
    window.localStorage.clear()
    const storage = await loadFreshStorage()
    const normalized = storage.captureSignupAttribution(
      `?referrer=${encodeURIComponent('https://example.com/a/../b')}&landing_page=${encodeURIComponent('https://portal.example.com//entry')}`,
      '',
      'https://app.example.com',
      '/sign-up'
    )
    expect(normalized).toEqual({
      referrer: 'https://example.com/b',
      landing_page: '/entry',
    })
    expect(storage.getSignupAttribution()).toEqual(normalized)
  })

  test('freezes source track and portal track independently without stitching visits', async () => {
    const firstVisit = await loadFreshStorage()
    firstVisit.captureSignupAttribution(
      '?utm_source=google&utm_medium=cpc&entry_site=exampleportal&landing_page=/guides/getting-started',
      '',
      'https://app.example.com',
      '/sign-up'
    )
    const secondVisit = await loadFreshStorage()
    const after = secondVisit.captureSignupAttribution(
      '?utm_source=twitter&cta_pos=nav',
      'https://t.co/abc',
      'https://app.example.com',
      '/sign-up'
    )

    expect(after).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
      entry_site: 'exampleportal',
      landing_page: '/guides/getting-started',
    })
  })

  test('allows freezing portal track later when initial visit only had source track', async () => {
    const firstVisit = await loadFreshStorage()
    firstVisit.captureSignupAttribution(
      '?utm_source=google&utm_medium=organic',
      '',
      'https://app.example.com',
      '/sign-up'
    )
    const secondVisit = await loadFreshStorage()
    const after = secondVisit.captureSignupAttribution(
      '?utm_source=twitter&entry_site=exampleportal&landing_page=/pricing&cta_pos=hero',
      'https://portal.example.com/pricing',
      'https://app.example.com',
      '/sign-up'
    )

    expect(after).toEqual({
      utm_source: 'google',
      utm_medium: 'organic',
      entry_site: 'exampleportal',
      landing_page: '/pricing',
      cta_pos: 'hero',
    })
  })

  test('expires attribution and affiliate code after TTL and rejects untimed legacy blobs', async () => {
    const storage = await loadFreshStorage()
    const startMs = 1_800_000_000_000
    storage.saveAffiliateCode('aff123', startMs)
    storage.captureSignupAttribution(
      '?utm_source=google&entry_site=exampleportal',
      '',
      'https://app.example.com',
      '/sign-up',
      startMs
    )
    expect(
      storage.getAffiliateCode(startMs + storage.ATTRIBUTION_TTL_MS - 1000)
    ).toBe('aff123')
    expect(
      storage.getAffiliateCode(startMs + storage.ATTRIBUTION_TTL_MS + 1000)
    ).toBe('')

    expect(
      storage.getSignupAttribution(startMs + storage.ATTRIBUTION_TTL_MS - 1000)
    ).toEqual({
      utm_source: 'google',
      entry_site: 'exampleportal',
    })
    expect(
      storage.getSignupAttribution(startMs + storage.ATTRIBUTION_TTL_MS + 1000)
    ).toBeUndefined()

    // Legacy untimed flat objects must be cleared rather than persisting indefinitely.
    window.localStorage.setItem(
      'signup_attribution',
      JSON.stringify({ utm_source: 'legacy-forever' })
    )
    expect(storage.getSignupAttribution(startMs)).toBeUndefined()
    expect(window.localStorage.getItem('signup_attribution')).toBeNull()
  })

  test('never records IdP referrer on OAuth callback or subsequent error fallback to sign-up', async () => {
    const storage = await loadFreshStorage()
    const idpReferrer = 'https://github.com/login/oauth/authorize'
    expect(
      storage.captureSignupAttribution(
        '?code=abc&state=xyz',
        idpReferrer,
        'https://app.example.com',
        '/oauth/github'
      )
    ).toBeUndefined()

    // After OAuth failure redirects in-SPA to /sign-in and user navigates to /sign-up,
    // document.referrer is still idpReferrer and must stay ignored.
    expect(
      storage.captureSignupAttribution(
        '',
        idpReferrer,
        'https://app.example.com',
        '/sign-up'
      )
    ).toBeUndefined()
    expect(storage.getSignupAttribution()).toBeUndefined()
  })

  test('authenticated mount consumes document referrer so post-logout SPA signup stays clean', async () => {
    const storage = await loadFreshStorage()
    storage.markDocumentReferrerConsumed()
    expect(
      storage.captureSignupAttribution(
        '',
        'https://portal.example.com/dashboard-link',
        'https://app.example.com',
        '/sign-up'
      )
    ).toBeUndefined()
  })

  test('extracts attribution and valid affiliate code from same-origin redirect and drops oversized aff', async () => {
    const storage = await loadFreshStorage()
    const redirectTarget = encodeURIComponent(
      '/dashboard?aff=invite42&utm_source=google&entry_site=exampleportal&landing_page=/pricing&referrer=google.com'
    )
    const aff = storage.captureAffiliateCodeFromSearch(
      `?redirect=${redirectTarget}`,
      'https://app.example.com',
      '/sign-in'
    )
    const captured = storage.captureSignupAttribution(
      `?redirect=${redirectTarget}`,
      '',
      'https://app.example.com',
      '/sign-in'
    )

    expect(aff).toBe('invite42')
    expect(captured).toEqual({
      utm_source: 'google',
      referrer: 'https://google.com/',
      entry_site: 'exampleportal',
      landing_page: '/pricing',
    })

    // Oversized (> 32 bytes) affiliate code in redirect or pre-existing localStorage is rejected and cleared.
    window.localStorage.clear()
    const storage2 = await loadFreshStorage()
    const tooLongAff = 'a'.repeat(33)
    const oversizedRedirect = encodeURIComponent(`/dashboard?aff=${tooLongAff}`)
    expect(
      storage2.captureAffiliateCodeFromSearch(
        `?redirect=${oversizedRedirect}`,
        'https://app.example.com',
        '/sign-in'
      )
    ).toBe('')
    expect(storage2.getAffiliateCode()).toBe('')

    window.localStorage.setItem('aff', tooLongAff)
    expect(storage2.getAffiliateCode()).toBe('')
    expect(window.localStorage.getItem('aff')).toBeNull()

    // External open-redirect targets must never be parsed.
    storage2.clearSignupAttribution()
    const externalRedirect = encodeURIComponent(
      'https://evil.example.net/?utm_source=spoof'
    )
    expect(
      storage2.captureSignupAttribution(
        `?redirect=${externalRedirect}`,
        '',
        'https://app.example.com',
        '/sign-in'
      )
    ).toBeUndefined()
  })

  test('prefers authoritative memory override when localStorage is readable but writes/removals fail', async () => {
    const startMs = 1_800_000_000_000
    const initial = await loadFreshStorage()
    initial.saveAffiliateCode('old', startMs)
    initial.captureSignupAttribution(
      '?utm_source=first',
      '',
      'https://app.example.com',
      '/sign-up',
      startMs
    )

    // Simulate quota-exceeded / read-only storage: getItem still returns stale values while setItem/removeItem throw.
    const nextVisit = await loadFreshStorage()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('remove blocked')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    nextVisit.captureAffiliateCodeFromSearch(
      '?aff=next',
      'https://app.example.com',
      '/sign-up',
      startMs
    )
    const merged = nextVisit.captureSignupAttribution(
      '?entry_site=exampleportal&landing_page=/pricing',
      '',
      'https://app.example.com',
      '/sign-up',
      startMs
    )

    expect(nextVisit.getAffiliateCode(startMs)).toBe('next')
    expect(merged).toEqual({
      utm_source: 'first',
      entry_site: 'exampleportal',
      landing_page: '/pricing',
    })
    expect(nextVisit.getSignupAttribution(startMs)).toEqual(merged)

    // Even when removeItem throws, clearing must override stale localStorage reads.
    nextVisit.clearAffiliateCode()
    nextVisit.clearSignupAttribution()
    expect(nextVisit.getAffiliateCode(startMs)).toBe('')
    expect(nextVisit.getSignupAttribution(startMs)).toBeUndefined()
  })

  test('truncates long percent-encoded referrer URLs without splitting %XX escapes', async () => {
    const storage = await loadFreshStorage()
    const base = 'https://docs.example.com/'
    const padLen = 255 - base.length - 2
    const longRef = `${base}${'a'.repeat(padLen)}%20tail`
    const captured = storage.captureSignupAttribution(
      `?referrer=${encodeURIComponent(longRef)}`,
      '',
      'https://app.example.com',
      '/sign-up'
    )

    const ref = captured?.referrer ?? ''
    expect(ref).not.toBe('')
    expect(ref.length).toBeLessThanOrEqual(255)
    expect(ref.endsWith('%')).toBe(false)
    expect(ref.endsWith('%2')).toBe(false)
    expect(storage.getSignupAttribution()?.referrer).toBe(ref)
  })

  test('keeps new affiliate and attribution across document reload via sessionStorage when localStorage is quota-blocked', async () => {
    const startMs = Date.now()
    window.localStorage.clear()
    window.sessionStorage.clear()

    const initial = await loadFreshStorage()
    initial.saveAffiliateCode('old', startMs)
    initial.captureSignupAttribution(
      '?utm_source=first',
      '',
      'https://app.example.com',
      '/sign-up',
      startMs
    )

    // Simulate quota-exceeded localStorage while sessionStorage remains writable across OAuth round-trip.
    const origSetItem = Storage.prototype.setItem
    const origRemoveItem = Storage.prototype.removeItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (this === window.localStorage) {
        throw new Error('QuotaExceededError')
      }
      return origSetItem.call(this, key, value)
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (this === window.localStorage) {
        throw new Error('remove blocked')
      }
      return origRemoveItem.call(this, key)
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const beforeOAuth = await loadFreshStorage()
    beforeOAuth.captureAffiliateCodeFromSearch(
      '?aff=next',
      'https://app.example.com',
      '/sign-up',
      startMs
    )
    beforeOAuth.captureSignupAttribution(
      '?entry_site=exampleportal&landing_page=/pricing',
      '',
      'https://app.example.com',
      '/sign-up',
      startMs
    )
    expect(window.localStorage.getItem('aff')).toBe('old')

    // Simulate full-document reload after OAuth _self redirect and failure callback.
    const afterOAuthReload = await loadFreshStorage()
    expect(afterOAuthReload.getAffiliateCode(startMs)).toBe('next')
    expect(afterOAuthReload.getSignupAttribution(startMs)).toEqual({
      utm_source: 'first',
      entry_site: 'exampleportal',
      landing_page: '/pricing',
    })
  })

  test('ignores case-variant OAuth callback paths and rejects untimed legacy aff when stamping fails', async () => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    for (const cbPath of ['/OAuth/github', '/OAUTH/github']) {
      const storage = await loadFreshStorage()
      expect(storage.isOAuthCallbackPath(cbPath)).toBe(true)
      expect(
        storage.captureSignupAttribution(
          '?error=access_denied',
          'https://idp.example.com/authorize',
          'https://app.example.com',
          cbPath
        )
      ).toBeUndefined()
      expect(
        storage.captureSignupAttribution(
          '',
          'https://idp.example.com/authorize',
          'https://app.example.com',
          '/sign-up'
        )
      ).toBeUndefined()
    }

    // Legacy untimed aff must not persist indefinitely if stamping aff_captured_at throws.
    window.localStorage.setItem('aff', 'old4')
    const origSetItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (this === window.localStorage) {
        throw new Error('QuotaExceededError')
      }
      return origSetItem.call(this, key, value)
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const storage2 = await loadFreshStorage()
    expect(storage2.getAffiliateCode(Date.now())).toBe('')
  })

  test('treats affiliate codes as opaque visible-ASCII tokens and matches Go URL path normalization', async () => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    const storage = await loadFreshStorage()
    expect(
      storage.captureAffiliateCodeFromSearch(
        '?aff=ab🚀cd',
        'https://app.example.com',
        '/sign-up'
      )
    ).toBe('')
    expect(
      storage.captureAffiliateCodeFromSearch(
        '?aff=10e2',
        'https://app.example.com',
        '/sign-up'
      )
    ).toBe('10e2')

    for (const tc of [
      {
        inRef: 'https://example.com/a//b',
        wantRef: 'https://example.com/a/b',
        inLP: '/a//b',
        wantLP: '/a/b',
      },
      {
        inRef: 'https://example.com/a//../b',
        wantRef: 'https://example.com/b',
        inLP: '/a//../b',
        wantLP: '/b',
      },
      {
        inRef: 'https://example.com/a/%2e%2e/b',
        wantRef: 'https://example.com/b',
        inLP: '/a/%2e%2e/b',
        wantLP: '/b',
      },
      {
        inRef: 'https://example.com',
        wantRef: 'https://example.com/',
        inLP: 'https://portal.example.com',
        wantLP: '/',
      },
    ]) {
      window.localStorage.clear()
      window.sessionStorage.clear()
      const fresh = await loadFreshStorage()
      const got = fresh.captureSignupAttribution(
        `?referrer=${encodeURIComponent(tc.inRef)}&landing_page=${encodeURIComponent(tc.inLP)}`,
        '',
        'https://app.example.com',
        '/sign-up'
      )
      expect(got?.referrer).toBe(tc.wantRef)
      expect(got?.landing_page).toBe(tc.wantLP)
    }
  })

  test('frontend cache version migration preserves aff_captured_at and signup_attribution', async () => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    const startMs = Date.now()
    const storage = await loadFreshStorage()
    storage.saveAffiliateCode('keep1', startMs)
    storage.captureSignupAttribution(
      '?utm_source=google&entry_site=exampleportal',
      '',
      'https://app.example.com',
      '/sign-up',
      startMs
    )
    window.localStorage.setItem('newapi:default:cache-version', 'legacy-v0')
    const { initializeFrontendCache } = await import('@/lib/frontend-cache')
    initializeFrontendCache()
    expect(window.localStorage.getItem('aff')).toBe('keep1')
    expect(window.localStorage.getItem('aff_captured_at')).toBe(String(startMs))
    expect(window.localStorage.getItem('signup_attribution')).not.toBeNull()
  })

  test('rejects leading/trailing whitespace and non-ASCII affiliate codes without trimming into a new code', async () => {
    const storage = await loadFreshStorage()
    const badCodes = [
      `${'a'.repeat(31)}\u00a0`,
      '\tab12',
      `${'\u00a0'.repeat(14)}\tab12`,
      ' ab12',
      'ab12 ',
    ]
    for (const raw of badCodes) {
      window.localStorage.clear()
      window.sessionStorage.clear()
      expect(
        storage.captureAffiliateCodeFromSearch(
          `?aff=${encodeURIComponent(raw)}`,
          'https://app.example.com',
          '/sign-up'
        )
      ).toBe('')
      expect(storage.getAffiliateCode()).toBe('')
    }

    // Landing page with URL inside query string still strips query cleanly before checking scheme.
    const got = storage.captureSignupAttribution(
      `?landing_page=${encodeURIComponent('/pricing?next=https://example.com/')}`,
      '',
      'https://app.example.com',
      '/sign-up'
    )
    expect(got?.landing_page).toBe('/pricing')
  })

  test('clears stale sessionStorage override when both localStorage and sessionStorage writes fail', async () => {
    const startMs = Date.now()
    const s1 = await loadFreshStorage()
    window.localStorage.setItem('aff', 'old')
    window.localStorage.setItem('aff_captured_at', String(startMs))
    window.sessionStorage.setItem(
      'newapi:auth:aff_override',
      JSON.stringify({ active: true, code: 'old', capturedAt: startMs })
    )

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    s1.saveAffiliateCode('next', startMs)
    expect(s1.getAffiliateCode(startMs)).toBe('next')
    // Best-effort removal cleared the stale session override and stale localStorage key.
    expect(window.sessionStorage.getItem('newapi:auth:aff_override')).toBeNull()
    expect(window.localStorage.getItem('aff')).toBeNull()
  })

  test('clears pre-auth attribution when deferred session resolution restores an authenticated user', async () => {
    const origReferrerDesc = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'referrer'
    )
    try {
      const storage = await loadFreshStorage()
      const { applyAuthBundle, clearAuthentication } =
        await import('@/lib/auth-session')
      storage.captureAffiliateCodeFromSearch(
        '?aff=ab12',
        'https://app.example.com',
        '/dashboard',
        undefined,
        true
      )
      storage.captureSignupAttribution(
        '?utm_source=google&entry_site=exampleportal',
        '',
        'https://app.example.com',
        '/dashboard'
      )
      expect(storage.getAffiliateCode()).toBe('ab12')
      expect(storage.getSignupAttribution()).toBeDefined()

      // Deferred resolveAuthentication() recovers an existing session without a session-hint cookie.
      applyAuthBundle(
        {
          access_token: 'tok-1',
          token_type: 'Bearer',
          access_expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id: 42, username: 'existing-user', role: 1 },
          session: {
            sid: 'sid-deferred',
            current: true,
            login_method: 'password',
            ip: '127.0.0.1',
            user_agent: 'test',
            created_at: 1,
            last_active_at: 1,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
          },
        },
        false
      )
      // Later sign-out must not leave the prior user's pre-auth attribution for a new signup.
      clearAuthentication(false)
      expect(storage.getAffiliateCode()).toBe('')
      expect(storage.getSignupAttribution()).toBeUndefined()
    } finally {
      if (origReferrerDesc) {
        Object.defineProperty(document, 'referrer', origReferrerDesc)
      }
    }
  })

  describe('full TanStack Router redirect lifecycle', () => {
    const origHref = window.location.href
    const origReferrerDesc = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'referrer'
    )

    afterEach(() => {
      vi.doUnmock('@/lib/auth-session')
      vi.doUnmock('@/features/setup/api')
      vi.doUnmock('@/lib/nav-modules')
      vi.doUnmock('@/features/pricing')
      vi.doUnmock('@/components/layout')
      window.history.replaceState({}, '', origHref)
      if (origReferrerDesc) {
        Object.defineProperty(document, 'referrer', origReferrerDesc)
      }
    })

    async function runFullRouterFlow(initialUrl: string, referrer = '') {
      window.localStorage.clear()
      window.sessionStorage.clear()
      vi.resetModules()
      Object.defineProperty(document, 'referrer', {
        configurable: true,
        value: referrer,
      })
      window.history.replaceState({}, '', initialUrl)

      vi.doMock('@/lib/auth-session', () => ({
        bootstrapAuthentication: vi.fn().mockResolvedValue(undefined),
        resolveAuthentication: vi.fn().mockResolvedValue(undefined),
        clearAuthenticatedClientState: vi.fn(),
        clearAuthentication: vi.fn(),
      }))
      vi.doMock('@/features/setup/api', () => ({
        getSetupStatus: vi.fn().mockResolvedValue({
          success: true,
          data: { status: true },
        }),
      }))
      vi.doMock('@/lib/nav-modules', () => ({
        getModuleAccessForGuard: vi.fn().mockResolvedValue({
          enabled: false,
          requireAuth: false,
        }),
      }))
      vi.doMock('@/features/pricing', () => ({
        Pricing: () => null,
      }))
      vi.doMock('@/components/layout', () => ({
        AuthenticatedLayout: () => null,
      }))

      const { QueryClient } = await import('@tanstack/react-query')
      const {
        createMemoryHistory,
        createRootRouteWithContext,
        createRoute,
        createRouter,
      } = await import('@tanstack/react-router')

      // Load real production route guards directly without pulling unrelated chart pages.
      const { Route: realRoot } = await import('@/routes/__root')
      const { Route: realRegister } = await import('@/routes/(auth)/register')
      const { Route: realAuth } = await import('@/routes/_authenticated/route')
      const { Route: realPricing } = await import('@/routes/pricing/index')
      const { api } = await import('@/lib/api')
      const { createOAuthAuthorization, register } = await import('../../api')
      const storage = await import('../storage')

      const post = vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: 'flow-token-router' },
      })

      const testRoot = createRootRouteWithContext<{
        queryClient: InstanceType<typeof QueryClient>
      }>()({
        beforeLoad: (args) =>
          realRoot.options.beforeLoad?.(
            args as unknown as Parameters<
              NonNullable<typeof realRoot.options.beforeLoad>
            >[0]
          ),
      })
      const homeRoute = createRoute({
        getParentRoute: () => testRoot,
        path: '/',
      })
      const signInRoute = createRoute({
        getParentRoute: () => testRoot,
        path: '/sign-in',
      })
      const signUpRoute = createRoute({
        getParentRoute: () => testRoot,
        path: '/sign-up',
      })
      const registerRoute = createRoute({
        getParentRoute: () => testRoot,
        path: '/register',
        beforeLoad: (args) =>
          realRegister.options.beforeLoad?.(
            args as unknown as Parameters<
              NonNullable<typeof realRegister.options.beforeLoad>
            >[0]
          ),
      })
      const pricingRoute = createRoute({
        getParentRoute: () => testRoot,
        path: '/pricing',
        validateSearch: realPricing.options.validateSearch,
        beforeLoad: (args) =>
          realPricing.options.beforeLoad?.(
            args as unknown as Parameters<
              NonNullable<typeof realPricing.options.beforeLoad>
            >[0]
          ),
      })
      const pricingModelRoute = createRoute({
        getParentRoute: () => testRoot,
        path: '/pricing/$modelId',
        validateSearch: realPricing.options.validateSearch,
        beforeLoad: (args) =>
          realPricing.options.beforeLoad?.(
            args as unknown as Parameters<
              NonNullable<typeof realPricing.options.beforeLoad>
            >[0]
          ),
      })
      const authedLayout = createRoute({
        getParentRoute: () => testRoot,
        id: '_authenticated',
        beforeLoad: (args) =>
          realAuth.options.beforeLoad?.(
            args as unknown as Parameters<
              NonNullable<typeof realAuth.options.beforeLoad>
            >[0]
          ),
      })
      const dashboardRoute = createRoute({
        getParentRoute: () => authedLayout,
        path: '/dashboard',
      })

      const routeTree = testRoot.addChildren([
        homeRoute,
        signInRoute,
        signUpRoute,
        registerRoute,
        pricingRoute,
        pricingModelRoute,
        authedLayout.addChildren([dashboardRoute]),
      ])

      const router = createRouter({
        routeTree,
        context: { queryClient: new QueryClient() },
        history: createMemoryHistory({ initialEntries: [initialUrl] }),
      })
      await router.load()

      // Simulate SignUpForm mount re-calling capture on the post-redirect router URL.
      storage.captureAffiliateCodeFromSearch(
        router.state.location.searchStr,
        window.location.origin,
        router.state.location.pathname
      )
      storage.captureSignupAttribution(
        router.state.location.searchStr,
        referrer,
        window.location.origin,
        router.state.location.pathname
      )

      await createOAuthAuthorization('github', 'login')
      const oauthBody = post.mock.calls.at(-1)?.[1] as {
        aff?: string
        attribution?: Record<string, string>
      }

      const attr = storage.getSignupAttribution()
      await register({
        username: 'router-user',
        password: 'password123',
        aff_code: storage.getAffiliateCode(),
        ...(attr ? { attribution: attr } : {}),
      })
      const registerBody = post.mock.calls.at(-1)?.[1] as {
        aff_code?: string
        attribution?: Record<string, string>
      }

      return {
        finalPath: router.state.location.pathname,
        finalHash: router.state.location.hash,
        oauthBody,
        registerBody,
      }
    }

    test('preserves scientific-notation aff=10e2 across /register, /login, /console, /dashboard/, and /pricing/<utf8>', async () => {
      for (const entry of [
        { url: '/register?aff=10e2', wantPath: '/sign-up' },
        { url: '/login?aff=10e2', wantPath: '/sign-in' },
        { url: '/console?aff=10e2', wantPath: '/sign-in' },
        { url: '/dashboard/?aff=10e2', wantPath: '/sign-in' },
        { url: '/pricing/%E6%A8%A1%E5%9E%8B?aff=10e2', wantPath: '/' },
      ]) {
        const res = await runFullRouterFlow(entry.url)
        expect(res.finalPath).toBe(entry.wantPath)
        expect(res.oauthBody.aff).toBe('10e2')
        expect(res.registerBody.aff_code).toBe('10e2')
      }
    })

    test('preserves hash fragments cleanly on /register#help and /register?aff=ab#cd', async () => {
      const hashOnly = await runFullRouterFlow('/register#help')
      expect(hashOnly.finalPath).toBe('/sign-up')
      expect(hashOnly.finalHash).toBe('help')
      expect(hashOnly.oauthBody.aff).toBeUndefined()

      const affWithHash = await runFullRouterFlow('/register?aff=ab#cd')
      expect(affWithHash.finalPath).toBe('/sign-up')
      expect(affWithHash.finalHash).toBe('cd')
      expect(affWithHash.oauthBody.aff).toBe('ab')
      expect(affWithHash.registerBody.aff_code).toBe('ab')
    })

    test('does not fabricate portal referrer when disabled /pricing redirects to /', async () => {
      const res = await runFullRouterFlow(
        '/pricing?entry_site=exampleportal&landing_page=/pricing&aff=ab12',
        'https://portal.example.com/compare'
      )
      expect(res.finalPath).toBe('/')
      expect(res.oauthBody.aff).toBe('ab12')
      expect(res.oauthBody.attribution).toEqual({
        entry_site: 'exampleportal',
        landing_page: '/pricing',
      })
      expect(res.registerBody.attribution).toEqual({
        entry_site: 'exampleportal',
        landing_page: '/pricing',
      })
    })
  })
})
