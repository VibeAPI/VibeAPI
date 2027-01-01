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
/**
 * Utilities for managing authentication-related browser storage
 */

import type { SignupAttribution } from '../types'
import { sanitizeAuthRedirect } from './auth-redirect'

// ============================================================================
// LocalStorage Keys & Constants
// ============================================================================

const STORAGE_KEYS = {
  AFFILIATE: 'aff',
  AFFILIATE_CAPTURED_AT: 'aff_captured_at',
  ATTRIBUTION: 'signup_attribution',
  STATUS: 'status',
} as const

const SESSION_OVERRIDE_KEYS = {
  AFFILIATE: 'newapi:auth:aff_override',
  ATTRIBUTION: 'newapi:auth:attr_override',
} as const

const SOURCE_TRACK_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'referrer',
] as const

const PORTAL_TRACK_KEYS = ['entry_site', 'landing_page', 'cta_pos'] as const

const ATTRIBUTION_PARAM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'entry_site',
  'landing_page',
  'cta_pos',
] as const

const MAX_AFF_BYTES = 32
const MAX_PARAM_LEN = 128
const MAX_PATH_LEN = 255
const MAX_TOKEN_LEN = 64
const MAX_HOST_LEN = 253
const MAX_LABEL_LEN = 63

export const ATTRIBUTION_TTL_MS = 30 * 24 * 60 * 60 * 1000

interface StoredAttributionRecord {
  v: 1
  captured_at: number
  attribution: SignupAttribution
}

// Page-session authoritative overrides activated whenever localStorage write/remove
// throws (including quota-exceeded states where localStorage.getItem still returns stale values).
// Persisted to sessionStorage as well so cross-document OAuth round-trips in the same tab
// never resurrect stale localStorage affiliate codes or attribution records.
interface AffiliateOverrideState {
  active: boolean
  code: string
  capturedAt: number
}

interface AttributionOverrideState {
  active: boolean
  record: StoredAttributionRecord | null
}

let memoryAffiliateOverride: AffiliateOverrideState = {
  active: false,
  code: '',
  capturedAt: 0,
}

let memoryAttributionOverride: AttributionOverrideState = {
  active: false,
  record: null,
}

// Browser document.referrer is evaluated at most once per page load so subsequent SPA
// navigations or OAuth error fallbacks never reuse an earlier portal/IdP referrer.
let documentReferrerConsumed = false
let initialDocumentEntryCaptured = false
// Once a valid affiliate code is captured from the document's initial raw URL, lock it
// for this document so in-app redirects re-serialized by the router (e.g., 10e2 -> 1000)
// cannot overwrite the original code.
let documentInitialAffiliateLocked = false

interface InitialDocumentEntrySnapshot {
  pathname: string
  search: string
  origin: string
  referrer: string
}

let stagedInitialDocumentEntry: InitialDocumentEntrySnapshot | null = null

export function formatHashSuffix(hash: string | undefined): string {
  if (!hash) return ''
  return hash.startsWith('#') ? hash : `#${hash}`
}

export function sameNormalizedPath(a: string, b: string): boolean {
  const norm = (value: string): string => {
    let decoded = value
    try {
      decoded = decodeURIComponent(value)
    } catch {
      // Keep original path if malformed percent-encoding is present.
    }
    const trimmed = decoded.replace(/\/+$/, '')
    return trimmed || '/'
  }
  return norm(a) === norm(b)
}

export function stageInitialDocumentEntry(
  pathname: string,
  search: string,
  origin: string,
  referrer: string
): void {
  if (initialDocumentEntryCaptured || stagedInitialDocumentEntry !== null) {
    return
  }
  stagedInitialDocumentEntry = { pathname, search, origin, referrer }
}

export function consumeStagedInitialDocumentEntry(): InitialDocumentEntrySnapshot | null {
  const snapshot = stagedInitialDocumentEntry
  stagedInitialDocumentEntry = null
  return snapshot
}

export function markDocumentReferrerConsumed(): void {
  documentReferrerConsumed = true
  initialDocumentEntryCaptured = true
  stagedInitialDocumentEntry = null
}

export function hasCapturedInitialDocumentEntry(): boolean {
  return initialDocumentEntryCaptured
}

export function markInitialDocumentEntryCaptured(): void {
  initialDocumentEntryCaptured = true
}

