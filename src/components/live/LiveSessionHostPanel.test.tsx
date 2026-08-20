import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultSnapshot } from '@/store/defaultData'
import { normalizeMapState, saveMapState } from '@/realtime/mapState'
import { LiveSessionHostPanel } from './LiveSessionHostPanel'

const fixtures = vi.hoisted(() => ({ store: null as any, live: null as any }))

vi.mock('@/store/AppStore', () => ({ useAppStore: () => fixtures.store }))
vi.mock('@/realtime/LiveSessionContext', () => ({ useOptionalLiveSession: () => fixtures.live }))

function liveFixture(syncProjection: ReturnType<typeof vi.fn>) {
  return {
    isMaster: true,
    isAuthenticated: false,
    authUser: null,
    code: 'MAP12345',
    connectionStatus: 'connected',
    participants: [],
    events: [],
    error: null,
    syncProjection,
    hostSession: vi.fn(),
    approveParticipant: vi.fn(),
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  const state = createDefaultSnapshot()
  fixtures.store = {
    state,
    startSession: vi.fn(),
    addDiceLog: vi.fn(),
    submitSessionFeedback: vi.fn(),
    setRecordingConsent: vi.fn(),
    logCriticalAction: vi.fn(),
  }
  fixtures.live = liveFixture(vi.fn())
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ addresses: [], port: 4173 }) }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('LiveSessionHostPanel map sync', () => {
  it('envia somente o estado mais recente de tokens/fog após a mudança local', async () => {
    render(<LiveSessionHostPanel />)
    await act(async () => Promise.resolve())
    act(() => vi.advanceTimersByTime(600))
    fixtures.live.syncProjection.mockClear()

    const sceneId = fixtures.store.state.session.activeSceneId
    const base = normalizeMapState({
      viewport: { zoom: 1, offsetX: 0, offsetY: 0 },
      canvasSize: { width: 900, height: 480 },
      showGrid: false,
      fogEnabled: true,
      tokens: [{ id: 'old', characterId: '', name: 'Antigo', kind: 'NPC', imageUri: null, x: 10, y: 20, scale: 1, rotation: 0 }],
      revealedAreas: [],
    })

    act(() => { saveMapState(sceneId, base) })
    await act(async () => Promise.resolve())
    act(() => vi.advanceTimersByTime(250))
    act(() => { saveMapState(sceneId, { ...base, tokens: [{ ...base.tokens[0], id: 'latest', name: 'Atual' }] }) })
    await act(async () => Promise.resolve())
    act(() => vi.advanceTimersByTime(600))

    expect(fixtures.live.syncProjection).toHaveBeenCalledTimes(1)
    expect(fixtures.live.syncProjection.mock.calls[0][0].mapState).toMatchObject({
      canvasSize: { width: 900, height: 480 },
      fogEnabled: true,
      tokens: [{ id: 'latest', name: 'Atual' }],
    })
  })
})
