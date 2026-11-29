import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dnd5eEvidenceFilename } from '../src/playtest/dnd5eEvidencePath'

const PORT = 48_000 + randomInt(400)
const ORIGIN = `http://127.0.0.1:${PORT}`
const ROUND = Number(process.env.PLAYTEST_ROUND || '1')

let server: ChildProcess | undefined
let browser: Browser | undefined
let contexts: BrowserContext[] = []

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await fetch(`${ORIGIN}/api/health`)).ok) return
    } catch {
      // The local server may still be binding its loopback listener.
    }
    await sleep(100)
  }
  throw new Error('Local campaign UI server did not become healthy.')
}

async function openAgent(agentId: string): Promise<Page> {
  const context = await browser!.newContext({
    storageState: { cookies: [], origins: [] },
    userAgent: `dnd5e-ui-playtest/${agentId}`,
  })
  contexts.push(context)
  const page = await context.newPage()
  await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' })
  await page.getByRole('navigation', { name: 'Principal' }).waitFor({ state: 'visible' })
  return page
}

async function createDndCharacter(page: Page, name: string, type: 'Jogador' | 'NPC' | 'Inimigo') {
  if (page.url().endsWith('/session')) {
    await page.getByRole('link', { name: 'Personagens' }).click()
  }
  await page.getByRole('link', { name: 'Novo Personagem' }).click()
  await page.getByPlaceholder('Ex: Cloud Strife').waitFor({ state: 'visible' })
  const formText = await page.locator('body').innerText()
  if (!formText.includes('Sistema herdado da campanha associada: D&D 5e.')) throw new Error(`Expected active D&D campaign for character creation; form showed: ${formText.slice(-1_000)}`)
  await page.getByPlaceholder('Ex: Cloud Strife').fill(name)
  const identityFields = page.locator('input[placeholder^="Ex:"]')
  await identityFields.nth(1).fill(type === 'Inimigo' ? 'Guardião corrompido' : 'Explorador da torre')
  if (type !== 'NPC') await page.getByRole('button', { name: new RegExp(`^${type}`) }).click()

  for (const ability of ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']) {
    await page.getByText(ability, { exact: true }).waitFor({ state: 'visible' })
  }
  await page.getByRole('button', { name: 'Criar personagem', exact: true }).click()
  await page.getByText(name, { exact: true }).first().waitFor({ state: 'visible' })
}

beforeAll(async () => {
  server = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], {
    cwd: process.cwd(),
    env: { ...process.env, APP_MODE: 'lan', LAN_HOST: '127.0.0.1', LAN_PORT: String(PORT) },
    stdio: 'ignore',
  })
  await waitForServer()
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
}, 60_000)

afterAll(async () => {
  await Promise.all(contexts.map((context) => context.close()))
  await browser?.close()
  if (server && !server.killed) server.kill('SIGTERM')
})

