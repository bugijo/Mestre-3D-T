import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ordemCompatibleRuleset } from '@/rulesets/ordemCompatible'
import { DiceRoller } from './DiceRoller'

describe('DiceRoller', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('delega a rolagem de Ordem ao ruleset e mantém o maior d20', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0.95)
      .mockReturnValueOnce(0.45)
    const onRoll = vi.fn()

    render(<DiceRoller ruleset={ordemCompatibleRuleset} onRoll={onRoll} />)

    expect(screen.getByText('Rolador Paranormal')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rolar 3d20kh1 e manter o maior' }))
    act(() => vi.advanceTimersByTime(300))

    expect(onRoll).toHaveBeenCalledTimes(1)
    expect(onRoll).toHaveBeenCalledWith(expect.objectContaining({
      diceCount: 3,
      expression: '3d20kh1',
      kept: [20],
      outcome: 'critical',
      results: [1, 20, 10],
      rulesetId: 'ordem-compatible',
      total: 20,
    }))
  })

  it('preserva soma de d6 e rótulos legados quando não recebe ruleset', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0.5)
    const onRoll = vi.fn()

    render(<DiceRoller onRoll={onRoll} />)

    expect(screen.getByText('Rolador 3D&T')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rolar 2d6' }))
    act(() => vi.advanceTimersByTime(300))

    const roll = onRoll.mock.calls[0]?.[0]
    expect(roll).toEqual(expect.objectContaining({
      diceCount: 2,
      label: 'Normal',
      results: [1, 4],
      total: 5,
    }))
    expect(roll.expression).toBeUndefined()
    expect(roll.rulesetId).toBeUndefined()
  })
})
