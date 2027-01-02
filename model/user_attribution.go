package model

import (
	"net/netip"
	"net/url"
	"strings"
	"unicode"
)

const (
	maxAttributionParamLen = 128
	maxAttributionSiteLen  = 64
	maxAttributionPathLen  = 255
	maxAttributionPosLen   = 64
	maxAttributionHostLen  = 253
	maxAttributionLabelLen = 63
)

// SignupAttribution stores first-touch acquisition metadata captured at user registration.
// Original traffic source parameters (utm_*, referrer) and external portal handoff metadata
// (entry_site, landing_page, cta_pos) are persisted in separate columns so portal paths never
// overwrite or fabricate the original acquisition source. All columns are create-only (<-:create)
// at the GORM model level to preserve first-touch immutability on subsequent user updates.
type SignupAttribution struct {
	UtmSource   string `json:"utm_source,omitempty" gorm:"type:varchar(128);column:utm_source;default:'';index;<-:create"`
	UtmMedium   string `json:"utm_medium,omitempty" gorm:"type:varchar(128);column:utm_medium;default:'';<-:create"`
	UtmCampaign string `json:"utm_campaign,omitempty" gorm:"type:varchar(128);column:utm_campaign;default:'';<-:create"`
	UtmContent  string `json:"utm_content,omitempty" gorm:"type:varchar(128);column:utm_content;default:'';<-:create"`
	UtmTerm     string `json:"utm_term,omitempty" gorm:"type:varchar(128);column:utm_term;default:'';<-:create"`
	Referrer    string `json:"referrer,omitempty" gorm:"type:varchar(255);column:referrer;default:'';<-:create"`
	EntrySite   string `json:"entry_site,omitempty" gorm:"type:varchar(64);column:entry_site;default:'';index;<-:create"`
	LandingPage string `json:"landing_page,omitempty" gorm:"type:varchar(255);column:landing_page;default:'';<-:create"`
	CtaPos      string `json:"cta_pos,omitempty" gorm:"type:varchar(64);column:cta_pos;default:'';<-:create"`
}

// IsEmpty reports whether all attribution fields are blank.
func (a SignupAttribution) IsEmpty() bool {
	return a.UtmSource == "" &&
		a.UtmMedium == "" &&
		a.UtmCampaign == "" &&
		a.UtmContent == "" &&
		a.UtmTerm == "" &&
		a.Referrer == "" &&
		a.EntrySite == "" &&
		a.LandingPage == "" &&
		a.CtaPos == ""
}

// MergeFallback fills empty fields on a from fallback without overwriting explicit values.
func (a SignupAttribution) MergeFallback(fallback *SignupAttribution) SignupAttribution {
	if fallback == nil {
		return a
	}
	if a.UtmSource == "" {
		a.UtmSource = fallback.UtmSource
	}
	if a.UtmMedium == "" {
		a.UtmMedium = fallback.UtmMedium
	}
	if a.UtmCampaign == "" {
		a.UtmCampaign = fallback.UtmCampaign
	}
	if a.UtmContent == "" {
		a.UtmContent = fallback.UtmContent
	}
	if a.UtmTerm == "" {
		a.UtmTerm = fallback.UtmTerm
	}
	if a.Referrer == "" {
		a.Referrer = fallback.Referrer
	}
	if a.EntrySite == "" {
		a.EntrySite = fallback.EntrySite
	}
	if a.LandingPage == "" {
		a.LandingPage = fallback.LandingPage
	}
	if a.CtaPos == "" {
		a.CtaPos = fallback.CtaPos
	}
	return a
}

// Normalize sanitizes and bounds all attribution fields.
// Blank inputs stay blank; no synthetic defaults such as "organic" or "direct" are injected.
func (a SignupAttribution) Normalize() SignupAttribution {
	return SignupAttribution{
		UtmSource:   sanitizeAttributionText(a.UtmSource, maxAttributionParamLen),
		UtmMedium:   sanitizeAttributionText(a.UtmMedium, maxAttributionParamLen),
		UtmCampaign: sanitizeAttributionText(a.UtmCampaign, maxAttributionParamLen),
		UtmContent:  sanitizeAttributionText(a.UtmContent, maxAttributionParamLen),
		UtmTerm:     sanitizeAttributionText(a.UtmTerm, maxAttributionParamLen),
		Referrer:    sanitizeAttributionReferrer(a.Referrer, maxAttributionPathLen),
		EntrySite:   sanitizeAttributionToken(a.EntrySite, maxAttributionSiteLen),
		LandingPage: sanitizeAttributionLandingPath(a.LandingPage, maxAttributionPathLen),
		CtaPos:      sanitizeAttributionToken(a.CtaPos, maxAttributionPosLen),
	}
}

