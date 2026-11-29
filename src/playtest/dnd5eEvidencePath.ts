export function dnd5eEvidenceFilename(round: number): string {
  return round === 2
    ? 'dnd5e-campaign-round-2-ui-v2.json'
    : `dnd5e-campaign-round-${round}-ui.json`
}
