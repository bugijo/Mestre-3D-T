import { ordemCompatibleRuleset } from './ordemCompatible'
import { dnd5eRuleset } from './dnd5e'
import { threeDetVictoryRuleset } from './threeDetVictory'
import type { Ruleset, RulesetId } from './types'

const registry = new Map<RulesetId, Ruleset>([
  [ordemCompatibleRuleset.id, ordemCompatibleRuleset],
  [dnd5eRuleset.id, dnd5eRuleset],
  [threeDetVictoryRuleset.id, threeDetVictoryRuleset],
])

export function registerRuleset(ruleset: Ruleset) {
  registry.set(ruleset.id, ruleset)
}

export function getRuleset(id: string | null | undefined): Ruleset {
  if (id && registry.has(id as RulesetId)) return registry.get(id as RulesetId)!
  return ordemCompatibleRuleset
}

export function listRulesets() {
  return Array.from(registry.values())
}

export { ordemCompatibleRuleset }
export { dnd5eRuleset, threeDetVictoryRuleset }
export type { Ruleset, RulesetId } from './types'