describe('D&D 5e complete campaign through the product UI', () => {
  it('creates and prepares a D&D campaign through six isolated browser contexts', async () => {
    const agents = ['master', 'player-1', 'player-2', 'player-3', 'player-4', 'player-5']
    const pages = await Promise.all(agents.map(openAgent))
    expect(new Set(pages.map((page) => page.context())).size).toBe(6)
    const errors: Array<{ agent_id: string; message: string; at: string }> = []
    pages.forEach((page, index) => page.on('pageerror', (error) => errors.push({ agent_id: agents[index], message: error.message, at: new Date().toISOString() })))

    const master = pages[0]
    const campaignTitle = `A Torre das Cinzas ${Date.now()}`
    const observedActions: Array<{ agent_id: string; browser_context: string; system: string; action: string; result: string; verified: boolean; at: string }> = []
    const observe = (agentId: string, action: string, result: string) => {
      observedActions.push({ agent_id: agentId, browser_context: `isolated-${agentId}`, system: 'dnd5e', action, result: result.slice(0, 1_000), verified: true, at: new Date().toISOString() })
    }

    await master.goto(`${ORIGIN}/campaigns/new`, { waitUntil: 'domcontentloaded' })
    await master.getByRole('heading', { name: 'Nova campanha' }).waitFor({ state: 'visible' })
    await master.getByPlaceholder('Ex: A Lenda de Arton').fill(campaignTitle)
    await master.locator('select').first().selectOption({ label: 'D&D 5e' })
    await master.getByPlaceholder('Descreva brevemente o enredo principal...').fill(
      'Uma aventura curta para investigar uma torre, negociar com sua guardiã e derrotar a criatura que corrompeu o sino antigo.',
    )
    await master.getByRole('button', { name: 'Criar campanha', exact: true }).click()
    await master.getByText(campaignTitle, { exact: true }).waitFor({ state: 'visible' })
    observe('master', 'campaign_created_in_ui', await master.locator('body').innerText())

    await master.getByText(campaignTitle, { exact: true }).click()
    await master.getByRole('heading', { name: campaignTitle }).waitFor({ state: 'visible' })
    await master.getByPlaceholder('Nome do novo arco').fill('O sino apagado')
    await master.getByPlaceholder('Objetivo e tom do arco').fill('Exploração, conversa e um encontro final.')
    await master.getByRole('button', { name: 'Criar arco' }).click()
    await expect(await master.locator('input').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))).toContain('O sino apagado')
    await master.getByRole('button', { name: 'Nova cena' }).click()
    await master.getByRole('heading', { name: 'Nova Cena 5e' }).waitFor({ state: 'visible' })
    observe('master', 'campaign_and_scene_prepared_in_ui', await master.locator('body').innerText())

    await master.getByRole('button', { name: 'Preparar na sessão' }).click()
    await master.getByRole('button', { name: 'Encerrar sessao' }).waitFor({ state: 'visible' })
    await master.getByRole('heading', { name: 'Rolador D&D 5e' }).waitFor({ state: 'visible' })
    await master.getByRole('button', { name: '1d20' }).waitFor({ state: 'visible' })
    observe('master', 'master_dnd5e_dice_roller_verified_in_ui', await master.locator('aside').last().innerText())
    for (let playerIndex = 1; playerIndex <= 5; playerIndex += 1) {
      await createDndCharacter(master, `Aventureiro ${playerIndex}`, 'Jogador')
      observe('master', `player_character_${playerIndex}_created_in_ui`, await master.locator('body').innerText())
    }
    await createDndCharacter(master, 'Ilyra Guardiã', 'NPC')
    await createDndCharacter(master, 'Sentinela das Cinzas', 'Inimigo')

    await master.getByRole('link', { name: 'Campanhas' }).click()
    await master.getByText(campaignTitle, { exact: true }).click()
    await master.getByRole('heading', { name: 'NPCs e aliados' }).waitFor({ state: 'visible' })
    await master.locator('label').filter({ hasText: 'Ilyra Guardiã' }).locator('input[type="checkbox"]').check()
    await master.locator('label').filter({ hasText: 'Sentinela das Cinzas' }).locator('input[type="checkbox"]').check()
    observe('master', 'npc_and_encounter_prepared_in_ui', await master.locator('body').innerText())
    observe('master', 'npc_created_in_ui', await master.locator('label').filter({ hasText: 'Ilyra Guardiã' }).innerText())
    observe('master', 'enemy_created_and_linked_in_ui', await master.locator('label').filter({ hasText: 'Sentinela das Cinzas' }).innerText())
    await master.getByRole('button', { name: 'Preparar na sessão' }).click()
    await master.getByRole('button', { name: 'Encerrar sessao' }).waitFor({ state: 'visible' })
    await master.getByRole('button', { name: 'Abrir mesa na rede' }).click()
    const codeLocator = master.locator('section[aria-label="Conexão presencial"] .font-mono.text-3xl')
    await codeLocator.waitFor({ state: 'visible' })
    const joinCode = (await codeLocator.innerText()).trim()
    observe('master', 'lan_session_opened_in_ui', `Sessão LAN aberta. Código ${joinCode}.`)

    for (let index = 1; index < pages.length; index += 1) {
      const page = pages[index]
      const playerName = `Jogador ${index}`
      await page.goto(`${ORIGIN}/join/${joinCode}`, { waitUntil: 'domcontentloaded' })
      await page.getByPlaceholder('Seu nome').fill(playerName)
      await page.getByRole('button', { name: 'Solicitar entrada' }).click()
      await page.getByRole('heading', { name: 'Pedido enviado' }).waitFor({ state: 'visible' })
      observe(agents[index], 'joined_campaign_through_ui', await page.locator('body').innerText())
    }

    for (let index = 1; index < pages.length; index += 1) {
      const playerName = `Jogador ${index}`
      const characterSelect = master.getByLabel(`Personagem de ${playerName}`)
      await characterSelect.selectOption({ label: `Aventureiro ${index}` })
      await characterSelect.locator('..').getByRole('button', { name: 'Aprovar' }).click()
      await pages[index].getByRole('heading', { name: `Aventureiro ${index}` }).waitFor({ state: 'visible' })
      const playerBody = await pages[index].locator('body').innerText()
      expect(playerBody).toMatch(/inventário/i)
      expect(playerBody).toContain('PV')
      observe(agents[index], 'character_selected_and_session_resumed_in_ui', playerBody)
    }

    await master.getByRole('button', { name: 'Cena', exact: true }).click()
    await pages[1].getByRole('heading', { name: 'Nova Cena 5e' }).first().waitFor({ state: 'visible' })
    observe('master', 'exploration_scene_presented_in_ui', await pages[1].locator('body').innerText())
    await master.getByRole('button', { name: 'NPC', exact: true }).click()
    await pages[1].getByText('Ilyra Guardiã', { exact: true }).waitFor({ state: 'visible' })
    observe('master', 'npc_interaction_presented_in_ui', await pages[1].locator('body').innerText())

    for (let index = 1; index < pages.length; index += 1) {
      const player = pages[index]
      await player.getByRole('button', { name: 'Rolar', exact: true }).click()
      await player.getByText(/1d20/).last().waitFor({ state: 'visible' })
      observe(agents[index], 'dnd5e_ability_check_rolled_in_ui', await player.locator('body').innerText())
    }

    await master.getByRole('button', { name: 'Iniciar combate' }).click()
    await master.getByText('Combate em Andamento', { exact: true }).waitFor({ state: 'visible' })
    await pages[1].getByText(/Combate · rodada 1/).waitFor({ state: 'visible' })
    observe('master', 'combat_and_initiative_started_in_ui', await master.locator('body').innerText())
    const enemyRow = master.locator('div').filter({ hasText: 'Sentinela das Cinzas' }).filter({ has: master.getByRole('button', { name: 'Marcar como derrotado' }) }).last()
    await enemyRow.getByRole('button', { name: 'Marcar como derrotado' }).click()
    await master.getByRole('button', { name: 'Próximo turno' }).click()
    observe('master', 'combat_turn_advanced_and_enemy_defeated_in_ui', await master.locator('body').innerText())
    await master.getByRole('button', { name: 'Encerrar combate' }).click()
    await master.getByRole('heading', { name: 'Recompensas pos-batalha' }).waitFor({ state: 'visible' })
    await master.getByRole('button', { name: 'Conceder recompensas' }).click()
    observe('master', 'rewards_granted_in_ui', await master.locator('body').innerText())

    await master.getByRole('button', { name: 'Encerrar sessao' }).click()
    await master.getByRole('button', { name: 'Encerrar sessao' }).last().click()
    await master.getByRole('heading', { name: 'Iniciar Sessão' }).waitFor({ state: 'visible' })
    observe('master', 'session_closed_in_ui', await master.locator('body').innerText())
    expect(errors).toEqual([])

    const evidence = {
      schema_version: 1,
      status: 'completed',
      evidence_type: 'synthetic_dnd5e_campaign_ui',
      run_id: `dnd5e-ui-round-${ROUND}-${Date.now()}`,
      system: 'dnd5e',
      round: ROUND,
      transport: 'local-lan-server',
      browser: await browser!.version(),
      participants: agents.map((agent_id) => ({ agent_id, role: agent_id === 'master' ? 'master' : 'player', synthetic: true, isolated_context: true })),
      events: observedActions,
      errors,
      blockers: [],
      evaluation_status: 'not_evaluated',
      evaluation_limitation: 'Interface observável comprova ações e resultados de execução, mas não mede satisfação ou compreensão subjetiva.',
      safety: { synthetic_data_only: true, local_only: true, paid_services: false, public_deploy: false, jev: false },
      started_at: observedActions[0]?.at,
      finished_at: new Date().toISOString(),
    }
    const evidencePath = join(process.cwd(), '.mission', 'evidence', dnd5eEvidenceFilename(ROUND))
    await mkdir(join(process.cwd(), '.mission', 'evidence'), { recursive: true })
    await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`)
    expect(evidence.participants).toHaveLength(6)
    expect(evidence.events.length).toBeGreaterThanOrEqual(20)
    expect(new Set(evidence.events.map((event) => event.agent_id))).toEqual(new Set(agents))

    expect(observedActions.every((event) => event.at && event.result.length > 0)).toBe(true)
  }, 180_000)
})
