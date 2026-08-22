# V1 — estado e próximas ações

Atualizado para a branch local `sol/final-technical-audit`, base `origin/mobile-alpha` em `ee1c69cff9d97c7e80570659876cd53cfee5da9a`.

## Concluído e comprovado por automação

### Fundação

- [x] Preservar a stack React/TypeScript/Vite/Tailwind/IndexedDB/PWA.
- [x] Contrato explícito de `Ruleset` e implementação `ordem-compatible`.
- [x] Tema paranormal/dossiê original e responsivo.
- [x] Rotas lazy para dashboard, campanhas, personagens, estúdio, sessão e jogador live.
- [x] Demo original "O Caso de Santa Aurora".

### Personagem e regras V1

- [x] Criação guiada/livre/importação com revisão local.
- [x] Recursos Ordem canônicos (PV, PE e SAN) derivados no ruleset.
- [x] Adapters legados reparados e sincronizados em edição, dano e combate.
- [x] Rolador da sessão Mestre usando d20/maior resultado do ruleset Ordem.
- [x] Recompensa e encerramento de combate idempotentes por ID estável.

### Sessão LAN/realtime

- [x] Servidor HTTP/WebSocket escutando em LAN e exibindo endereços locais.
- [x] Código de oito caracteres, QR, join, aprovação e associação de personagem.
- [x] Reconnect com socket único por Mestre/participante.
- [x] Outbox de eventos em memória com `actionId`, ACK, limite e reenvio por geração.
- [x] Palco público/privado com histórico relevante para resume.
- [x] Sessão encerrada como estado terminal.
- [x] Runtime validation, payload/rate limits, heartbeat e proteção de buffer.
- [x] Origin/Host exatos para IP LAN, web, Android e iOS Capacitor.

### Privacidade e persistência

- [x] Projeção server-side por personagem.
- [x] Segredo/rolagem privados filtrados no backend.
- [x] HP/condições de terceiros e tokens ocultos sob fog removidos antes do envio.
- [x] Persistência LAN serializada, atômica, com backup/recuperação e arquivo isolado nos testes.
- [x] Sync remoto anônimo de snapshot/cofre desativado no frontend.
- [x] SQL de referência alterado para ownership/RLS, sem aplicar em serviço externo.
- [x] **Supabase baseline (00001–00008) auditado, hashes conferidos, sem secrets.**
- [x] **Migration 00009: hardening de privilégios/RLS (REVOKE TRUNCATE/REFERENCES/TRIGGER, MAINTAIN PG17, default privileges, TO PUBLIC removido, handle_new_user/rls_auto_enable search_path pinned, event trigger ensure_rls). Rollback correspondente.**
- [x] **Migration 00010: UNIQUE(session_code, action_id) com preflight read-only validando zero duplicatas. Testes de concorrência atômica com upsert ignoreDuplicates=true. Rollback correspondente.**
- [x] **Contratos RLS catalog-only em supabase/tests/ (00009_security, 00009_rls_event_trigger, 00009_handle_new_user, 00010_action_id, 00010_preflight).**
- [x] **Persistência ONLINE server-only via service_role em server/persistence.mjs (claimOnlineSessionEvent, persistOnlineSessionEvents, SessionMessageQueue).**

### Mapa, PWA e mobile

- [x] Canal explícito de map state, debounce e `canvasSize` responsivo.
- [x] Canvas lógico com DPR correto e sem loop permanente.
- [x] PWA web com manifest `pt-BR`, ícones PNG/maskable e zoom permitido.
- [x] Bundle Capacitor sem service worker PWA duplicado.
- [x] URLs de API/QR absolutas fora do origin do WebView.
- [x] Android: package/testes corrigidos, backup desativado e FileProvider restrito.

### Qualidade

