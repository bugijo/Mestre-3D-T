export function threeDetEvidenceFilename(round: number): string {
  return round === 2
    ? '3det-victory-campaign-round-2-ui-v2.json'
    : `3det-victory-campaign-round-${round}-ui.json`
}
