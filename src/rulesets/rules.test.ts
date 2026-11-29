import { describe, expect, it } from 'vitest'
import { dndAbilityModifier, rollDnd5e, dnd5eRuleset } from './dnd5e'
import { resolveThreeDetDamage, rollThreeDetVictory, threeDetVictoryRuleset } from './threeDetVictory'
import { rollInitiative } from './initiative'
import { buildDndCharacterPayload, createDefaultThreeDetBuilder, validateThreeDetBuilder, THREE_DET_SKILLS } from '@/lib/characterRules'

/** Gera um random() que produz exatamente as faces pedidas. */
function faces(sides: number, values: number[]) {
  let index = 0
  return () => {
    const face = values[index++]
    if (face == null) throw new Error('faces esgotadas')
    return (face - 1) / sides + 0.0001
  }
}

describe('3DeT Victory — teste (Demo oficial, Parte 02)', () => {
  it('rola 1D + atributo por padrão', () => {
    const result = rollThreeDetVictory({ attributeValue: 2 }, faces(6, [4]))
    expect(result.rolls).toEqual([4])
    expect(result.total).toBe(6)
    expect(result.expression).toBe('1d6+2')
  })

  it('perícia e Ganho somam dados, limitado a 3D; Perda nunca reduz abaixo de 1D', () => {
    expect(rollThreeDetVictory({ skilled: true, gains: 3 }, faces(6, [2, 2, 2])).rolls).toHaveLength(3)
    expect(rollThreeDetVictory({ skilled: true }, faces(6, [2, 2])).rolls).toHaveLength(2)
    expect(rollThreeDetVictory({ losses: 2 }, faces(6, [2])).rolls).toHaveLength(1)
    // dois Ganhos e uma Perda = um Ganho de saldo
    expect(rollThreeDetVictory({ gains: 2, losses: 1 }, faces(6, [2, 2])).rolls).toHaveLength(2)
  })

  it('cada 6 soma o atributo outra vez (exemplo do manual: P2, 3 e 6 = 13)', () => {
    const result = rollThreeDetVictory({ attributeValue: 2, skilled: true }, faces(6, [3, 6]))
    expect(result.total).toBe(3 + 6 + 2 + 2)
    expect(result.criticals).toBe(1)
    expect(result.outcome).toBe('critical')
  })

  it('crítico com 5 ou 6 quando a vantagem permite', () => {
    const result = rollThreeDetVictory({ attributeValue: 3, critOn: 5 }, faces(6, [5]))
    expect(result.total).toBe(5 + 3 + 3)
  })

  it('falha crítica quando todos os dados dão 1', () => {
    expect(rollThreeDetVictory({ attributeValue: 4, skilled: true }, faces(6, [1, 1])).outcome).toBe('fumble')
    expect(rollThreeDetVictory({ attributeValue: 4, skilled: true }, faces(6, [1, 2])).outcome).toBeUndefined()
  })

  it('compara com a meta (6/9/12/15)', () => {
    expect(rollThreeDetVictory({ attributeValue: 3, difficulty: 9 }, faces(6, [5])).outcome).toBe('failure')
    expect(rollThreeDetVictory({ attributeValue: 3, difficulty: 9 }, faces(6, [6])).success).toBe(true)
  })

  it('dano: diferença, mínimo 1; defesa perfeita (>= dobro) anula', () => {
    expect(resolveThreeDetDamage(10, 4)).toBe(6)
    expect(resolveThreeDetDamage(5, 7)).toBe(1)
    expect(resolveThreeDetDamage(5, 10)).toBe(0)
  })

  it('declara PA, d6 e as 12 perícias', () => {
    expect(threeDetVictoryRuleset.dice.dieSides).toBe(6)
    expect(threeDetVictoryRuleset.character.resources.map((resource) => resource.shortLabel)).toEqual(['PV', 'PM', 'PA'])
    expect(Object.keys(THREE_DET_SKILLS)).toHaveLength(12)
  })

  it('bloqueia pares exclusivos (Ágil × Atrapalhado)', () => {
    const state = { ...createDefaultThreeDetBuilder(), advantageIds: ['AGIL' as const], disadvantageIds: ['ATRAPALHADO' as const] }
    expect(validateThreeDetBuilder(state).some((issue) => issue.path.startsWith('exclusive:'))).toBe(true)
  })
})

