# Auditoria técnica final da V1

## Identificação

- Base auditada: `origin/mobile-alpha`
- Base SHA: `ee1c69cff9d97c7e80570659876cd53cfee5da9a`
- Branch local: `sol/final-technical-audit`
- HEAD atual: `6dd7632bc6358fad461f2c017186ff560cc33f89` (chore(wip): preserve interrupted Sol online-alpha work)
- Escopo: arquitetura, ruleset, realtime, segurança, privacidade, persistência, frontend, performance, Android, iOS compartilhado, PWA, testes e documentação
- Custo: R$0; nenhum Firebase, serviço pago, billing ou deploy foi acionado
- Stashes: `stash@{0}` (v1-presencial), `stash@{1}` (mobile-alpha) — **inalteradas**

Esta auditoria comparou documentação e código. Resultados históricos sem reprodução foram removidos ou marcados como não executados.

## Conclusão executiva

Os bloqueadores locais encontrados foram corrigidos e ganharam testes adversariais. O projeto pode avançar para um playtest físico controlado em LAN, mas ainda não deve ser chamado de release mobile/online aprovado.

O maior ganho foi transformar o servidor LAN em uma fronteira autoritativa: origem e host são validados, sockets possuem binding único, mensagens têm schema runtime, projeções são filtradas por participante e a persistência não sobrescreve silenciosamente o estado em caso de corrida/crash comum.

**Novo:** O trabalho interrompido do Sol (Supabase ONLINE baseline + migrations 00009/00010 + persistência realtime + testes) foi preservado no commit WIP `6dd7632b`, validado localmente com mocks e testes de concorrência, e documentado. As migrations 00009/00010 ainda são candidatas — NÃO foram aplicadas remotamente.

## Priorização encontrada

### P0 / BLOCKER-CRITICAL

| Achado | Risco original | Estado |
|---|---|---|
| Origin LAN rejeitava IP real do celular e o smoke não enviava Origin | Playtest físico impossível/falso PASS | Corrigido e testado |
| Um socket podia permanecer na sessão A após assumir papel Mestre na sessão B | Vazamento cross-session/elevação de privilégio | Corrigido e testado |
| URL malformada, diretório estático ou stream podiam encerrar o processo | DoS remoto de uma requisição | Corrigido e testado |
| Checagem de path por prefixo permitia servir arquivo irmão de `dist` | Leitura indevida de artefatos | Corrigido e testado |
| SQL legado de snapshots aceitava acesso anônimo global por slot | Leitura/sobrescrita de snapshot completo | Sync frontend desativado e SQL endurecido; banco externo ainda exige migração |

### P1 / HIGH

| Área | Correção |
|---|---|
| Ownership online | `masterUserId` é serializado/hidratado e exigido na retomada |
| Sessão encerrada | Estado terminal; mutações posteriores são negadas |
| Reconnect de palco | Histórico curto por audiência restaura o último palco relevante |
| Validação | Allowlist runtime para mensagens, projeção, audiência, palco e eventos; payload/profundidade/tamanho limitados |
| Privacidade | Personagem alheio, HP/condições de terceiros, tokens sob fog e campos privados são removidos no servidor |
| Persistência LAN | Fila single-flight, arquivo temporário, `fsync`, rename, backup, limite de tamanho, permissões e arquivo isolável por teste |
| Mobile/iOS | URLs de API/QR absolutas no Capacitor; `https://localhost` e `capacitor://localhost` tratados de forma exata |
| Recursos Ordem | PV/PE/SAN canônicos no ruleset e adapters legados sincronizados/reparados |
| Recompensa | Deduplicação por ID estável e fim de combate idempotente |
| Cliente realtime | Parsing seguro, geração de socket e outbox FIFO em memória com ACK/actionId |
| Mapa | Estado explícito, debounce, canvas lógico/DPR, `canvasSize` e projeção responsiva |
| **Supabase ONLINE baseline** | **8 migrations auditadas (00001–00008), hashes SHA256 conferidos, sem secrets** |
| **Migration 00009** | **Hardening: REVOKE TRUNCATE/REFERENCES/TRIGGER + MAINTAIN PG17, default privileges postgres/supabase_admin revoked, TO PUBLIC policies removidas, handle_new_user/rls_auto_enable search_path pinned, event trigger ensure_rls fail-closed. Rollback break-glass.** |
| **Migration 00010** | **UNIQUE(session_code, action_id) com preflight zero duplicatas. Upsert ignoreDuplicates=true. Concorrência atômica testada. Rollback break-glass.** |
| **RLS contracts** | **5 testes catalog-only (security, rls_event_trigger, handle_new_user, action_id, preflight)** |
| **Persistence realtime** | **server/persistence.mjs (claimOnlineSessionEvent, persistOnlineSessionEvents, SessionMessageQueue) + 9 testes Node.js (concorrência, conflito, idempotência, fila, falha fechada, seq gap-free)** |

