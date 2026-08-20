import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/AppStore'
import type { Scene, Character } from '@/domain/models'
import { cn } from '@/lib/cn'
import { ImageUpload } from '@/components/ui/ImageUpload'
import { Plus, Minus, RotateCcw, Upload, Download, Layers, Grid, MousePointer2, Eye, EyeOff } from 'lucide-react'
import { isDndCampaignSystem } from '@/lib/campaignSystems'
import { createId } from '@/lib/id'
import {
  loadMapState,
  normalizeMapState,
  saveMapState,
  type MapState,
  type MapToken,
  type MapViewport,
} from '@/realtime/mapState'

const MAP_SAVE_DEBOUNCE_MS = 120

function createTokenFromCharacter(c: Character, x: number, y: number): MapToken {
  return {
    id: createId(),
    characterId: c.id,
    name: c.name,
    kind: c.type,
    imageUri: c.imageUri,
    x,
    y,
    scale: 1,
    rotation: 0,
  }
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, cell: number, offsetX: number, offsetY: number, zoom: number) {
  const step = cell * zoom
  ctx.save()
  ctx.translate(offsetX, offsetY)
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'
  ctx.lineWidth = 1
  for (let x = -offsetX % step; x < w; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = -offsetY % step; y < h; y += step) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  ctx.restore()
}

function drawImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, viewport: MapViewport, w: number, h: number) {
  const iw = img.naturalWidth * viewport.zoom
  const ih = img.naturalHeight * viewport.zoom
  const x = viewport.offsetX + (w - iw) / 2
  const y = viewport.offsetY + (h - ih) / 2
  ctx.drawImage(img, x, y, iw, ih)
}

