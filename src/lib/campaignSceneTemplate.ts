import { getSupportedCharacterSystemForCampaign } from './campaignSystems'

export function getCampaignSceneTemplate(system: string) {
  const ruleset = getSupportedCharacterSystemForCampaign(system)
  if (ruleset === 'DND5E') {
    return {
      name: 'Nova Cena 5e',
      description: 'Encontro com gancho claro, espaço para exploração e resolução em grupo.',
      objective: 'Investigar o local, obter pistas e decidir a próxima ação.',
      mood: 'mysterious' as const,
      opening: 'As tochas tremulam quando uma nova presença entra no cenário.',
    }
  }
  if (ruleset === '3DT') {
    return {
      name: 'Nova Cena 3D&T',
      description: 'Cena dinâmica com conflito direto, pistas visuais e espaço para improviso.',
      objective: 'Superar o obstáculo e avançar a narrativa com estilo.',
      mood: 'epic' as const,
      opening: 'Um clarão corta o horizonte e todos percebem que a ação começou.',
    }
  }
  return {
    name: 'Nova Cena Paranormal',
    description: 'Cena de investigação com pistas, tensão crescente e resolução em grupo.',
    objective: 'Investigar o fenômeno, proteger a equipe e decidir como conter a ameaça.',
    mood: 'mysterious' as const,
    opening: 'O silêncio pesa enquanto uma presença impossível se revela no local.',
  }
}