describe('D&D 5e — testes d20 (Livro do Jogador 2014, cap. 7 e 9)', () => {
  it('modificador = floor((valor - 10) / 2)', () => {
    expect([8, 10, 13, 16, 20].map(dndAbilityModifier)).toEqual([-1, 0, 1, 3, 5])
  })

  it('soma o modificador do atributo', () => {
    const result = rollDnd5e({ attributeValue: 16, bonus: 2 }, faces(20, [10]))
    expect(result.total).toBe(10 + 3 + 2)
  })

  it('vantagem fica com o maior, desvantagem com o menor, e as duas se anulam', () => {
    expect(rollDnd5e({ gains: 1 }, faces(20, [5, 17])).kept).toEqual([17])
    expect(rollDnd5e({ losses: 1 }, faces(20, [5, 17])).kept).toEqual([5])
    expect(rollDnd5e({ gains: 2, losses: 1 }, faces(20, [5])).rolls).toHaveLength(1)
  })

  it('20 natural em teste de habilidade não é sucesso automático', () => {
    const result = rollDnd5e({ attributeValue: 8, difficulty: 25, kind: 'check' }, faces(20, [20]))
    expect(result.outcome).toBe('failure')
  })

  it('1 natural em teste de habilidade não é falha automática', () => {
    const result = rollDnd5e({ attributeValue: 20, bonus: 10, difficulty: 10, kind: 'save' }, faces(20, [1]))
    expect(result.outcome).toBe('success')
  })

  it('em ataque, 20 acerta sempre e 1 erra sempre', () => {
    expect(rollDnd5e({ difficulty: 30, kind: 'attack' }, faces(20, [20])).outcome).toBe('critical')
    expect(rollDnd5e({ bonus: 30, difficulty: 10, kind: 'attack' }, faces(20, [1])).outcome).toBe('fumble')
  })

  it('salvaguarda contra a morte usa CD 10', () => {
    expect(rollDnd5e({ kind: 'death-save' }, faces(20, [10])).success).toBe(true)
    expect(rollDnd5e({ kind: 'death-save' }, faces(20, [9])).success).toBe(false)
  })

  it('declara 18 perícias e 15 condições', () => {
    expect(dnd5eRuleset.character.skills).toHaveLength(18)
    expect(dnd5eRuleset.conditions).toHaveLength(15)
  })

  it('Anão da Colina ganha +1 PV (Tenacidade Anã) e a ficha guarda salvaguardas e perícias', () => {
    const payload = buildDndCharacterPayload(
      { name: 'Thorin', role: '', type: 'PLAYER', imageUri: null, campaignId: null },
      { classId: 'FIGHTER', raceId: 'HILL_DWARF', backgroundId: 'SOLDIER', level: 1, abilityScores: { STR: 15, DEX: 10, CON: 14, INT: 8, WIS: 10, CHA: 8 } },
    )
    // d10 + CON (14+2=16 → +3) + 1
    expect(payload.dnd?.maxHp).toBe(14)
    expect(payload.dnd?.savingThrowProficiencies).toEqual(['STR', 'CON'])
    expect(payload.dnd?.skillProficiencies).toEqual(['athletics', 'intimidation'])
  })
})

describe('Iniciativa rolada por sistema', () => {
  const base = { skill: 3, strength: 2, resistance: 2, dnd: undefined, threeDet: undefined }

  it('D&D: d20 + modificador de DES (não o valor)', () => {
    const character = { ...base, dnd: { abilityScores: { STR: 8, DEX: 16, CON: 10, INT: 10, WIS: 10, CHA: 10 } } } as any
    expect(rollInitiative(character, dnd5eRuleset, faces(20, [10])).initiative).toBe(13)
  })

  it('3DeT: 1D + H, desempate pelo valor de H', () => {
    const rolled = rollInitiative(base as any, threeDetVictoryRuleset, faces(6, [4]))
    expect(rolled.initiative).toBe(7)
    expect(rolled.tiebreak).toBe(3)
  })
})
