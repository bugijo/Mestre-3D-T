import { describe, expect, it } from 'vitest'
import { ordemCompatibleEvidenceFilename } from '../src/playtest/ordemCompatibleEvidencePath'

describe('Ordem-compatible playtest evidence naming', () => {
  it('uses the v2 acceptance filename for round 2', () => {
    expect(ordemCompatibleEvidenceFilename(2)).toBe('ordem-compatible-campaign-round-2-ui-v2.json')
  })

  it('keeps the established round 1 filename', () => {
    expect(ordemCompatibleEvidenceFilename(1)).toBe('ordem-compatible-campaign-round-1-ui.json')
  })
})
