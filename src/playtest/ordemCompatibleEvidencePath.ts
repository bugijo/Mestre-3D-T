export function ordemCompatibleEvidenceFilename(round: number): string {
  return round === 2
    ? 'ordem-compatible-campaign-round-2-ui-v2.json'
    : `ordem-compatible-campaign-round-${round}-ui.json`
}
