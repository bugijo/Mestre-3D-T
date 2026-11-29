import { describe, expect, it } from 'vitest'
import { getCampaignSceneTemplate } from './campaignSceneTemplate'

describe('campaign scene template follows the selected ruleset', () => {
  it.each([
    ['D&D 5e', 'Nova Cena 5e'],
    ['3DeT Victory', 'Nova Cena 3D&T'],
    ['Protocolo Paranormal', 'Nova Cena Paranormal'],
  ])('uses the ruleset-specific scene title for %s', (system, expectedTitle) => {
    expect(getCampaignSceneTemplate(system).name).toBe(expectedTitle)
  })
})
