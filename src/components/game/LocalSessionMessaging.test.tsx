import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionChat } from './SessionChat'
import { TableEventFeed } from './TableEventFeed'

vi.mock('@/hooks/useSharedSessionFeed', () => ({
  useSharedSessionFeed: () => ({ entries: [], publish: vi.fn() }),
}))

class FakeBroadcastChannel {
  addEventListener = vi.fn()
  close = vi.fn()
  postMessage = vi.fn()
  removeEventListener = vi.fn()
}

describe('mensagens locais da sessão', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('identifica o chat como local ao navegador, sem prometer envio aos celulares', () => {
    render(<SessionChat sessionKey="session-1" />)

    expect(screen.getByLabelText('Chat local do navegador')).toBeInTheDocument()
    expect(screen.getByText(/somente entre abas deste navegador; não é enviado aos celulares/i)).toBeInTheDocument()
  })

  it('identifica o quadro de eventos como local ao navegador', () => {
    render(<TableEventFeed sessionKey="session-1" defaultAuthor="Mestre" role="master" />)

    expect(screen.getByRole('heading', { name: 'Quadro local do navegador' })).toBeInTheDocument()
    expect(screen.getByText(/não é enviado aos celulares da mesa/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Publicar anúncio local...')).toBeInTheDocument()
  })
})
