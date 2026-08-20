/**
 * Error boundary helpers shared by the HTTP server and its adversarial tests.
 * In particular, a stream can fail after response headers have already been
 * committed; attempting writeHead again would throw ERR_HTTP_HEADERS_SENT.
 */

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export function respondToHttpFailure(response, error, { mode = 'SERVER', log = console.error } = {}) {
  const status = error instanceof HttpError ? error.status : 500
  const message = error instanceof HttpError ? error.message : 'Erro interno.'
  const clientDisconnected = error?.code === 'ERR_STREAM_PREMATURE_CLOSE' || error?.code === 'ECONNRESET'

  if (response.writableEnded || response.destroyed || clientDisconnected) {
    if (!response.writableEnded && !response.destroyed) response.destroy()
    return 'closed'
  }

  if (status >= 500) {
    try {
      log(`[${mode}] Falha HTTP:`, error?.message || 'Erro interno.')
    } catch {}
  }

  // A createReadStream/pipeline failure may arrive after content headers were
  // sent. The only safe response at that point is to terminate the stream.
  if (response.headersSent) {
    response.destroy()
    return 'destroyed'
  }

  try {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
    response.end(message)
    return 'responded'
  } catch {
    // Keep the boundary itself fail-safe even for an unusual response race.
    response.destroy()
    return 'destroyed'
  }
}