- [x] 47 arquivos/138 testes Vitest.
- [x] Cobertura real de todo `src/` elegível com gate 50/47/40/35.
- [x] LAN funcional e adversarial.
- [x] Harness 1M+3J com 20 etapas/78 asserções reais.
- [x] Playwright 10/10 em Chromium desktop e Pixel 5 emulado.
- [x] Carga local de 10 mesas/50 jogadores, performance e rede degradada.
- [x] Builds web/mobile, Capacitor sync, Gradle assemble/unit/lint.
- [x] Testes legados inseguros removidos; nenhum token é impresso pelos harnesses mantidos.
- [x] **9 testes Node.js de persistência (concorrência, conflito, idempotência, fila por sessão, falha fechada, seq gap-free).**
- [x] **npm audit --omit=dev: 2 moderate (react-router CVE-2025-68470, CVE-2025-???) — major upgrade breaking, sem fix automático.**

## Obrigatório antes de declarar playtest físico aprovado

- [ ] Instalar o APK atual em pelo menos um Android físico modesto.
- [ ] Abrir a versão web do Mestre e conectar três celulares no mesmo roteador.
- [ ] Ler o QR em aparelho diferente e confirmar que o endereço LAN correto abre.
- [ ] Perder/recuperar Wi-Fi durante mudança de cena, combate e recompensa.
- [ ] Reiniciar o processo servidor e confirmar recuperação da sessão ativa.
- [ ] Validar áudio real, volume, loop e política de autoplay em celular/TV.
- [ ] Validar toque, teclado, scroll, back, portrait, safe area e zoom.
- [ ] Confirmar que segredo e rolagem privada não aparecem nos outros aparelhos.
- [ ] Validar mapa/fog/tokens em celular, notebook e projetor/TV.
- [ ] Encerrar sessão, revisar histórico e enviar feedback.

## Alta prioridade após o playtest

- [ ] Adicionar ACK/versão para `session:state`, palco e `session:end`.
- [ ] Persistir a outbox de eventos se o playtest comprovar necessidade além do reconnect em memória.
- [ ] Modelar/implementar `CharacterVersion` e fluxo global `CharacterParticipation`/adaptação.
- [ ] Remover dependência funcional de `character.campaignId` para personagem persistente.
- [ ] Aplicar e validar migration externa de snapshots/cofre com Auth + `owner_id` + RLS.
- [ ] Tornar persistência ONLINE transacional e dedup atômico com constraint/RPC.
- [ ] Implementar refresh/reauth do access token online.
- [ ] Expandir testes UI do mapa, HostPanel e LivePlayerPage.

## Média prioridade

- [ ] Decompor `AppStore` por domínio sem mudar comportamento.
- [ ] Extrair handlers do servidor após estabilizar o protocolo no playtest.
- [ ] Substituir chat/quadro local por eventos WebSocket ou removê-los.
- [ ] Implementar fluxo completo de upload/exportação/versão de ficha.
- [ ] Testar PWA instalada, update e offline em navegador real.
- [ ] Adicionar Firefox e WebKit ao gate quando o custo de CI couber em R$0.
- [ ] Resolver conflito Kotlin da tarefa AndroidTest agregada e executar instrumentação.
- [ ] Planejar migração Vite/React Router apenas com suíte verde; não fazer major automático.

## Futuro, fora da V1

- [ ] Implementar D&D 5e, 3DeT Victory e custom como plugins completos de ruleset.
- [ ] Login social, videochamada, rede social e mesas públicas.
- [ ] Marketplace/pagamentos/entitlements, sem pay-to-win.
- [ ] IA generativa, 3D e miniaturas somente atrás de capability e orçamento explícito.
- [ ] Cluster realtime/rate limit distribuído/TLS público.

## Situação de saída

| Alvo | Estado |
|---|---|
| Automação local LAN | PASS |
| **Automação Supabase ONLINE (mock/local)** | **PASS (9 testes node + 5 contratos catalog)** |
| Pronto para começar playtest físico controlado | SIM |
| Playtest físico aprovado | NÃO — pendente |
| Release Android aprovado | NÃO — pendente dispositivo |
| iOS aprovado | NÃO — não executado |
| ONLINE aprovado | NÃO — não executado e com dívidas de persistência/auth (migrations 00009/00010 candidatas, session_legacy sem master_user_id, Auth refresh pendente) |
| QUICK_SETUP.sql | LEGACY/DEPRECATED — aponta para supabase/migrations/ |
| dist/ | Build reproduzível; 61 entries, 713 KiB precache; arquivos tracked antigos ≠ build atual |