/**
 * Called whenever an authenticated session bundle is applied (including deferred
 * refresh resolution when a session-hint cookie was absent). Clears any pending
 * pre-auth affiliate code or attribution captured during the current document so
 * signing out later never leaks the authenticated user's navigation into a new signup.
 */
export function clearPendingAttributionOnAuthenticated(): void {
  markDocumentReferrerConsumed()
  clearAffiliateCode()
  clearSignupAttribution()
}

function writeSessionOverride(key: string, payload: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(payload))
  } catch {
    // Best-effort removal of any older session override so stale backup records cannot survive.
    try {
      window.sessionStorage.removeItem(key)
    } catch {
      // Ignore when sessionStorage is completely unavailable; module memory override stays active.
    }
  }
}

function clearSessionOverride(key: string): void {
  try {
    window.sessionStorage.removeItem(key)
  } catch {
    // Ignore sessionStorage removal errors.
  }
}

function readSessionAffiliateOverride(): AffiliateOverrideState | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_OVERRIDE_KEYS.AFFILIATE)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const obj = parsed as Record<string, unknown>
    if (obj.active !== true) return null
    return {
      active: true,
      code: typeof obj.code === 'string' ? obj.code : '',
      capturedAt:
        typeof obj.capturedAt === 'number' && Number.isFinite(obj.capturedAt)
          ? obj.capturedAt
          : 0,
    }
  } catch {
    return null
  }
}

function readSessionAttributionOverride(): AttributionOverrideState | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_OVERRIDE_KEYS.ATTRIBUTION)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const obj = parsed as Record<string, unknown>
    if (obj.active !== true) return null
    if (obj.record === null) {
      return { active: true, record: null }
    }
    if (obj.record && typeof obj.record === 'object') {
      const rec = obj.record as Record<string, unknown>
      if (
        rec.v === 1 &&
        typeof rec.captured_at === 'number' &&
        Number.isFinite(rec.captured_at) &&
        rec.captured_at > 0 &&
        rec.attribution &&
        typeof rec.attribution === 'object'
      ) {
        return {
          active: true,
          record: {
            v: 1,
            captured_at: rec.captured_at,
            attribution: sanitizeAttributionObject(
              rec.attribution as Record<string, unknown>
            ),
          },
        }
      }
    }
    return { active: true, record: null }
  } catch {
    return null
  }
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

/**
 * Treat affiliate codes as opaque visible-ASCII tokens (<= 32 UTF-8 bytes).
 * Validate the raw decoded string directly without trimming or deleting characters so
 * whitespace, control runes, or non-ASCII characters can never manufacture another code.
 */
function sanitizeAffiliateCode(raw: string): string {
  if (!raw || utf8ByteLength(raw) > MAX_AFF_BYTES) {
    return ''
  }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code <= 0x20 || code >= 0x7f) {
      return ''
    }
  }
  return raw
}

// ============================================================================
// Affiliate Code Storage
// ============================================================================

/**
 * Get affiliate code from memory/session override or localStorage, enforcing the 32-byte
 * server limit and 30-day TTL so invalid or untimed legacy values never persist indefinitely.
 */
