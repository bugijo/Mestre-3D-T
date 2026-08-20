import type { CharacterType } from '@/domain/models'

export const MAP_STATE_CHANGED_EVENT = 'dk-live:map-state-changed'

export type MapViewport = { zoom: number; offsetX: number; offsetY: number }
export type MapCanvasSize = { width: number; height: number }
export type MapToken = {
  id: string
  characterId: string
  name: string
  kind: CharacterType
  imageUri: string | null
  x: number
  y: number
  scale: number
  rotation: number
}
export type RevealedArea = { id: string; x: number; y: number; radius: number }

export type MapState = {
  viewport: MapViewport
  canvasSize?: MapCanvasSize
  tokens: MapToken[]
  showGrid: boolean
  fogEnabled: boolean
  revealedAreas: RevealedArea[]
}

const CHARACTER_TYPES = new Set<CharacterType>(['PLAYER', 'NPC', 'ENEMY', 'BOSS', 'COMPANION'])

export function mapStateStorageKey(sceneId: string) {
  return `map-state:${sceneId}`
}

export function emptyMapState(showGrid = false): MapState {
  return {
    viewport: { zoom: 1, offsetX: 0, offsetY: 0 },
    tokens: [],
    showGrid,
    fogEnabled: false,
    revealedAreas: [],
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function finite(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback
}

function shortText(value: unknown, fallback: string, maxLength: number) {
  return typeof value === 'string' && value.length <= maxLength ? value : fallback
}

export function normalizeMapState(value: unknown, showGrid = false): MapState {
  const source = record(value)
  if (!source) return emptyMapState(showGrid)

  const rawViewport = record(source.viewport)
  const viewport: MapViewport = {
    zoom: finite(rawViewport?.zoom, 1, 0.2, 4),
    offsetX: finite(rawViewport?.offsetX, 0, -100_000, 100_000),
    offsetY: finite(rawViewport?.offsetY, 0, -100_000, 100_000),
  }

  const rawCanvasSize = record(source.canvasSize)
  const canvasSize = rawCanvasSize
    ? {
        width: finite(rawCanvasSize.width, 0, 1, 10_000),
        height: finite(rawCanvasSize.height, 0, 1, 10_000),
      }
    : undefined

  const tokens: MapToken[] = Array.isArray(source.tokens)
    ? source.tokens.slice(0, 128).flatMap((entry) => {
        const token = record(entry)
        const id = shortText(token?.id, '', 100)
        if (!token || !id) return []
        const rawKind = shortText(token.kind, 'NPC', 30) as CharacterType
        const imageUri = token.imageUri == null ? null : shortText(token.imageUri, '', 300_000) || null
        return [{
          id,
          characterId: shortText(token.characterId, '', 100),
          name: shortText(token.name, 'Token', 120),
          kind: CHARACTER_TYPES.has(rawKind) ? rawKind : 'NPC',
          imageUri,
          x: finite(token.x, 0, -100_000, 100_000),
          y: finite(token.y, 0, -100_000, 100_000),
          scale: finite(token.scale, 1, 0.2, 3),
          rotation: finite(token.rotation, 0, -360_000, 360_000),
        }]
      })
    : []

  const revealedAreas: RevealedArea[] = Array.isArray(source.revealedAreas)
    ? source.revealedAreas.slice(0, 128).flatMap((entry) => {
        const area = record(entry)
        const id = shortText(area?.id, '', 100)
        if (!area || !id) return []
        return [{
          id,
          x: finite(area.x, 0, -100_000, 100_000),
          y: finite(area.y, 0, -100_000, 100_000),
          radius: finite(area.radius, 0, 0, 100_000),
        }]
      })
    : []

  return {
    viewport,
    ...(canvasSize?.width && canvasSize.height ? { canvasSize } : {}),
    tokens,
    showGrid: typeof source.showGrid === 'boolean' ? source.showGrid : showGrid,
    fogEnabled: source.fogEnabled === true,
    revealedAreas,
  }
}

export function loadMapState(sceneId: string, showGrid = false): MapState {
  if (typeof window === 'undefined') return emptyMapState(showGrid)
  try {
    const raw = window.localStorage.getItem(mapStateStorageKey(sceneId))
    return raw ? normalizeMapState(JSON.parse(raw), showGrid) : emptyMapState(showGrid)
  } catch {
    return emptyMapState(showGrid)
  }
}

export function readPersistedMapState(sceneId: string | null): MapState | undefined {
  if (!sceneId || typeof window === 'undefined') return undefined
  try {
    const raw = window.localStorage.getItem(mapStateStorageKey(sceneId))
    return raw ? normalizeMapState(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

export function saveMapState(sceneId: string, state: MapState) {
  if (typeof window === 'undefined') return false
  try {
    const serialized = JSON.stringify(normalizeMapState(state))
    const key = mapStateStorageKey(sceneId)
    if (window.localStorage.getItem(key) === serialized) return true
    window.localStorage.setItem(key, serialized)
    window.dispatchEvent(new CustomEvent(MAP_STATE_CHANGED_EVENT, { detail: { sceneId } }))
    return true
  } catch {
    return false
  }
}
