import { useState } from 'react'
import { Dices, RefreshCw } from 'lucide-react'
import { createId } from '@/lib/id'
import { cn } from '@/lib/cn'
import { getRuleset } from '@/rulesets/registry'
import type { DiceRequest, DiceResult, RulesetId } from '@/rulesets/types'

export type RollResult = {
  id: string
  diceCount: number
  results: number[]
  total: number
  timestamp: number
  expression: string
  dieSides: number
  label?: string
  outcome?: DiceResult['outcome']
  criticals?: number
}

type RollPreset = { key: string; buttonLabel: string; label: string; request: DiceRequest }

/** Botões do rolador livre do mestre, conforme a mecânica de cada sistema (sem atributo da ficha). */
export function getRollPresets(rulesetId: RulesetId | string | undefined): RollPreset[] {
  const ruleset = getRuleset(rulesetId)
  if (ruleset.id === 'dnd5e') {
    return [
      { key: 'normal', buttonLabel: '1d20', label: 'Teste', request: {} },
      { key: 'adv', buttonLabel: 'Vantagem', label: 'Vantagem', request: { gains: 1 } },
      { key: 'dis', buttonLabel: 'Desvantagem', label: 'Desvantagem', request: { losses: 1 } },
    ]
  }
  if (ruleset.id === '3det-victory') {
    return [
      { key: '1d', buttonLabel: '1D', label: 'Base', request: {} },
      { key: '2d', buttonLabel: '2D', label: 'Perícia ou Ganho', request: { skilled: true } },
      { key: '3d', buttonLabel: '3D', label: 'Perícia + Ganho', request: { skilled: true, gains: 1 } },
    ]
  }
  return [1, 2, 3].map((count) => ({ key: `${count}d`, buttonLabel: `${count}d20`, label: `Atributo ${count}`, request: { attributeValue: count } }))
}

export function DiceRoller({ className, onRoll, rulesetId }: {
  className?: string
  onRoll?: (roll: RollResult) => void
  rulesetId?: RulesetId | string
}) {
  const [history, setHistory] = useState<RollResult[]>([])
  const [isRolling, setIsRolling] = useState(false)
  const ruleset = getRuleset(rulesetId)
  const dieSides = ruleset.dice.dieSides
  const presets = getRollPresets(ruleset.id)

  const roll = (preset: RollPreset) => {
    setIsRolling(true)

    // Simulate slight delay for effect
    setTimeout(() => {
      const result = ruleset.dice.roll(preset.request)
      const newRoll: RollResult = {
        id: createId(),
        diceCount: result.rolls.length,
        results: result.rolls,
        total: result.total,
        timestamp: Date.now(),
        expression: result.expression,
        dieSides,
        label: preset.label,
        outcome: result.outcome,
        criticals: result.criticals,
      }

      setHistory(prev => [newRoll, ...prev].slice(0, 10)) // Keep last 10
      if (onRoll) onRoll(newRoll)
      setIsRolling(false)
    }, 300)
  }

  const clearHistory = () => setHistory([])

  return (
    <div className={cn("bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col gap-4", className)}>
      <div className="flex items-center justify-between border-b border-white/5 pb-2">
        <h3 className="font-rajdhani font-bold text-white flex items-center gap-2">
          <Dices className="text-secondary" size={20} />
          Rolador {ruleset.shortName}
        </h3>
        {history.length > 0 && (
          <button onClick={clearHistory} className="text-xs text-text-muted hover:text-white transition-colors">
            <RefreshCw size={14} />
          </button>
        )}
      </div>

      {/* Controls */}
      <div className="grid grid-cols-3 gap-2">
        {presets.map((preset) => (
          <RollButton key={preset.key} label={preset.buttonLabel} onClick={() => roll(preset)} disabled={isRolling} />
        ))}
      </div>

      {/* History */}
      <div className="flex-1 min-h-[150px] max-h-[300px] overflow-y-auto space-y-2 pr-1 custom-scrollbar">
        {history.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-text-muted/50 text-xs italic gap-2">
            <span>Role os dados...</span>
          </div>
        ) : (
          history.map(roll => (
            <div key={roll.id} className="bg-white/5 rounded-lg p-2 animate-in slide-in-from-top-2 duration-300">
              <div className="flex justify-between items-center mb-1">
                <span className="text-[10px] text-text-muted uppercase font-bold">
                  {roll.expression}{roll.label ? ` · ${roll.label}` : ''}
                </span>
                <span className="text-[10px] text-white/50">
                  {new Date(roll.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex gap-1">
                  {roll.results.map((r, i) => (
                    <div key={i} className={cn(
                      "w-6 h-6 rounded flex items-center justify-center text-xs font-bold border",
                      r === dieSides ? "bg-accent/20 border-accent text-accent" :
                      r === 1 ? "bg-red-500/20 border-red-500 text-red-500" :
                      "bg-black/40 border-white/10 text-white"
                    )}>
                      {r}
                    </div>
                  ))}
                </div>
                <div data-testid="roll-total" className="text-xl font-bold font-rajdhani text-primary">
                  {roll.total}
                </div>
              </div>
              {roll.outcome === 'critical' && (
                <div className="text-[10px] text-accent font-bold mt-1 text-center animate-pulse">
                  {ruleset.id === '3det-victory' ? `ACERTO CRÍTICO ×${roll.criticals ?? 1}` : 'CRÍTICO!'}
                </div>
              )}
              {roll.outcome === 'fumble' && (
                <div className="text-[10px] text-red-500 font-bold mt-1 text-center">FALHA CRÍTICA!</div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

function RollButton({ label, onClick, disabled }: {
  label: string
  onClick: () => void
  disabled: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="group relative overflow-hidden bg-white/5 hover:bg-secondary/20 border border-white/10 hover:border-secondary rounded-lg p-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
    >
      <div className="flex flex-col items-center gap-1">
        <span className="text-lg font-bold font-rajdhani text-white group-hover:text-secondary transition-colors">
          {label}
        </span>
      </div>
    </button>
  )
}
