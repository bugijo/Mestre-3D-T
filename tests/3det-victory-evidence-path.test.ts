import { describe, expect, it } from 'vitest'
import { threeDetEvidenceFilename } from '../src/playtest/threeDetEvidencePath'

describe('3DeT Victory playtest evidence naming', () => {
  it('uses the v2 acceptance filename for round 2', () => {
    expect(threeDetEvidenceFilename(2)).toBe('3det-victory-campaign-round-2-ui-v2.json')
  })

  it('keeps the established round 1 filename', () => {
    expect(threeDetEvidenceFilename(1)).toBe('3det-victory-campaign-round-1-ui.json')
  })
})
