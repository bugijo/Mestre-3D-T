import { describe, expect, it } from 'vitest'
import { dnd5eEvidenceFilename } from '../src/playtest/dnd5eEvidencePath'

describe('D&D 5e playtest evidence naming', () => {
  it('uses the v2 acceptance filename for round 2', () => {
    expect(dnd5eEvidenceFilename(2)).toBe('dnd5e-campaign-round-2-ui-v2.json')
  })

  it('keeps the established round 1 filename', () => {
    expect(dnd5eEvidenceFilename(1)).toBe('dnd5e-campaign-round-1-ui.json')
  })
})
