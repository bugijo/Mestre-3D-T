import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAP_STATE_CHANGED_EVENT,
  loadMapState,
  mapStateStorageKey,
  normalizeMapState,
  saveMapState,
} from './mapState'

describe('estado compartilhado do mapa', () => {
  beforeEach(() => localStorage.clear())

  it('normaliza limites e descarta entradas inválidas antes da projeção', () => {
    const normalized = normalizeMapState({
      viewport: { zoom: 999, offsetX: Number.NaN, offsetY: -999_999 },
      canvasSize: { width: 900, height: 480 },
      showGrid: true,
      fogEnabled: true,
      tokens: [
        { id: 'token-1', characterId: 'char-1', name: 'Agente', kind: 'PLAYER', x: 30, y: 40, scale: 99, rotation: 0 },
        { id: '', x: 1, y: 2 },
      ],
      revealedAreas: [{ id: 'area-1', x: 25, y: 35, radius: -1 }],
      privateNotes: 'não pertence ao protocolo',
    })

    expect(normalized.viewport).toEqual({ zoom: 4, offsetX: 0, offsetY: -100_000 })
    expect(normalized.canvasSize).toEqual({ width: 900, height: 480 })
    expect(normalized.tokens).toHaveLength(1)
    expect(normalized.tokens[0]).toMatchObject({ id: 'token-1', kind: 'PLAYER', scale: 3 })
    expect(normalized.revealedAreas).toEqual([{ id: 'area-1', x: 25, y: 35, radius: 0 }])
    expect(normalized).not.toHaveProperty('privateNotes')
  })

  it('persiste e sinaliza mudanças para o painel realtime sem repetir estado idêntico', () => {
    const listener = vi.fn()
    window.addEventListener(MAP_STATE_CHANGED_EVENT, listener)
    const state = normalizeMapState({
      viewport: { zoom: 1, offsetX: 0, offsetY: 0 },
      canvasSize: { width: 800, height: 480 },
      tokens: [],
      showGrid: false,
      fogEnabled: false,
      revealedAreas: [],
    })

    expect(saveMapState('scene-1', state)).toBe(true)
    expect(saveMapState('scene-1', state)).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(loadMapState('scene-1')).toEqual(state)
    expect(localStorage.getItem(mapStateStorageKey('scene-1'))).not.toBeNull()
    window.removeEventListener(MAP_STATE_CHANGED_EVENT, listener)
  })

  it('recupera um estado seguro quando o armazenamento está corrompido', () => {
    localStorage.setItem(mapStateStorageKey('scene-2'), '{json')
    expect(loadMapState('scene-2', true)).toEqual({
      viewport: { zoom: 1, offsetX: 0, offsetY: 0 },
      tokens: [],
      showGrid: true,
      fogEnabled: false,
      revealedAreas: [],
    })
  })
})