func sanitizeAttributionText(raw string, maxRunes int) string {
	cleaned := stripUnsafeRunes(strings.TrimSpace(raw))
	return truncateRunes(cleaned, maxRunes)
}

func sanitizeAttributionToken(raw string, maxRunes int) string {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if cleaned == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(len(cleaned))
	for _, r := range cleaned {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == '-' {
			b.WriteRune(r)
		}
	}
	return truncateRunes(b.String(), maxRunes)
}

// sanitizeAttributionReferrer accepts either a validated public bare hostname (normalized to
// "https://<host>/") or an HTTP(S) URL (stripping query, fragment, and userinfo while keeping
// canonical scheme, lowercase host, and dot-normalized escaped path). Non-HTTP(S) schemes,
// whitespace, ports, private/raw IP literals, local/internal hostnames, and overly long hosts
// are rejected.
func sanitizeAttributionReferrer(raw string, maxRunes int) string {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" || hasForbiddenURLRune(cleaned) {
		return ""
	}
	if !strings.Contains(cleaned, "://") {
		if strings.ContainsAny(cleaned, ":/?#@") {
			return ""
		}
		host := strings.ToLower(cleaned)
		if !isValidPublicHostname(host) {
			return ""
		}
		normalized := "https://" + host + "/"
		if len(normalized) > maxRunes {
			return ""
		}
		return normalized
	}
	parsed, err := url.Parse(cleaned)
	if err != nil {
		return ""
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "http" && scheme != "https") || parsed.Host == "" {
		return ""
	}
	if parsed.Port() != "" || strings.Contains(parsed.Host, ":") {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	if !isValidPublicHostname(host) {
		return ""
	}
	cleanPath := normalizeURLPath(parsed.EscapedPath())
	prefix := scheme + "://" + host
	if len(prefix)+1 > maxRunes {
		return ""
	}
	return truncatePreservingPercentEncoding(prefix+cleanPath, maxRunes)
}

// normalizeURLPath resolves dot segments (including percent-encoded %2e / %2e%2e) and
// collapses duplicate slashes identically across Go and TypeScript, preserving a trailing
// slash when the original non-root path ended with one.
func normalizeURLPath(rawPath string) string {
	if rawPath == "" {
		return "/"
	}
	hadTrailingSlash := strings.HasSuffix(rawPath, "/")
	if !strings.HasPrefix(rawPath, "/") {
		rawPath = "/" + rawPath
	}
	rawSegments := strings.Split(rawPath, "/")
	stack := make([]string, 0, len(rawSegments))
	for _, seg := range rawSegments {
		if seg == "" {
			continue
		}
		lower := strings.ToLower(seg)
		if lower == "." || lower == "%2e" {
			continue
		}
		if lower == ".." || lower == "%2e%2e" || lower == ".%2e" || lower == "%2e." {
			if len(stack) > 0 {
				stack = stack[:len(stack)-1]
			}
			continue
		}
		stack = append(stack, seg)
	}
	if len(stack) == 0 {
		return "/"
	}
	cleaned := "/" + strings.Join(stack, "/")
	if hadTrailingSlash {
		cleaned += "/"
	}
	return cleaned
}

func hasForbiddenURLRune(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) || unicode.IsSpace(r) || r == '\\' || r > 0xFFFF {
			return true
		}
	}
	return false
}

