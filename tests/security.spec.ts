import { test, expect } from '@playwright/test'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

test.describe('Security Tests', () => {
  test('should check security headers', async ({ page }) => {
    const response = await page.goto('/')
    expect(response).not.toBeNull()
    const headers = response.headers()

    expect(headers['content-security-policy']).toContain("default-src 'self'")
    expect(headers['content-security-policy']).toContain("frame-ancestors 'self'")
    expect(headers['content-security-policy']).toContain("media-src 'self' data: blob: http: https:")
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['permissions-policy']).toContain('camera=()')
    expect(headers['permissions-policy']).toContain('microphone=()')
  })

  test('should not expose sensitive data in localStorage', async ({ page }) => {
    await page.goto('/')
    const storage = await page.evaluate(() => {
      const items: Record<string, string | null> = {}
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key) items[key] = localStorage.getItem(key)
      }
      return items
    })

    expect(Object.keys(storage)).not.toEqual(expect.arrayContaining([
      'dk-live:auth-token',
      'dk-live:master-token',
      'dk-live:master-code',
    ]))
    for (const value of Object.values(storage)) {
      expect(value ?? '').not.toMatch(/(?:service[_-]?role|refresh[_-]?token|password|-----BEGIN [A-Z ]+PRIVATE KEY-----)/i)
    }
  })

  test('should return an inert, non-cacheable PNG for arbitrary QR text', async ({ request }) => {
    const response = await request.get('/api/qr', { params: { text: '<script>alert(1)</script>' } })
    expect(response).toBeOK()
    expect(response.headers()['content-type']).toBe('image/png')
    expect(response.headers()['cache-control']).toBe('no-store')
    expect(Array.from((await response.body()).subarray(0, PNG_SIGNATURE.length))).toEqual(PNG_SIGNATURE)
  })
})

test.describe('Realtime/WebSocket Tests', () => {
  test('WebSocket connection should work', async ({ page }) => {
    await page.goto('/')
    const state = await page.evaluate(() => new Promise<string>((resolve) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`)
      const timeout = window.setTimeout(() => {
        socket.close()
        resolve('timeout')
      }, 5_000)
      socket.addEventListener('open', () => {
        window.clearTimeout(timeout)
        socket.close()
        resolve('open')
      }, { once: true })
      socket.addEventListener('error', () => {
        window.clearTimeout(timeout)
        resolve('error')
      }, { once: true })
    }))

    expect(state).toBe('open')
  })
})

test.describe('Session Security Tests', () => {
  test('a well-formed but nonexistent session code should be rejected', async ({ page }) => {
    const nonexistentCode = 'ZZZZZZZZ'
    await page.goto(`/join/${nonexistentCode}`)
    await page.getByLabel('Como o Mestre verá você').fill('Jogador QA')
    await page.getByRole('button', { name: 'Solicitar entrada' }).click()

    await expect(page.getByText('Sessão não encontrada ou encerrada.')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/join/${nonexistentCode}$`))
  })
})
