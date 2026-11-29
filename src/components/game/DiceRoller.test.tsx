import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiceRoller, getRollPresets } from './DiceRoller'

describe('DiceRoller', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('uses the active D&D ruleset label and d20 for master rolls', () => {
    vi.useFakeTimers()
    render(<DiceRoller rulesetId="dnd5e" />)

    expect(screen.getByRole('heading', { name: 'Rolador D&D 5e' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1d20' }))
    act(() => vi.advanceTimersByTime(300))

    expect(screen.getByText(/1d20 · Teste/)).toBeInTheDocument()
    const rolledValue = Number(screen.getByTestId('roll-total').textContent)
    expect(rolledValue).toBeGreaterThanOrEqual(1)
    expect(rolledValue).toBeLessThanOrEqual(20)
  })

  it('offers advantage and disadvantage for D&D instead of summed d20s', () => {
    expect(getRollPresets('dnd5e').map((preset) => preset.buttonLabel)).toEqual(['1d20', 'Vantagem', 'Desvantagem'])
  })

  it('rolls d6 pools for 3DeT Victory and flags a 6 as critical', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    render(<DiceRoller rulesetId="3det-victory" />)

    fireEvent.click(screen.getByRole('button', { name: '2D' }))
    act(() => vi.advanceTimersByTime(300))

    expect(screen.getByTestId('roll-total').textContent).toBe('12')
    expect(screen.getByText(/ACERTO CRÍTICO ×2/)).toBeInTheDocument()
  })
})
