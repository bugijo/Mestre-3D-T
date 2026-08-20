import { useState } from 'react'
import { Dices, RefreshCw } from 'lucide-react'
import { createId } from '@/lib/id'
import { cn } from '@/lib/cn'
import type { DiceResult, Ruleset, RulesetId } from '@/rulesets/types'

export type RollResult = {
  id: string
  diceCount: number
  results: number[]
  total: number
  timestamp: number
  label?: string
  expression?: string
  kept?: number[]
  outcome?: DiceResult['outcome']
  rulesetId?: RulesetId
}

type DiceRollerProps = {
  className?: string
  onRoll?: (roll: RollResult) => void
  ruleset?: Ruleset | null
}

export function DiceRoller({ className, onRoll, ruleset = null }: DiceRollerProps) {
  const [history, setHistory] = useState<RollResult[]>([])
  const [isRolling, setIsRolling] = useState(false)
  const maximumAttributeDice = ruleset
    ? Math.max(1, ...ruleset.character.attributes.map((attribute) => attribute.max))
    : 3
  const rollOptions = Array.from({ length: maximumAttributeDice }, (_, index) => index + 1)

  const roll = (diceCount: number, label?: string) => {
    setIsRolling(true)
    
    // Simulate slight delay for effect
    setTimeout(() => {
      const rulesetResult = ruleset?.dice.roll({ attributeValue: diceCount })
      const results = rulesetResult?.rolls ?? Array.from({ length: diceCount }, () => Math.floor(Math.random() * 6) + 1)
      const total = rulesetResult?.total ?? results.reduce((a, b) => a + b, 0)
      
      const newRoll: RollResult = {
        id: createId(),
        diceCount,
        results,
        total,
        timestamp: Date.now(),
        label,
        expression: rulesetResult?.expression,
        kept: rulesetResult?.kept,
        outcome: rulesetResult?.outcome,
        rulesetId: ruleset?.id,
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
        <div>
          <h3 className="font-rajdhani font-bold text-white flex items-center gap-2">
            <Dices className="text-secondary" size={20} />
            Rolador {ruleset?.shortName ?? '3D&T'}
          </h3>
          {ruleset ? <p className="mt-0.5 text-[10px] text-text-muted">{ruleset.dice.defaultExpression} · mantém o maior resultado</p> : null}
        </div>
        {history.length > 0 && (
          <button type="button" onClick={clearHistory} aria-label="Limpar histórico de rolagens" className="text-xs text-text-muted hover:text-white transition-colors">
            <RefreshCw size={14} />
          </button>
        )}
      </div>

      {/* Controls */}
      <div className={cn('grid gap-2', ruleset ? 'grid-cols-3 sm:grid-cols-5' : 'grid-cols-3')}>
        {rollOptions.map((count) => (
          <RollButton
            key={count}
            expression={ruleset ? ruleset.dice.defaultExpression.replace(/^\d+/, String(count)) : `${count}d6`}
            keepHighest={Boolean(ruleset)}
            onClick={() => roll(count, ruleset ? undefined : ['Teste Simples', 'Normal', 'Difícil'][count - 1])}
            disabled={isRolling}
          />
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
                <span className="text-[10px] text-text-muted uppercase font-bold">{roll.label || roll.expression || `${roll.diceCount}d6`}</span>
                <span className="text-[10px] text-white/50">
                  {new Date(roll.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex gap-1">
                  {roll.results.map((r, i) => (
                    <div key={i} className={cn(
                      "w-6 h-6 rounded flex items-center justify-center text-xs font-bold border",
                      r === 1 ? "bg-red-500/20 border-red-500 text-red-500" :
                      (roll.rulesetId ? roll.kept?.includes(r) : r === 6) ? "bg-accent/20 border-accent text-accent" :
                      "bg-black/40 border-white/10 text-white"
                    )}>
                      {r}
                    </div>
                  ))}
                </div>
                <div className="text-xl font-bold font-rajdhani text-primary">
                  {roll.total}
                </div>
              </div>
              {(roll.outcome === 'critical' || (!roll.rulesetId && roll.diceCount > 1 && roll.results.every(r => r === 6))) && (
                <div className="text-[10px] text-accent font-bold mt-1 text-center animate-pulse">CRÍTICO!</div>
              )}
              {(roll.outcome === 'fumble' || (!roll.rulesetId && roll.diceCount > 1 && roll.results.every(r => r === 1))) && (
                <div className="text-[10px] text-red-500 font-bold mt-1 text-center">FALHA CRÍTICA!</div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

function RollButton({ expression, keepHighest, onClick, disabled }: { expression: string, keepHighest: boolean, onClick: () => void, disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={keepHighest ? `Rolar ${expression} e manter o maior` : `Rolar ${expression}`}
      className="group relative overflow-hidden bg-white/5 hover:bg-secondary/20 border border-white/10 hover:border-secondary rounded-lg p-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
    >
      <div className="flex flex-col items-center gap-1">
        <span className="text-lg font-bold font-rajdhani text-white group-hover:text-secondary transition-colors">
          {expression}
        </span>
      </div>
    </button>
  )
}
