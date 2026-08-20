/**
 * Client-side environment resolution.
 *
 * Works for web (same-origin or explicit env vars) and for the Capacitor
 * mobile builds, where the app is served from the device WebView and must
 * talk to the public backend over absolute URLs.
 */

export function resolveApiBaseUrl(explicitUrl: string | undefined, currentOrigin: string): string {
  const explicit = explicitUrl?.trim()
  return (explicit || currentOrigin).replace(/\/+$/, '')
}

/** Base URL of the Eumaeus API backend. Falls back to same-origin. */
export function apiBaseUrl(): string {
  return resolveApiBaseUrl(import.meta.env.VITE_API_URL as string | undefined, window.location.origin)
}

/** Build an API URL without accidentally targeting the Capacitor local origin. */
export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${apiBaseUrl()}${normalizedPath}`
}

/** True when the configured API is not served by the current web origin. */
export function usesRemoteApi(): boolean {
  return apiBaseUrl() !== resolveApiBaseUrl(undefined, window.location.origin)
}

/** WebSocket URL of the backend. Falls back to same-origin /ws. */
export function wsUrl(): string {
  const explicit =
    (import.meta.env.VITE_WS_URL as string | undefined)?.trim() ||
    (import.meta.env.VITE_LAN_WS_URL as string | undefined)?.trim()
  if (explicit) return explicit
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/ws`
}