### P2 / MEDIUM

- Rolador do Mestre passou a usar o contrato `Ruleset` de Ordem; legado d6 permanece isolado fora da V1.
- Chat/quadro baseados em `localStorage`/`BroadcastChannel` foram rotulados como locais, sem promessa de envio a celulares.
- Encerramento local é bloqueado enquanto a mesa live está desconectada/reconectando.
- Testes Playwright que apenas imprimiam valores ganharam assertivas e deixaram de logar storage/tokens.
- Probes legados que criavam usuários externos, imprimiam tokens ou não falhavam o processo foram removidos.
- PWA ganhou PNGs instaláveis/maskable, idioma correto e zoom; bundle mobile não inclui service worker.
- Android ganhou testes úteis, backup desativado, `FileProvider` restrito e gates unit/lint.
- O simulador degradado agora usa a base correta e encerra seu grupo de processos.
- A cobertura deixou de medir seis arquivos selecionados e passou a medir todo `src/` elegível.
- Toolchain foi atualizado sem major, removendo todos os advisories critical e reduzindo o audit completo de 24 para 7 achados.
- `npm audit --omit=dev`: 2 moderate (React Router CVE-2025-68470, SSR hydration) — major upgrade breaking, sem fix automático.

### P3 / LOW-DÍVIDA

- `AppStore.tsx` e `server/lan-server.mjs` continuam grandes; dividir agora aumentaria o risco antes do playtest.
- Alguns formulários/componentes extensos ainda misturam orquestração e apresentação.
- `@types/qrcode`/`@types/ws` estão em dependencies, embora sejam tipos de desenvolvimento.
- Browserslist informa `caniuse-lite` desatualizado; não afetou os builds.
- Vitest 4.1 com a configuração Vite 5 emite avisos de compatibilidade futura, sem falha atual.

## Segurança após as correções

### BLOCKER

Nenhum blocker reproduzível permanece no fluxo LAN local automatizado.

### CRITICAL

Nenhum critical permanece no código executado por padrão. Se um Supabase já tiver recebido o SQL legado permissivo, a exposição externa continua crítica até a migração/RLS ser aplicada no próprio projeto.

### HIGH

- A LAN usa HTTP/WS em claro. Qualquer agente capaz de observar a rede pode capturar códigos, tokens e conteúdo privado; o playtest deve ocorrer em rede doméstica confiável e isolada.
- Access token, token de Mestre e tokens de retomada são bearer tokens persistidos em `localStorage`; uma execução de script no mesmo origin pode capturá-los.
- Vite 5 permanece em advisory HIGH do servidor de desenvolvimento; a correção indicada pelo audit é major. O playtest usa `npm run playtest:lan`/servidor de produção. Não exponha `dev`, `dev:public` ou `dev:lan` em rede não confiável.
- A persistência ONLINE ainda faz replace de participantes sem transação e dedup de evento sem constraint/RPC atômica. É risco de integridade para uso público, não para LAN.
- **Sessões legadas (17 total, 15 ativas) sem `master_user_id` — policies de Mestre baseadas em `master_user_id = auth.uid()` não reconhecem essas sessões. NÃO inferir owner automaticamente. Qualquer backfill exige mapeamento aprovado e preflight separado (documentado em PREFLIGHT_20260821.md).**

### MEDIUM

