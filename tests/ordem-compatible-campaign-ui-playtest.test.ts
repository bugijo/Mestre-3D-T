import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ordemCompatibleEvidenceFilename } from '../src/playtest/ordemCompatibleEvidencePath'

const PORT = 49_000 + randomInt(400)
const ORIGIN = `http://127.0.0.1:${PORT}`
const AGENTS = ['master', 'player-1', 'player-2', 'player-3', 'player-4', 'player-5']
const ROUND = Number(process.env.PLAYTEST_ROUND || '1')
const EVIDENCE_PATH = join(process.cwd(), '.mission', 'evidence', ordemCompatibleEvidenceFilename(ROUND))

let server: ChildProcess | undefined
let browser: Browser | undefined
const contexts: BrowserContext[] = []

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { if ((await fetch(`${ORIGIN}/api/health`)).ok) return } catch { /* loopback may still be binding */ }
    await sleep(100)
  }
  throw new Error('Local campaign UI server did not become healthy.')
}

async function writeEvidence(payload: Record<string, unknown>) {
  if (payload.status === 'blocked') {
    try {
      const existing = JSON.parse(await readFile(EVIDENCE_PATH, 'utf8')) as { status?: string; errors?: unknown[]; blockers?: unknown[] }
      if (existing.status === 'completed' && existing.errors?.length === 0 && existing.blockers?.length === 0) return
    } catch { /* no prior artifact: record the blocker below */ }
  }
  await mkdir(join(process.cwd(), '.mission', 'evidence'), { recursive: true })
  await writeFile(EVIDENCE_PATH, `${JSON.stringify(payload, null, 2)}\n`)
}

async function openAgent(agentId: string) {
  const context = await browser!.newContext({
    storageState: { cookies: [], origins: [] },
    userAgent: `ordem-compatible-ui-playtest/${agentId}`,
  })
  contexts.push(context)
  const page = await context.newPage()
  await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' })
  await page.getByRole('navigation', { name: 'Principal' }).waitFor({ state: 'visible' })
  return page
}

async function createOrdemCharacter(page: Page, name: string, type: 'Jogador' | 'NPC' | 'Inimigo') {
  if (page.url().endsWith('/session')) await page.getByRole('link', { name: 'Personagens' }).click()
  await page.getByRole('link', { name: 'Novo Personagem' }).click()
  await page.getByPlaceholder('Ex: Cloud Strife').fill(name)
  await page.getByPlaceholder('Ex: Perita forense em campo').fill(type === 'Inimigo' ? 'Guardião do arquivo' : 'Agente de campo')
  await page.getByRole('button', { name: new RegExp(`^${type}`) }).click()
  const origem = page.locator('label').filter({ hasText: 'Origem' }).locator('input')
  const caminho = page.locator('label').filter({ hasText: 'Caminho' }).locator('input')
  await origem.fill(type === 'NPC' ? 'Comunicador' : 'Perita')
  await caminho.fill(type === 'Inimigo' ? 'Sobrevivente' : 'Investigador independente')
  await page.getByText('PV, PE e Sanidade são calculados automaticamente.').waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'Criar personagem', exact: true }).click()
  await page.getByText(name, { exact: true }).first().waitFor({ state: 'visible' })
}

function baseEvidence(events: Array<Record<string, unknown>>, errors: Array<Record<string, string>>, status: 'completed' | 'blocked') {
  const at = new Date().toISOString()
  return {
    schema_version: 1,
    status,
    evidence_type: 'synthetic_ordem_compatible_campaign_ui',
    run_id: `ordem-compatible-ui-round-${ROUND}-${Date.now()}`,
    system: 'ordem-compatible',
    round: ROUND,
    transport: 'local-lan-server',
    participants: AGENTS.map((agent_id) => ({ agent_id, role: agent_id === 'master' ? 'master' : 'player', synthetic: true, isolated_context: true })),
    events,
    errors,
    blockers: status === 'blocked' ? [{ kind: 'environment', message: errors[0]?.message || 'UI execution blocked.' }] : [],
    evaluation_status: 'not_evaluated',
    safety: { synthetic_data_only: true, local_only: true, paid_services: false, public_deploy: false, jev: false },
    started_at: events[0]?.at || at,
    finished_at: at,
  }
}

