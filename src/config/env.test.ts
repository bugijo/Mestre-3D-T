import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiBaseUrl, apiUrl, resolveApiBaseUrl, usesRemoteApi } from './env'

describe('client environment URLs', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('uses the configured backend instead of a Capacitor local origin', () => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test/')
    vi.stubGlobal('location', new URL('capacitor://localhost/session'))

    expect(apiBaseUrl()).toBe('https://api.example.test')
    expect(apiUrl('/api/qr')).toBe('https://api.example.test/api/qr')
    expect(usesRemoteApi()).toBe(true)
  })

  it('keeps browser LAN requests on the current origin when no API is configured', () => {
    vi.stubEnv('VITE_API_URL', '')
    vi.stubGlobal('location', new URL('http://192.168.1.50:4173/session'))

    expect(apiUrl('api/lan-info')).toBe('http://192.168.1.50:4173/api/lan-info')
    expect(usesRemoteApi()).toBe(false)
  })

  it('normalizes trailing slashes without changing a native scheme', () => {
    expect(resolveApiBaseUrl(undefined, 'capacitor://localhost/')).toBe('capacitor://localhost')
  })
})