export function getAffiliateCode(nowMs?: number): string {
  if (typeof window === 'undefined') return ''
  const now = nowMs ?? Date.now()
  if (memoryAffiliateOverride.active) {
    if (
      !memoryAffiliateOverride.code ||
      memoryAffiliateOverride.capturedAt <= 0 ||
      now - memoryAffiliateOverride.capturedAt > ATTRIBUTION_TTL_MS
    ) {
      memoryAffiliateOverride = { active: true, code: '', capturedAt: 0 }
      writeSessionOverride(
        SESSION_OVERRIDE_KEYS.AFFILIATE,
        memoryAffiliateOverride
      )
      return ''
    }
    return sanitizeAffiliateCode(memoryAffiliateOverride.code)
  }
  const sessionOverride = readSessionAffiliateOverride()
  if (sessionOverride?.active) {
    memoryAffiliateOverride = sessionOverride
    if (
      !sessionOverride.code ||
      sessionOverride.capturedAt <= 0 ||
      now - sessionOverride.capturedAt > ATTRIBUTION_TTL_MS
    ) {
      memoryAffiliateOverride = { active: true, code: '', capturedAt: 0 }
      writeSessionOverride(
        SESSION_OVERRIDE_KEYS.AFFILIATE,
        memoryAffiliateOverride
      )
      return ''
    }
    return sanitizeAffiliateCode(sessionOverride.code)
  }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEYS.AFFILIATE)
    if (!stored) return ''
    const clean = sanitizeAffiliateCode(stored)
    if (!clean) {
      clearAffiliateCode()
      return ''
    }
    const rawCapturedAt = window.localStorage.getItem(
      STORAGE_KEYS.AFFILIATE_CAPTURED_AT
    )
    if (rawCapturedAt === null) {
      try {
        window.localStorage.setItem(
          STORAGE_KEYS.AFFILIATE_CAPTURED_AT,
          String(now)
        )
        return clean
      } catch {
        // Never allow untimed legacy affiliate codes to bypass the 30-day TTL permanently.
        clearAffiliateCode()
        return ''
      }
    }
    const capturedAt = Number(rawCapturedAt)
    if (
      !Number.isFinite(capturedAt) ||
      capturedAt <= 0 ||
      now - capturedAt > ATTRIBUTION_TTL_MS
    ) {
      clearAffiliateCode()
      return ''
    }
    return clean
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to get affiliate code:', error)
    return ''
  }
}

/**
 * Save affiliate code to localStorage (or authoritative session+memory override if write fails).
 * Values exceeding the server's 32-byte cap or containing non-ASCII/control characters are rejected.
 */
export function saveAffiliateCode(code: string, nowMs?: number): void {
  if (typeof window === 'undefined') return
  const clean = sanitizeAffiliateCode(code)
  if (!clean) return
  const now = nowMs ?? Date.now()
  try {
    window.localStorage.setItem(STORAGE_KEYS.AFFILIATE, clean)
    window.localStorage.setItem(STORAGE_KEYS.AFFILIATE_CAPTURED_AT, String(now))
    memoryAffiliateOverride = { active: false, code: '', capturedAt: 0 }
    clearSessionOverride(SESSION_OVERRIDE_KEYS.AFFILIATE)
  } catch (error) {
    // Best-effort removal of stale persisted values so quota errors cannot resurrect an older inviter.
    try {
      window.localStorage.removeItem(STORAGE_KEYS.AFFILIATE)
      window.localStorage.removeItem(STORAGE_KEYS.AFFILIATE_CAPTURED_AT)
    } catch {
      // Fall back to sessionStorage + memory override below.
    }
    memoryAffiliateOverride = { active: true, code: clean, capturedAt: now }
    writeSessionOverride(
      SESSION_OVERRIDE_KEYS.AFFILIATE,
      memoryAffiliateOverride
    )
    // eslint-disable-next-line no-console
    console.error('Failed to save affiliate code:', error)
  }
}

/**
 * Clear stored affiliate code after signup or login completion.
 */
export function clearAffiliateCode(): void {
  documentInitialAffiliateLocked = false
  if (typeof window === 'undefined') {
    memoryAffiliateOverride = { active: false, code: '', capturedAt: 0 }
    return
  }
  try {
    window.localStorage.removeItem(STORAGE_KEYS.AFFILIATE)
    window.localStorage.removeItem(STORAGE_KEYS.AFFILIATE_CAPTURED_AT)
    memoryAffiliateOverride = { active: false, code: '', capturedAt: 0 }
    clearSessionOverride(SESSION_OVERRIDE_KEYS.AFFILIATE)
  } catch (error) {
    memoryAffiliateOverride = { active: true, code: '', capturedAt: 0 }
    writeSessionOverride(
      SESSION_OVERRIDE_KEYS.AFFILIATE,
      memoryAffiliateOverride
    )
    // eslint-disable-next-line no-console
    console.error('Failed to clear affiliate code:', error)
  }
}

// ============================================================================
// First-Touch Signup Attribution Storage
// ============================================================================

const RESERVED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.localdomain',
] as const

const LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const ALPHA_TLD_REGEX = /^[a-z]{2,63}$/
const PUNYCODE_TLD_REGEX = /^xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?$/
const VALID_PERCENT_ENCODING_REGEX = /^(?:[^%]|%[0-9a-fA-F]{2})*$/