function drawToken(ctx: CanvasRenderingContext2D, token: MapToken, viewport: MapViewport, sprite: HTMLImageElement | null) {
  const size = 64 * viewport.zoom * token.scale
  const x = token.x * viewport.zoom + viewport.offsetX
  const y = token.y * viewport.zoom + viewport.offsetY
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate((token.rotation * Math.PI) / 180)
  if (sprite) {
    ctx.drawImage(sprite, -size / 2, -size / 2, size, size)
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.3)'
    ctx.strokeStyle = 'rgba(255,255,255,0.3)'
    ctx.beginPath()
    ctx.arc(0, 0, size / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

function hitTestToken(mx: number, my: number, token: MapToken, viewport: MapViewport) {
  const size = 64 * viewport.zoom * token.scale
  const x = token.x * viewport.zoom + viewport.offsetX
  const y = token.y * viewport.zoom + viewport.offsetY
  const dx = mx - x
  const dy = my - y
  return Math.sqrt(dx * dx + dy * dy) <= size / 2
}

export function InteractiveMap({ scene }: { scene: Scene }) {
  const { state, updateScene } = useAppStore()!
  const activeCampaign = state.campaigns.find(c => c.id === state.session.activeCampaignId)
  const isDnd = !!activeCampaign && isDndCampaignSystem(activeCampaign.system)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [mapImg, setMapImg] = useState<HTMLImageElement | null>(null)
  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null)
  const [map, setMap] = useState<MapState>(() => loadMapState(scene.id, isDnd))
  const latestMapRef = useRef(map)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragging, setDragging] = useState<{ id: string; ox: number; oy: number } | null>(null)
  const [revealMode, setRevealMode] = useState(false)
  const [canvasRevision, setCanvasRevision] = useState(0)
  const [spriteRevision, setSpriteRevision] = useState(0)
  const sprites = useRef<Record<string, { url: string; image: HTMLImageElement }>>({})
  const undoStack = useRef<MapState[]>([])
  const redoStack = useRef<MapState[]>([])

  const sceneChars = useMemo(() => {
    return state.characters.filter(c => scene.npcIds.includes(c.id) || scene.enemyIds.includes(c.id))
  }, [state.characters, scene.npcIds, scene.enemyIds])

  useEffect(() => {
    setMap(loadMapState(scene.id, isDnd))
    setSelectedId(null)
    undoStack.current = []
    redoStack.current = []
  }, [isDnd, scene.id])

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const onResize = () => {
      const dpr = window.devicePixelRatio || 1
      const width = Math.max(1, Math.round(c.clientWidth))
      const height = Math.max(1, Math.round(c.clientHeight))
      c.width = Math.floor(width * dpr)
      c.height = Math.floor(height * dpr)
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      setMap((current) => current.canvasSize?.width === width && current.canvasSize.height === height
        ? current
        : { ...current, canvasSize: { width, height } })
      setCanvasRevision((revision) => revision + 1)
    }
    onResize()
    const RO = (window as any).ResizeObserver
    if (RO) {
      const ro = new RO(onResize)
      ro.observe(c)
      return () => ro.disconnect()
    } else {
      const handler = () => onResize()
      window.addEventListener('resize', handler)
      return () => window.removeEventListener('resize', handler)
    }
  }, [])

  useEffect(() => {
    const load = (url: string | null, setter: (img: HTMLImageElement | null) => void) => {
      if (!url) return setter(null)
      setter(null)
      const img = new Image()
      img.onload = () => setter(img)
      img.onerror = () => setter(null)
      img.src = url
    }
    load(scene.mapImageDataUrl, setMapImg)
    load(scene.backgroundImageDataUrl, setBgImg)
  }, [scene.mapImageDataUrl, scene.backgroundImageDataUrl])

  useEffect(() => {
    for (const t of map.tokens) {
      if (t.imageUri && sprites.current[t.id]?.url !== t.imageUri) {
        const img = new Image()
        img.onload = () => {
          sprites.current[t.id] = { url: t.imageUri!, image: img }
          setSpriteRevision((revision) => revision + 1)
        }
        img.src = t.imageUri
      } else if (!t.imageUri) {
        delete sprites.current[t.id]
      }
    }
  }, [map.tokens])

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const raf = requestAnimationFrame(() => {
      const width = c.clientWidth
      const height = c.clientHeight
      ctx.clearRect(0, 0, width, height)
      if (bgImg) drawImage(ctx, bgImg, map.viewport, width, height)
      if (mapImg) drawImage(ctx, mapImg, map.viewport, width, height)
      if (map.showGrid) drawGrid(ctx, width, height, isDnd ? 64 : 48, map.viewport.offsetX, map.viewport.offsetY, map.viewport.zoom)
      for (const t of map.tokens) {
        const sprite = sprites.current[t.id]?.image || null
        drawToken(ctx, t, map.viewport, sprite)
        if (selectedId === t.id) {
          ctx.save()
          const size = 64 * map.viewport.zoom * t.scale
          const x = t.x * map.viewport.zoom + map.viewport.offsetX
          const y = t.y * map.viewport.zoom + map.viewport.offsetY
          ctx.strokeStyle = 'rgba(0,255,255,0.6)'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(x, y, size / 2 + 4, 0, Math.PI * 2)
          ctx.stroke()
          ctx.restore()
        }
      }
      if (map.fogEnabled) {
        ctx.save()
        ctx.fillStyle = 'rgba(4, 4, 4, 0.88)'
        ctx.fillRect(0, 0, width, height)
        ctx.globalCompositeOperation = 'destination-out'
        for (const area of map.revealedAreas) {
          const x = area.x * map.viewport.zoom + map.viewport.offsetX
          const y = area.y * map.viewport.zoom + map.viewport.offsetY
          const gradient = ctx.createRadialGradient(x, y, area.radius * map.viewport.zoom * 0.65, x, y, area.radius * map.viewport.zoom)
          gradient.addColorStop(0, 'rgba(0,0,0,1)')
          gradient.addColorStop(1, 'rgba(0,0,0,0)')
          ctx.fillStyle = gradient
          ctx.beginPath()
          ctx.arc(x, y, area.radius * map.viewport.zoom, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
      if (isDnd && map.showGrid) {
        ctx.save()
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'
        ctx.fillStyle = 'rgba(255,255,255,0.6)'
        const cell = (isDnd ? 64 : 48) * map.viewport.zoom
        const x0 = 20
        const y0 = height - 30
        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.lineTo(x0 + cell, y0)
        ctx.stroke()
        ctx.font = '12px sans-serif'
        ctx.fillText('5 ft', x0 + cell + 8, y0 - 4)
        ctx.restore()
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [map.viewport, map.tokens, map.showGrid, map.fogEnabled, map.revealedAreas, mapImg, bgImg, selectedId, canvasRevision, spriteRevision, isDnd])

  useEffect(() => {
    latestMapRef.current = map
    const timeout = window.setTimeout(() => saveMapState(scene.id, map), MAP_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [scene.id, map])

  useEffect(() => () => {
    saveMapState(scene.id, latestMapRef.current)
  }, [scene.id])

  const snapshot = () => JSON.parse(JSON.stringify(map)) as MapState
  const setWithHistory = (updater: (prev: MapState) => MapState) => {
    undoStack.current.push(snapshot())
    const next = updater(map)
    setMap(next)
    redoStack.current = []
  }

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const dz = e.deltaY < 0 ? 0.05 : -0.05
    const zoom = Math.min(4, Math.max(0.2, map.viewport.zoom + dz))
    setWithHistory(s => ({ ...s, viewport: { ...s.viewport, zoom } }))
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const canvas = e.currentTarget as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    if (revealMode && map.fogEnabled) {
      const x = (mx - map.viewport.offsetX) / map.viewport.zoom
      const y = (my - map.viewport.offsetY) / map.viewport.zoom
      setWithHistory((current) => ({ ...current, revealedAreas: [...current.revealedAreas, { id: createId(), x, y, radius: 110 }] }))
      return
    }
    canvas.setPointerCapture?.(e.pointerId)
    undoStack.current.push(snapshot())
    redoStack.current = []
    for (let i = map.tokens.length - 1; i >= 0; i--) {
      const t = map.tokens[i]
      if (hitTestToken(mx, my, t, map.viewport)) {
        setSelectedId(t.id)
        setDragging({ id: t.id, ox: mx, oy: my })
        return
      }
    }
    setSelectedId(null)
    setDragging({ id: '', ox: mx - map.viewport.offsetX, oy: my - map.viewport.offsetY })
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging) return
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    if (dragging.id) {
      setMap(s => ({
        ...s,
        tokens: s.tokens.map(t => (t.id === dragging.id ? { ...t, x: (mx - s.viewport.offsetX) / s.viewport.zoom, y: (my - s.viewport.offsetY) / s.viewport.zoom } : t)),
      }))
    } else {
      const dx = mx - dragging.ox
      const dy = my - dragging.oy
      setMap(s => ({ ...s, viewport: { ...s.viewport, offsetX: dx, offsetY: dy } }))
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const canvas = e.currentTarget as HTMLCanvasElement
    if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
    setDragging(null)
  }

  const addToken = (t: MapToken) => {
    setWithHistory(s => ({ ...s, tokens: [t, ...s.tokens] }))
    setSelectedId(t.id)
  }

  const removeSelected = () => {
    if (!selectedId) return
    setWithHistory(s => ({ ...s, tokens: s.tokens.filter(t => t.id !== selectedId) }))
    setSelectedId(null)
  }

  const adjustSelected = (delta: Partial<Pick<MapToken, 'scale' | 'rotation'>>) => {
    if (!selectedId) return
    setMap(s => ({
      ...s,
      tokens: s.tokens.map(t => (t.id === selectedId ? { ...t, scale: Math.max(0.2, Math.min(3, delta.scale ?? t.scale)), rotation: (delta.rotation ?? t.rotation) % 360 } : t)),
    }))
  }

  const undo = () => {
    const prev = undoStack.current.pop()
    if (!prev) return
    redoStack.current.push(snapshot())
    setMap(prev)
  }
  const redo = () => {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push(snapshot())
    setMap(next)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo()
        return
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (selectedId) {
        if (e.key === 'Delete') {
          e.preventDefault()
          removeSelected()
          return
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          const d = 10 / map.viewport.zoom
          setWithHistory(s => ({
            ...s,
            tokens: s.tokens.map(t => {
              if (t.id !== selectedId) return t
              if (e.key === 'ArrowUp') return { ...t, y: t.y - d }
              if (e.key === 'ArrowDown') return { ...t, y: t.y + d }
              if (e.key === 'ArrowLeft') return { ...t, x: t.x - d }
              return { ...t, x: t.x + d }
            }),
          }))
          return
        }
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        setWithHistory(s => ({ ...s, viewport: { ...s.viewport, zoom: Math.min(4, s.viewport.zoom + 0.1) } }))
        return
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        setWithHistory(s => ({ ...s, viewport: { ...s.viewport, zoom: Math.max(0.2, s.viewport.zoom - 0.1) } }))
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId, map.viewport.zoom])

  const exportJson = () => {
    const data = JSON.stringify(map)
    const blob = new Blob([data], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `map-${scene.id}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const importJson = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const loaded = JSON.parse(String(reader.result))
        if (!loaded.viewport || !Array.isArray(loaded.tokens)) return
        setMap(normalizeMapState(loaded, isDnd))
      } catch {}
    }
    reader.readAsText(file)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button onClick={() => setWithHistory(s => ({ ...s, showGrid: !s.showGrid }))} className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white">
            <Grid size={16} />
          </button>
          <button aria-label="Alternar fog of war" onClick={() => setWithHistory(s => ({ ...s, fogEnabled: !s.fogEnabled }))} className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white">
            {map.fogEnabled ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
          <button disabled={!map.fogEnabled} onClick={() => setRevealMode((value) => !value)} className={cn('rounded border px-3 py-2 text-xs', revealMode ? 'border-secondary/40 bg-secondary/15 text-white' : 'border-white/10 bg-white/5 text-text-muted', !map.fogEnabled && 'opacity-40')}>Revelar área</button>
          <button onClick={() => setWithHistory(s => ({ ...s, viewport: { ...s.viewport, zoom: Math.min(4, s.viewport.zoom + 0.1) } }))} className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white">
            <Plus size={16} />
          </button>
          <button onClick={() => setWithHistory(s => ({ ...s, viewport: { ...s.viewport, zoom: Math.max(0.2, s.viewport.zoom - 0.1) } }))} className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white">
            <Minus size={16} />
          </button>
          <button onClick={() => setWithHistory(s => ({ ...s, viewport: { zoom: 1, offsetX: 0, offsetY: 0 } }))} className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white">
            <RotateCcw size={16} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <label className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white cursor-pointer">
            <Upload size={16} />
            <input type="file" accept="application/json" className="hidden" onChange={e => e.target.files && importJson(e.target.files[0])} />
          </label>
          <button onClick={exportJson} className="p-2 rounded bg-white/5 border border-white/10 text-text-muted hover:text-white">
            <Download size={16} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-9 rounded-xl overflow-hidden border border-white/10 bg-black/40">
          <div className="h-[480px] w-full">
            <canvas
              ref={canvasRef}
              className="w-full h-full cursor-crosshair"
              onWheel={onWheel}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
          </div>
        </div>
        <div className="col-span-12 lg:col-span-3 space-y-4">
          <div className="bg-white/5 rounded-xl p-3 border border-white/10">
            <div className="flex items-center gap-2 text-xs font-bold text-text-muted uppercase mb-2"><Layers size={14} /> Camadas</div>
            <ImageUpload label="Plano de Fundo" currentImage={scene.backgroundImageDataUrl || undefined} onImageSelected={(d) => updateScene(scene.id, { backgroundImageDataUrl: d || null })} className="mb-3" />
            <ImageUpload label="Mapa" currentImage={scene.mapImageDataUrl || undefined} onImageSelected={(d) => updateScene(scene.id, { mapImageDataUrl: d || null })} />
          </div>

          <div className="bg-white/5 rounded-xl p-3 border border-white/10">
            <div className="flex items-center gap-2 text-xs font-bold text-text-muted uppercase mb-2"><MousePointer2 size={14} /> Token</div>
            <div className="flex items-center gap-2">
              <button onClick={removeSelected} disabled={!selectedId} className={cn("px-3 py-2 rounded bg-red-500/20 border border-red-500/30 text-red-400 text-xs", !selectedId && 'opacity-50 cursor-not-allowed')}>Excluir</button>
              <input type="range" min={0.2} max={3} step={0.05} value={map.tokens.find(t => t.id === selectedId)?.scale ?? 1} onChange={(e) => adjustSelected({ scale: parseFloat(e.target.value) })} />
              <input type="range" min={0} max={360} step={1} value={map.tokens.find(t => t.id === selectedId)?.rotation ?? 0} onChange={(e) => adjustSelected({ rotation: parseFloat(e.target.value) })} />
            </div>
          </div>

          <div className="bg-white/5 rounded-xl p-3 border border-white/10">
            <div className="text-xs font-bold text-text-muted uppercase mb-2">Adicionar elementos</div>
            <div className="space-y-2">
              {sceneChars.length === 0 ? (
                <div className="text-xs text-text-muted">Sem personagens vinculados.</div>
              ) : (
                sceneChars.map(c => (
                  <button key={c.id} onClick={() => addToken(createTokenFromCharacter(c, 64, 64))} className="w-full flex items-center gap-2 p-2 rounded bg-black/30 border border-white/10 text-left hover:bg-black/40">
                    <div className="w-8 h-8 rounded bg-white/10 overflow-hidden">
                      {c.imageUri ? <img src={c.imageUri} className="w-full h-full object-cover" /> : <div className="w-full h-full" />}
                    </div>
                    <span className="text-sm text-white truncate">{c.name}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