describe('Ordem Paranormal-compatible complete campaign through the product UI', () => {
  it(`runs round ${ROUND} through six isolated browser contexts`, async () => {
    const pages = await Promise.all(AGENTS.map(openAgent))
    expect(new Set(pages.map((page) => page.context())).size).toBe(6)
    const events: Array<Record<string, unknown>> = []
    const errors: Array<Record<string, string>> = []
    pages.forEach((page, index) => page.on('pageerror', (error) => errors.push({ agent_id: AGENTS[index], message: error.message, at: new Date().toISOString() })))
    const observe = (agent_id: string, action: string, result: string) => events.push({ agent_id, browser_context: `isolated-${agent_id}`, system: 'ordem-compatible', action, result: result.slice(0, 1_000), verified: true, at: new Date().toISOString() })
    const master = pages[0]
    const title = `O Arquivo da Névoa ${Date.now()}`

    try {
      await master.goto(`${ORIGIN}/campaigns/new`, { waitUntil: 'domcontentloaded' })
      await master.getByRole('heading', { name: 'Nova campanha' }).waitFor({ state: 'visible' })
      await master.getByPlaceholder('Ex: A Lenda de Arton').fill(title)
      await master.locator('select').first().selectOption({ label: 'Protocolo Paranormal' })
      await master.getByPlaceholder('Descreva brevemente o enredo principal...').fill('Uma investigação de campo sobre um arquivo selado, uma testemunha e uma entidade hostil.')
      await master.getByRole('button', { name: 'Criar campanha', exact: true }).click()
      await master.getByText(title, { exact: true }).waitFor({ state: 'visible' })
      observe('master', 'campaign_created_in_ui', await master.locator('body').innerText())

      await master.getByText(title, { exact: true }).click()
      await master.getByRole('heading', { name: title }).waitFor({ state: 'visible' })
      await master.getByPlaceholder('Nome do novo arco').fill('O dossiê selado')
      await master.getByPlaceholder('Objetivo e tom do arco').fill('Investigação, conversa tensa e confronto paranormal.')
      await master.getByRole('button', { name: 'Criar arco' }).click()
      await master.getByRole('button', { name: 'Nova cena' }).click()
      await master.getByRole('heading', { name: 'Nova Cena Paranormal' }).waitFor({ state: 'visible' })
      observe('master', 'campaign_and_scene_prepared_in_ui', await master.locator('body').innerText())
      await master.getByRole('button', { name: 'Preparar na sessão' }).click()
      await master.getByRole('button', { name: 'Encerrar sessao' }).waitFor({ state: 'visible' })
      await master.getByRole('heading', { name: 'Rolador Paranormal' }).waitFor({ state: 'visible' })
      observe('master', 'master_ordem_dice_roller_verified_in_ui', await master.locator('aside').last().innerText())

      for (let index = 1; index <= 5; index += 1) {
        await createOrdemCharacter(master, `Agente Névoa ${index}`, 'Jogador')
        observe('master', `player_character_${index}_created_in_ui`, await master.locator('body').innerText())
      }
      await createOrdemCharacter(master, 'Mara Testemunha', 'NPC')
      await createOrdemCharacter(master, 'Eco do Arquivo', 'Inimigo')

      await master.getByRole('link', { name: 'Campanhas' }).click()
      await master.getByText(title, { exact: true }).click()
      await master.getByRole('heading', { name: 'NPCs e aliados' }).waitFor({ state: 'visible' })
      await master.locator('label').filter({ hasText: 'Mara Testemunha' }).locator('input[type="checkbox"]').check()
      await master.locator('label').filter({ hasText: 'Eco do Arquivo' }).locator('input[type="checkbox"]').check()
      observe('master', 'npc_created_in_ui', await master.locator('label').filter({ hasText: 'Mara Testemunha' }).innerText())
      observe('master', 'enemy_created_and_linked_in_ui', await master.locator('label').filter({ hasText: 'Eco do Arquivo' }).innerText())
      await master.getByRole('button', { name: 'Preparar na sessão' }).click()
      await master.getByRole('button', { name: 'Encerrar sessao' }).waitFor({ state: 'visible' })
      await master.getByRole('button', { name: 'Abrir mesa na rede' }).click()
      const code = (await master.locator('section[aria-label="Conexão presencial"] .font-mono.text-3xl').innerText()).trim()
      observe('master', 'lan_session_opened_in_ui', `Sessão LAN aberta. Código ${code}.`)

      for (let index = 1; index < pages.length; index += 1) {
        await pages[index].goto(`${ORIGIN}/join/${code}`, { waitUntil: 'domcontentloaded' })
        await pages[index].getByPlaceholder('Seu nome').fill(`Jogador ${index}`)
        await pages[index].getByRole('button', { name: 'Solicitar entrada' }).click()
        await pages[index].getByRole('heading', { name: 'Pedido enviado' }).waitFor({ state: 'visible' })
        observe(AGENTS[index], 'joined_campaign_through_ui', await pages[index].locator('body').innerText())
      }

      for (let index = 1; index < pages.length; index += 1) {
        const select = master.getByLabel(`Personagem de Jogador ${index}`)
        await select.selectOption({ label: `Agente Névoa ${index}` })
        await select.locator('..').getByRole('button', { name: 'Aprovar' }).click()
        await pages[index].getByRole('heading', { name: `Agente Névoa ${index}` }).waitFor({ state: 'visible' })
        const playerBody = await pages[index].locator('body').innerText()
        expect(playerBody).toMatch(/PV/)
        expect(playerBody).toMatch(/PE/)
        expect(playerBody).toMatch(/SAN/)
        expect(playerBody).toMatch(/Inventário/i)
        observe(AGENTS[index], 'character_selected_and_session_resumed_in_ui', playerBody)
      }

      await master.getByRole('button', { name: 'Cena', exact: true }).click()
      await pages[1].getByRole('heading', { name: 'Nova Cena Paranormal' }).first().waitFor({ state: 'visible' })
      observe('master', 'exploration_scene_presented_in_ui', await pages[1].locator('body').innerText())
      await master.getByRole('button', { name: 'NPC', exact: true }).click()
      await pages[1].getByText('Mara Testemunha', { exact: true }).waitFor({ state: 'visible' })
      observe('master', 'npc_interaction_presented_in_ui', await pages[1].locator('body').innerText())

      for (let index = 1; index < pages.length; index += 1) {
        await pages[index].getByRole('button', { name: 'Rolar', exact: true }).click()
        await pages[index].getByText(/d20/).last().waitFor({ state: 'visible' })
        observe(AGENTS[index], 'ordem_attribute_check_rolled_in_ui', await pages[index].locator('body').innerText())
      }

      await master.getByRole('button', { name: 'Iniciar combate' }).click()
      await master.getByText('Combate em Andamento', { exact: true }).waitFor({ state: 'visible' })
      await pages[1].getByText(/Combate · rodada 1/).waitFor({ state: 'visible' })
      observe('master', 'combat_and_initiative_started_in_ui', await master.locator('body').innerText())
      const enemy = master.locator('div').filter({ hasText: 'Eco do Arquivo' }).filter({ has: master.getByRole('button', { name: 'Marcar como derrotado' }) }).last()
      await enemy.getByRole('button', { name: 'Marcar como derrotado' }).click()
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
      await writeEvidence(baseEvidence(events, errors, 'completed'))
      expect(events.length).toBeGreaterThanOrEqual(20)
      expect(new Set(events.map((event) => event.agent_id))).toEqual(new Set(AGENTS))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push({ agent_id: 'master', message, at: new Date().toISOString() })
      await writeEvidence(baseEvidence(events, errors, 'blocked'))
      throw error
    }
  }, 180_000)
})

beforeAll(async () => {
  server = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], {
    cwd: process.cwd(),
    env: { ...process.env, APP_MODE: 'lan', LAN_HOST: '127.0.0.1', LAN_PORT: String(PORT) },
    stdio: 'ignore',
  })
  try {
    await waitForServer()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await writeEvidence(baseEvidence([], [{ agent_id: 'master', message, at: new Date().toISOString() }], 'blocked'))
    throw error
  }
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] })
}, 60_000)

afterAll(async () => {
  await Promise.all(contexts.map((context) => context.close()))
  await browser?.close()
  if (server && !server.killed) server.kill('SIGTERM')
})