function hasForbiddenURLChar(value: string): boolean {
  if (/\s/.test(value)) return true
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (
      code <= 0x20 ||
      code === 0x5c ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0xd800 && code <= 0xdfff)
    ) {
      return true
    }
  }
  return false
}

export function isOAuthCallbackPath(pathname: string): boolean {
  const lower = pathname.toLowerCase()
  return lower === '/oauth' || lower.startsWith('/oauth/')
}

function stripUnsafeChars(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0xd800 && code <= 0xdfff)
    ) {
      continue
    }
    out += value[i]
  }
  return out
}

function truncatePreservingPercentEncoding(
  value: string,
  maxLen: number
): string {
  const truncated = value.slice(0, maxLen)
  if (truncated.endsWith('%')) {
    return truncated.slice(0, -1)
  }
  if (truncated.length >= 2 && truncated.at(-2) === '%') {
    return truncated.slice(0, -2)
  }
  return truncated
}

function isValidPublicHostname(host: string): boolean {
  if (!host || host.length > MAX_HOST_LEN) return false
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return false
  }
  if (host === 'localhost' || host === 'home.arpa') return false
  for (const suffix of RESERVED_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) return false
  }
  const labels = host.split('.')
  if (labels.length < 2) return false
  for (const label of labels) {
    if (!label || label.length > MAX_LABEL_LEN || !LABEL_REGEX.test(label)) {
      return false
    }
  }
  const tld = labels.at(-1) ?? ''
  return ALPHA_TLD_REGEX.test(tld) || PUNYCODE_TLD_REGEX.test(tld)
}