- `npm audit --omit=dev`: 2 moderates do React Router 6; uma envolve SSR hydration não usada pela SPA e outra open redirect por backslash. A correção completa requer React Router 7.
- Audit completo: 6 moderates e 1 high, todos concentrados em toolchain/CLI e nos itens acima.
- Access token online não possui refresh seguro; ao expirar, o servidor bloqueia novas ações privilegiadas e exige reconexão/login.

### LOW

- Rate limits são por processo, sem coordenação distribuída.
- A persistência LAN é de processo único e não oferece alta disponibilidade.

## Arquitetura e dados

- `ordem-compatible` é o único ruleset registrado e suportado de ponta a ponta.
- Recursos Ordem vivem em `character.ordem.resources`; `currentHp/currentMp` continuam como adapters de compatibilidade.
- Personagem ainda carrega `campaignId`; `CharacterParticipation` está modelado, mas não há fluxo completo de personagem global/adaptado.
- `CharacterVersion` não existe no código atual.
- Eventos de jogador possuem actionId/outbox/ACK; `session:state`, palco e encerramento ainda são fire-and-forget.
- O mapa possui canal explícito de atualização, mas o restante da integração AppStore↔LiveSession continua parcial.
- O sync remoto legado de snapshots/cofre fica bloqueado até autenticação e ownership reais.
- **QUICK_SETUP.sql marcado como DEPRECATED/LEGACY — aponta para supabase/migrations/; não contém DDL executável.**
- **dist/ build reproduzível (61 entries, 713 KiB precache); 67 tracked files ≠ 12 current files — rebuild gere novos hashes.**

## Performance

- Mapa deixou de manter `requestAnimationFrame` permanente e envia mudanças com debounce.
- Históricos, actionIds, filas, payloads, buffers e sessões possuem limites.
- Build web final: chunk principal 309,22 kB (100,06 kB gzip); `SessionRunner` 80,33 kB (21,35 kB gzip), carregado por rota lazy.
- Teste de carga local: 10 stores/mesas e 50 jogadores simulados, aprovado. Ele mede reducer/React local, não rede/WebSocket.
- Simulação 3G/CPU degradada: desktop e mobile completaram o cenário; média total 10,60 s e carga inicial 4,35 s.

## Matriz final automatizada

| Gate | Resultado |
|---|---|
| TypeScript | PASS |
| Vitest/regressão | PASS — 47 arquivos, 138 testes |
| Cobertura global | PASS — 52,34% linhas; 49,57% statements; 41,82% funções; 38,59% branches |
| Segurança unitária | PASS — 3 arquivos, 11 testes |
| LAN funcional + adversarial | PASS |
| 1 Mestre + 3 jogadores | PASS — 20 etapas, 78 asserções |
| Playwright | PASS — 10/10, Chromium desktop + Pixel 5 emulado |
| Performance | PASS — 3/3 |
| Carga local | PASS — 1/1 (10 mesas/50 jogadores simulados) |
| Degradado | PASS — 2 perfis |
| Build web/PWA | PASS |
| Build mobile | PASS |
| Capacitor sync Android | PASS |
| Gradle assemble/unit/lint | PASS |
| **Persistência ONLINE (mock)** | **PASS — 9 testes Node.js** |
| **RLS contracts (catalog)** | **PASS — 5 testes** |

`npm test` e `npm run test:regression` são aliases idênticos; a suíte completa foi executada uma vez por gate, além da rodada instrumentada de cobertura.

## Não executado

- Firebase App Testing Agent/Test Lab;
- Android instrumentado em emulador/aparelho e instalação física do APK;
- iOS Simulator, TestFlight ou aparelho físico;
- Mesa real com roteador, QR e três celulares;
- Backend online/Supabase real e harness 1 Mestre + 4 jogadores;
- Firefox/WebKit;
- Migrations em serviços externos.

## Decisão

**GO condicionado para iniciar o playtest físico LAN.**

O primeiro playtest deve usar build/servidor de produção, rede controlada e checklist de `docs/PLAYTEST_GUIDE.md`. Qualquer uso ONLINE ou release mobile continua **NO-GO** até as pendências específicas serem validadas.

**Migrações Supabase 00009/00010:** Candidatas, testadas localmente com mocks, rollback documentado. NÃO aplicar em produção sem: (1) preflight read-only imediato, (2) dry-run/revisão do plano, (3) backup e janela de rollback aprovados.