// isValidPublicHostname verifies a DNS-style public hostname with at least two labels,
// rejecting IP literals, localhost, RFC 8375 home.arpa, reserved internal suffixes,
// invalid characters, and RFC 1035/1123 length violations.
func isValidPublicHostname(host string) bool {
	if host == "" || len(host) > maxAttributionHostLen {
		return false
	}
	if strings.HasPrefix(host, ".") || strings.HasSuffix(host, ".") || strings.Contains(host, "..") {
		return false
	}
	if _, err := netip.ParseAddr(host); err == nil {
		return false
	}
	if host == "localhost" ||
		host == "home.arpa" ||
		strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") ||
		strings.HasSuffix(host, ".internal") ||
		strings.HasSuffix(host, ".lan") ||
		strings.HasSuffix(host, ".home.arpa") ||
		strings.HasSuffix(host, ".localdomain") {
		return false
	}
	labelCount := 0
	var lastLabel string
	for label := range strings.SplitSeq(host, ".") {
		labelCount++
		lastLabel = label
		if len(label) == 0 || len(label) > maxAttributionLabelLen {
			return false
		}
		if label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for i := range len(label) {
			c := label[i]
			if !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-') {
				return false
			}
		}
	}
	if labelCount < 2 {
		return false
	}
	if strings.HasPrefix(lastLabel, "xn--") {
		return len(lastLabel) >= 5
	}
	if len(lastLabel) < 2 {
		return false
	}
	for i := range len(lastLabel) {
		if lastLabel[i] < 'a' || lastLabel[i] > 'z' {
			return false
		}
	}
	return true
}

func hasValidPercentEncoding(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] != '%' {
			continue
		}
		if i+2 >= len(s) || !isHexDigit(s[i+1]) || !isHexDigit(s[i+2]) {
			return false
		}
		i += 2
	}
	return true
}

func isHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

// sanitizeAttributionLandingPath keeps only a clean relative path without query/fragment/host.
func sanitizeAttributionLandingPath(raw string, maxRunes int) string {
	cleaned := stripUnsafeRunes(strings.TrimSpace(raw))
	if cleaned == "" || hasForbiddenURLRune(cleaned) {
		return ""
	}
	if strings.HasPrefix(cleaned, "//") {
		return ""
	}
	rawPath := cleaned
	lowerCleaned := strings.ToLower(cleaned)
	if strings.HasPrefix(lowerCleaned, "http://") || strings.HasPrefix(lowerCleaned, "https://") {
		parsed, err := url.Parse(cleaned)
		if err != nil {
			return ""
		}
		rawPath = parsed.EscapedPath()
		if rawPath == "" {
			rawPath = "/"
		}
	} else {
		if idx := strings.IndexAny(rawPath, "?#"); idx >= 0 {
			rawPath = rawPath[:idx]
		}
		if strings.Contains(rawPath, "://") {
			return ""
		}
		if strings.Contains(rawPath, ":") && !strings.HasPrefix(rawPath, "/") {
			return ""
		}
		if !hasValidPercentEncoding(rawPath) {
			return ""
		}
	}
	rawPath = strings.TrimSpace(rawPath)
	if rawPath == "" {
		return ""
	}
	normalized := normalizeURLPath(rawPath)
	return truncatePreservingPercentEncoding(normalized, maxRunes)
}

// stripUnsafeRunes removes control runes and supplementary-plane runes (> U+FFFF) so
// attribution fields remain compatible with MySQL 5.7 3-byte utf8 deployments.
func stripUnsafeRunes(s string) string {
	if s == "" {
		return ""
	}
	return strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r > 0xFFFF {
			return -1
		}
		return r
	}, s)
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || s == "" {
		return ""
	}
	count := 0
	for i := range s {
		if count == maxRunes {
			return s[:i]
		}
		count++
	}
	return s
}

// truncatePreservingPercentEncoding bounds s to maxRunes without splitting a trailing
// %XX percent-escape sequence so repeated Normalize() calls remain idempotent.
func truncatePreservingPercentEncoding(s string, maxRunes int) string {
	truncated := truncateRunes(s, maxRunes)
	if len(truncated) >= 1 && truncated[len(truncated)-1] == '%' {
		return truncated[:len(truncated)-1]
	}
	if len(truncated) >= 2 && truncated[len(truncated)-2] == '%' {
		return truncated[:len(truncated)-2]
	}
	return truncated
}