function extractRawAuthorityHost(rawUrl: string): string {
  const schemeIdx = rawUrl.indexOf('://')
  if (schemeIdx < 0) return ''
  const afterScheme = rawUrl.slice(schemeIdx + 3)
  const endIdx = afterScheme.search(/[/?#]/)
  const authority = endIdx >= 0 ? afterScheme.slice(0, endIdx) : afterScheme
  const atIdx = authority.lastIndexOf('@')
  return atIdx >= 0 ? authority.slice(atIdx + 1) : authority
}

function extractRawUrlPath(rawUrl: string): string {
  const schemeIdx = rawUrl.indexOf('://')
  if (schemeIdx < 0) return '/'
  const afterScheme = rawUrl.slice(schemeIdx + 3)
  const slashIdx = afterScheme.indexOf('/')
  const queryIdx = afterScheme.search(/[?#]/)
  if (slashIdx < 0 || (queryIdx >= 0 && queryIdx < slashIdx)) {
    return '/'
  }
  const rest = afterScheme.slice(slashIdx)
  const endIdx = rest.search(/[?#]/)
  return endIdx >= 0 ? rest.slice(0, endIdx) : rest
}

function getHostnameFromOrigin(origin: string): string {
  if (!origin) return ''
  try {
    return new URL(origin).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function normalizeUrlPath(rawPath: string): string {
  if (!rawPath) return '/'
  const hadTrailingSlash = rawPath.endsWith('/')
  const prefixed = rawPath.startsWith('/') ? rawPath : `/${rawPath}`
  const stack: string[] = []
  for (const seg of prefixed.split('/')) {
    if (!seg) continue
    const lower = seg.toLowerCase()
    if (lower === '.' || lower === '%2e') continue
    if (
      lower === '..' ||
      lower === '%2e%2e' ||
      lower === '.%2e' ||
      lower === '%2e.'
    ) {
      stack.pop()
      continue
    }
    stack.push(seg)
  }
  if (stack.length === 0) return '/'
  const cleaned = `/${stack.join('/')}`
  return hadTrailingSlash ? `${cleaned}/` : cleaned
}

function sanitizeExternalReferrer(
  rawReferrer: string,
  currentOrigin: string
): string | undefined {
  const trimmed = rawReferrer.trim()
  if (!trimmed || hasForbiddenURLChar(trimmed)) {
    return undefined
  }
  const currentHost = getHostnameFromOrigin(currentOrigin)

  if (!trimmed.includes('://')) {
    if (/[:/?#@]/.test(trimmed)) return undefined
    const host = trimmed.toLowerCase()
    if (!isValidPublicHostname(host)) return undefined
    if (currentHost && host === currentHost) return undefined
    const normalized = `https://${host}/`
    return normalized.length <= MAX_PATH_LEN ? normalized : undefined
  }

  try {
    const rawHost = extractRawAuthorityHost(trimmed)
    if (!rawHost || rawHost.includes(':')) return undefined
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined
    }
    if (parsed.port) return undefined
    const host = parsed.hostname.toLowerCase()
    if (!isValidPublicHostname(host)) return undefined
    if (
      currentOrigin &&
      parsed.origin.toLowerCase() === currentOrigin.toLowerCase()
    ) {
      return undefined
    }
    const rawPath = extractRawUrlPath(trimmed)
    if (!VALID_PERCENT_ENCODING_REGEX.test(rawPath)) return undefined
    const path = normalizeUrlPath(rawPath)
    const prefix = `${parsed.protocol}//${host}`
    if (prefix.length + 1 > MAX_PATH_LEN) return undefined
    return truncatePreservingPercentEncoding(`${prefix}${path}`, MAX_PATH_LEN)
  } catch {
    return undefined
  }
}

function sanitizeLandingPath(rawPath: string): string | undefined {
  const trimmed = stripUnsafeChars(rawPath.trim())
  if (!trimmed || hasForbiddenURLChar(trimmed) || trimmed.startsWith('//')) {
    return undefined
  }
  const clean = trimmed.split(/[?#]/, 1)[0]?.trim() ?? ''
  if (!clean) return undefined
  if (clean.includes('://')) {
    try {
      const parsed = new URL(clean)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return undefined
      }
      const rawPathname = extractRawUrlPath(clean)
      if (!VALID_PERCENT_ENCODING_REGEX.test(rawPathname)) return undefined
      return truncatePreservingPercentEncoding(
        normalizeUrlPath(rawPathname),
        MAX_PATH_LEN
      )
    } catch {
      return undefined
    }
  }
  if (clean.includes(':') && !clean.startsWith('/')) return undefined
  if (!VALID_PERCENT_ENCODING_REGEX.test(clean)) return undefined
  const normalized = clean.startsWith('/') ? clean : `/${clean}`
  return truncatePreservingPercentEncoding(
    normalizeUrlPath(normalized),
    MAX_PATH_LEN
  )
}

function sanitizeAttributionParam(
  key: (typeof ATTRIBUTION_PARAM_KEYS)[number],
  raw: string
): string | undefined {
  const trimmed = stripUnsafeChars(raw.trim())
  if (!trimmed) return undefined
  if (key === 'landing_page') return sanitizeLandingPath(trimmed)
  if (key === 'entry_site' || key === 'cta_pos') {
    const normalized = trimmed.toLowerCase().replaceAll(/[^a-z0-9._-]/g, '')
    return normalized ? normalized.slice(0, MAX_TOKEN_LEN) : undefined
  }
  return trimmed.slice(0, MAX_PARAM_LEN)
}

function sanitizeAttributionObject(
  input: Record<string, unknown>
): SignupAttribution {
  const result: SignupAttribution = {}
  for (const key of ATTRIBUTION_PARAM_KEYS) {
    const value = input[key]
    if (typeof value === 'string') {
      const clean = sanitizeAttributionParam(key, value)
      if (clean) result[key] = clean
    }
  }
  if (typeof input.referrer === 'string') {
    const cleanRef = sanitizeExternalReferrer(input.referrer, '')
    if (cleanRef) result.referrer = cleanRef
  }
  return result
}

function extractMergedSearchParams(
  search: string,
  currentOrigin: string
): URLSearchParams {
  const merged = new URLSearchParams(search)
  const redirectTarget = merged.get('redirect')
  if (!redirectTarget || !currentOrigin) return merged
  const safeRedirect = sanitizeAuthRedirect(redirectTarget, currentOrigin)
  if (!safeRedirect) return merged
  try {
    const nestedParams = new URL(safeRedirect, currentOrigin).searchParams
    for (const [k, v] of nestedParams.entries()) {
      if (!merged.has(k)) {
        merged.set(k, v)
      }
    }
  } catch {
    // Ignore malformed nested redirect URLs.
  }
  return merged
}

function readStoredAttributionRecord(): StoredAttributionRecord | null {
  if (memoryAttributionOverride.active) {
    return memoryAttributionOverride.record
  }
  const sessionOverride = readSessionAttributionOverride()
  if (sessionOverride?.active) {
    memoryAttributionOverride = sessionOverride
    return sessionOverride.record
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.ATTRIBUTION)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      clearSignupAttribution()
      return null
    }
    const obj = parsed as Record<string, unknown>
    if (
      obj.v === 1 &&
      typeof obj.captured_at === 'number' &&
      Number.isFinite(obj.captured_at) &&
      obj.captured_at > 0 &&
      obj.attribution &&
      typeof obj.attribution === 'object'
    ) {
      return {
        v: 1,
        captured_at: obj.captured_at,
        attribution: sanitizeAttributionObject(
          obj.attribution as Record<string, unknown>
        ),
      }
    }
    // Reject malformed or legacy untimed records so TTL has no permanent bypass.
    clearSignupAttribution()
    return null
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to get signup attribution:', error)
    return null
  }
}

/**
 * Clear stored signup attribution from localStorage (or authoritative session+memory override)
 * and keep browser document.referrer consumed for the remainder of the SPA document.
 */
export function clearSignupAttribution(): void {
  documentReferrerConsumed = true
  if (typeof window === 'undefined') {
    memoryAttributionOverride = { active: false, record: null }
    return
  }
  try {
    window.localStorage.removeItem(STORAGE_KEYS.ATTRIBUTION)
    memoryAttributionOverride = { active: false, record: null }
    clearSessionOverride(SESSION_OVERRIDE_KEYS.ATTRIBUTION)
  } catch (error) {
    memoryAttributionOverride = { active: true, record: null }
    writeSessionOverride(
      SESSION_OVERRIDE_KEYS.ATTRIBUTION,
      memoryAttributionOverride
    )
    // eslint-disable-next-line no-console
    console.error('Failed to clear signup attribution:', error)
  }
}

/**
 * Get stored first-touch signup attribution, or undefined when blank or expired.
 */
export function getSignupAttribution(
  nowMs?: number
): SignupAttribution | undefined {
  if (typeof window === 'undefined') return undefined
  const record = readStoredAttributionRecord()
  if (!record) return undefined
  const now = nowMs ?? Date.now()
  if (now - record.captured_at > ATTRIBUTION_TTL_MS) {
    clearSignupAttribution()
    return undefined
  }
  const clean = sanitizeAttributionObject(
    record.attribution as Record<string, unknown>
  )
  return Object.keys(clean).length > 0 ? clean : undefined
}

/**
 * Capture affiliate code from top-level search or a safe same-origin redirect parameter.
 * When lockForDocument is true (initial raw browser entry), a valid captured code is locked
 * for the rest of the document so router-re-serialized redirects (e.g., 10e2 -> 1000) cannot
 * overwrite the original raw parameter.
 */
export function captureAffiliateCodeFromSearch(
  search?: string,
  currentOrigin?: string,
  pathname?: string,
  nowMs?: number,
  lockForDocument = false
): string {
  if (typeof window === 'undefined') return ''
  const effectivePath = pathname ?? window.location.pathname
  if (isOAuthCallbackPath(effectivePath)) return getAffiliateCode(nowMs)
  if (documentInitialAffiliateLocked && !lockForDocument) {
    return getAffiliateCode(nowMs)
  }
  const params = extractMergedSearchParams(
    search ?? window.location.search,
    currentOrigin ?? window.location.origin
  )
  const rawAff = params.get('aff')
  if (rawAff !== null) {
    const clean = sanitizeAffiliateCode(rawAff)
    if (clean) {
      saveAffiliateCode(clean, nowMs)
      if (lockForDocument) {
        documentInitialAffiliateLocked = true
      }
      return clean
    }
  }
  return getAffiliateCode(nowMs)
}

/**
 * Capture first-touch UTM, external referrer, and external portal landing metadata
 * from the landing URL (or a safe same-origin redirect target).
 *
 * Source track (utm_*, referrer) and portal track (entry_site, landing_page, cta_pos)
 * are frozen independently on first valid capture to avoid stitching unrelated visits.
 * Browser document.referrer is evaluated at most once on the document's initial entry
 * and is never used as a fallback during portal handoffs or subsequent SPA navigations.
 */
export function captureSignupAttribution(
  search?: string,
  referrer?: string,
  currentOrigin?: string,
  pathname?: string,
  nowMs?: number
): SignupAttribution | undefined {
  if (typeof window === 'undefined') return undefined
  const effectivePath = pathname ?? window.location.pathname
  if (isOAuthCallbackPath(effectivePath)) {
    documentReferrerConsumed = true
    return getSignupAttribution(nowMs)
  }

  const canEvaluateBrowserReferrer = !documentReferrerConsumed
  documentReferrerConsumed = true

  const effectiveOrigin = currentOrigin ?? window.location.origin
  const query = extractMergedSearchParams(
    search ?? window.location.search,
    effectiveOrigin
  )

  const incomingSource: SignupAttribution = {}
  const incomingPortal: SignupAttribution = {}
  for (const key of ATTRIBUTION_PARAM_KEYS) {
    const raw = query.get(key)
    if (!raw) continue
    const clean = sanitizeAttributionParam(key, raw)
    if (!clean) continue
    if (key === 'entry_site' || key === 'landing_page' || key === 'cta_pos') {
      incomingPortal[key] = clean
    } else {
      incomingSource[key] = clean
    }
  }

  const hasExplicitReferrer = query.has('referrer')
  const isPortalHandoff = hasExplicitReferrer || query.has('entry_site')
  if (hasExplicitReferrer) {
    const explicitRef = sanitizeExternalReferrer(
      query.get('referrer') ?? '',
      effectiveOrigin
    )
    if (explicitRef) incomingSource.referrer = explicitRef
  } else if (canEvaluateBrowserReferrer && !isPortalHandoff) {
    const browserRef = sanitizeExternalReferrer(
      referrer ?? document.referrer ?? '',
      effectiveOrigin
    )
    if (browserRef) incomingSource.referrer = browserRef
  }

  const existingRecord = readStoredAttributionRecord()
  const now = nowMs ?? Date.now()
  let existing: SignupAttribution = {}
  let capturedAt = now
  if (existingRecord) {
    if (now - existingRecord.captured_at > ATTRIBUTION_TTL_MS) {
      clearSignupAttribution()
    } else {
      existing = sanitizeAttributionObject(
        existingRecord.attribution as Record<string, unknown>
      )
      capturedAt = existingRecord.captured_at
    }
  }

  const existingHasSource = SOURCE_TRACK_KEYS.some((k) => Boolean(existing[k]))
  const existingHasPortal = PORTAL_TRACK_KEYS.some((k) => Boolean(existing[k]))
  const incomingHasSource = SOURCE_TRACK_KEYS.some((k) =>
    Boolean(incomingSource[k])
  )
  const incomingHasPortal = PORTAL_TRACK_KEYS.some((k) =>
    Boolean(incomingPortal[k])
  )

  const merged: SignupAttribution = { ...existing }
  let changed = false

  if (!existingHasSource && incomingHasSource) {
    for (const k of SOURCE_TRACK_KEYS) {
      if (incomingSource[k]) merged[k] = incomingSource[k]
    }
    changed = true
  }

  if (!existingHasPortal && incomingHasPortal) {
    for (const k of PORTAL_TRACK_KEYS) {
      if (incomingPortal[k]) merged[k] = incomingPortal[k]
    }
    changed = true
  }

  if (!changed) {
    return Object.keys(merged).length > 0 ? merged : undefined
  }

  const record: StoredAttributionRecord = {
    v: 1,
    captured_at: capturedAt,
    attribution: merged,
  }
  try {
    window.localStorage.setItem(
      STORAGE_KEYS.ATTRIBUTION,
      JSON.stringify(record)
    )
    memoryAttributionOverride = { active: false, record: null }
    clearSessionOverride(SESSION_OVERRIDE_KEYS.ATTRIBUTION)
  } catch (error) {
    try {
      window.localStorage.removeItem(STORAGE_KEYS.ATTRIBUTION)
    } catch {
      // Fall back to sessionStorage + memory override below.
    }
    memoryAttributionOverride = { active: true, record }
    writeSessionOverride(
      SESSION_OVERRIDE_KEYS.ATTRIBUTION,
      memoryAttributionOverride
    )
    // eslint-disable-next-line no-console
    console.error('Failed to save signup attribution:', error)
  }
  return merged
}
