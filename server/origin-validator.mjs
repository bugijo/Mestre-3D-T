/**
 * origin-validator.mjs — Validate WebSocket / HTTP Origin headers
 *
 * LAN mode: allow the exact HTTP(S) origin represented by the request Host.
 * ONLINE mode: allow exact origins listed in ALLOWED_ORIGINS.
 *
 * Capacitor's local WebView origins are explicit exceptions. They are fixed
 * application origins, not arbitrary localhost ports/hosts.
 */

import { getConfig } from './app-config.mjs'

/**
 * @param {string|null|undefined} origin  — the Origin header value
 * @param {string}                 host    — the Host header value (used in LAN mode)
 * @param {string}                 [mode]  — 'lan' | 'online'; defaults to config.mode
 * @returns {boolean} true if the origin is allowed
 */
export function validateOrigin(origin, host, mode) {
  if (!origin) return true // no origin header = same-origin request

  const config = getConfig()
  const effectiveMode = mode || config.mode

  if (effectiveMode === 'online') {
    return validateOnlineOrigin(origin, config)
  }

  return validateLanOrigin(origin, host, config)
}

function validateOnlineOrigin(origin, config) {
  try {
    const originUrl = new URL(origin)
    if (isTrustedCapacitorOrigin(originUrl)) return true
    if (!isHttpOrigin(originUrl)) return false
    // PUBLIC_APP_URL is the canonical same-origin frontend and is therefore an
    // implicit exact allowlist entry. ALLOWED_ORIGINS only adds exact peers.
    return [config.publicUrl, ...config.allowedOrigins].some((allowed) => {
      // A wildcard is unsafe for credential-bearing WebSockets and is never
      // interpreted here. Development callers should list concrete origins.
      if (allowed === '*') return false
      try {
        const allowedUrl = new URL(allowed)
        return isHttpOrigin(allowedUrl) && allowedUrl.origin === originUrl.origin
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

function validateLanOrigin(origin, host, config) {
  try {
    const originUrl = new URL(origin)
    if (isTrustedCapacitorOrigin(originUrl)) return true
    if (!isHttpOrigin(originUrl)) return false

    const requestHost = parseHost(host)
    if (!requestHost) return false

    // Browsers accessing http://192.168.x.y:PORT must be compared with the
    // actual Host header, not LAN_HOST (which is normally 0.0.0.0).
    if (originUrl.host.toLowerCase() === requestHost.toLowerCase()) return true

    // Optional explicit development origins remain exact and never use a
    // hostname suffix match.
    return config.allowedOrigins.some((allowed) => {
      if (allowed === '*') return false
      try {
        const allowedUrl = new URL(allowed)
        return isHttpOrigin(allowedUrl) && allowedUrl.origin === originUrl.origin
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

function isHttpOrigin(url) {
  return (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username === '' && url.password === '' && url.pathname === '/' &&
    url.search === '' && url.hash === ''
}

function isTrustedCapacitorOrigin(url) {
  return (
    (url.protocol === 'https:' && url.hostname === 'localhost' && url.port === '' &&
      url.username === '' && url.password === '' && url.pathname === '/' && url.search === '' && url.hash === '') ||
    (url.protocol === 'capacitor:' && url.hostname === 'localhost' && url.port === '' &&
      url.username === '' && url.password === '' && url.pathname === '' && url.search === '' && url.hash === '')
  )
}

/**
 * Parse a Host header without accepting credentials, paths, whitespace or
 * malformed IPv6. Returns the normalized host:port portion.
 */
export function parseHost(host) {
  if (typeof host !== 'string' || host.length === 0 || host.length > 255) return null
  if (/\s|[\\/@?#]/.test(host)) return null
  if (host.startsWith('[')) {
    if (!/^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/.test(host)) return null
  } else {
    const match = /^([A-Za-z0-9.-]+)(?::\d{1,5})?$/.exec(host)
    if (!match) return null
    const hostname = match[1].endsWith('.') ? match[1].slice(0, -1) : match[1]
    if (!hostname || hostname.length > 253 || hostname.split('.').some((label) =>
      !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return null
  }
  try {
    const parsed = new URL(`http://${host}`)
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return null
    return parsed.host || null
  } catch {
    return null
  }
}
