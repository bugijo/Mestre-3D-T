# Relatório de QA — Segurança e Realtime

**Snapshot:** 2026-08-19

**Escopo comprovado:** servidor local LAN, protocolo WebSocket, isolamento por audiência, reconexão, HTTP estático/API e persistência LAN

**Estado:** working tree local; não é atestado de produção nem validação do modo online

Este documento substitui o relatório anterior. Achados e scripts antigos que não representam o código atual foram removidos. As conclusões abaixo se limitam ao que foi inspecionado e executado neste ciclo.

## Resumo executivo

O lote P0/P1 de realtime foi implementado e a suíte LAN local está verde. Não restou finding BLOCKER ou CRITICAL conhecido no caminho LAN coberto pelos testes atuais. Isso não elimina riscos de transporte, armazenamento de tokens no navegador nem as incertezas do backend online, que não foi executado neste ciclo.

| Severidade residual | Quantidade | Resumo |
|---|---:|---|
| BLOCKER | 0 | Nenhum no caminho LAN testado |
| CRITICAL | 0 | Nenhum conhecido no escopo testado |
| HIGH | 2 | Transporte LAN sem TLS; tokens bearer persistidos no navegador |
| MEDIUM | 5 | Atomicidade/dedup online, ausência de refresh, rate limit por processo e ownership de jogador limitado |
| LOW | 2 | Persistência LAN sem HA e CSP ainda ampla para conexões |
| NÃO AVALIADO | 1 | Runtime real Supabase/online |

## P0/P1 corrigidos

| Área | Estado atual | Evidência principal |
|---|---|---|
| Origin e Host | Origin LAN precisa coincidir com o `Host` real; Hosts malformados são recusados; origens Capacitor são exceções exatas; `PUBLIC_APP_URL` é a origem canônica online; wildcard não libera WebSocket autenticado | `server/origin-validator.mjs`, smoke adversarial |
| Binding de socket | Um socket pertence a uma única sessão; Mestre e participante têm conexão ativa singleton; o fechamento do socket antigo não marca a reconexão nova como offline | `server/lan-server.mjs`, testes cross-session e reconnect race |
| Ownership do Mestre | `masterUserId` é preservado e serializado; resume online exige o mesmo usuário autenticado; expiração do JWT bloqueia novas ações do Mestre | servidor e persistência; runtime online não executado |
| Terminalidade | `session:end` torna a sessão terminal; state, stage, evento, join e resume posteriores são recusados | smoke adversarial |
| Resume do Palco | Histórico curto e limitado por bytes preserva o último palco relevante para cada audiência | smoke adversarial e playtest 1M+3J |
| Schema runtime | Mensagens, projeções, audiência, palco e eventos usam allowlists e limites de tipo, tamanho, profundidade e cardinalidade; chaves de prototype pollution são recusadas | `server/protocol-validation.mjs` |
| Privacidade | Campos privados de personagem são removidos; cada jogador recebe apenas a própria ficha; HP/condições de terceiros são filtrados; tokens ocultos não atravessam fog | smoke adversarial e playtest 1M+3J |
| Mapas | `canvasSize` válido (`1..10000`) é preservado; formatos inválidos são rejeitados | smoke adversarial e playtest 1M+3J |
| Autorização e dedup | Autorização ocorre antes da reserva de `actionId`; IDs são limitados e persistidos; reenvio retorna `duplicate=true` sem novo evento | smoke LAN, restart adversarial e playtest 1M+3J |
| Ordem e concorrência | Mensagens de cada socket são serializadas; eventos recebem `seq`; ações concorrentes mantêm sequência e deduplicação | smoke LAN |
| Limites operacionais | Payload WebSocket limitado a 1 MiB; rate limits também existem antes do attach; há caps de sessões/participantes, heartbeat e proteção contra cliente lento | servidor e smoke adversarial |
| Boundary HTTP | Host/URL/decode inválidos, diretórios, traversal e erros de stream são tratados; falha após headers destrói a resposta sem tentar reenviá-los | smoke adversarial e teste determinístico do boundary |
| Endpoints sensíveis | Debug foi removido; persist manual é opt-in; auth/body/QR têm limites e rate limit | servidor e smoke adversarial |
| Persistência LAN | `LAN_DATA_FILE`, fila serializada, temp + rename, backup, permissões `0700/0600`, recovery de arquivo principal corrompido e flush no shutdown | smoke adversarial com restart real |
| Isolamento dos harnesses | Testes criam diretórios com `mkdtemp`, usam Origin real e removem os dados temporários | harnesses LAN e playtest |

## Cobertura executada

### `npm run test:lan`

Resultado atual: **PASS**.

O script executa:

- `server/lan-smoke.mjs`: criação da sessão, três fluxos básicos de autorização, aprovação, projeção privada, palco, eventos concorrentes, deduplicação, encerramento e reconexão;
- `server/lan-security-smoke.mjs`: Origin/Host/Capacitor, `PUBLIC_APP_URL`, boundary pós-header, traversal e caminhos malformados, socket cross-session, Mestre singleton, corrida de reconnect, schema e prototype pollution, isolamento de ficha/combate/fog, `canvasSize`, audiências de palco, autorização antes de dedup, terminalidade, persistência atômica, backup, corrupção, restart e shutdown por sinal.

### Harness 1 Mestre + 3 jogadores

Comando: `node server/playtest-e2e.mjs`

Resultado atual: **20 etapas executadas, 78 asserções, 0 falhas**.

O harness recebe e valida, sem marcar sucesso por `sleep`:

- projeção do mapa nos três jogadores, `canvasSize`, token próprio, token revelado e bloqueio de tokens ocultos sob fog;
- projeção do combate nos três, mantendo HP/condições próprios e removendo os de outros jogadores/NPC;
- desconexão de Lia enquanto o Mestre muda o palco, seguida de resume com o mesmo participante, personagem correto, último palco público e sem o segredo de Caio;
- rolagem pública no Mestre e nos três jogadores;
- rolagem privada somente no Mestre, com ACK ao remetente e sem evento nos jogadores;
- reward via `event:send`, entregue aos quatro clientes, reenvio com `duplicate=true` e nenhum segundo evento;
- nova reconexão, com exatamente um reward no resume;
- sessão encerrada e arquivo persistido com duas rolagens, exatamente um reward e uma ocorrência do `actionId` correspondente.

### Checagens complementares deste ciclo

- `npm run typecheck`: PASS;
- `node --check` nos módulos de servidor alterados: PASS;
- `git diff --check`: PASS;
- nenhum processo `lan-server.mjs` ou diretório temporário dos harnesses permaneceu após os runs finais.

## Riscos residuais

### HIGH-01 — HTTP/WS em claro na LAN

O modo presencial usa `http://` e `ws://`. Um agente com capacidade de observar a rede pode ler códigos, tokens e conteúdo privado. A aprovação do Mestre reduz entrada indevida, mas não oferece confidencialidade de transporte.

**Mitigação recomendada:** oferecer HTTPS/WSS local com procedimento de confiança de certificado ou documentar formalmente a LAN como domínio confiável e isolado.

### HIGH-02 — Tokens bearer em `localStorage`

Access token, master token e reconnect tokens permanecem em `localStorage` para permitir refresh/reconexão. Uma execução de script no mesmo origin pode exfiltrá-los.

**Mitigação recomendada:** fortalecer CSP e prevenção de XSS; no modo online, migrar credenciais duradouras para cookie `HttpOnly`, `Secure` e `SameSite`, mantendo em memória somente o estritamente necessário.

### MEDIUM-01 — Replace de participantes online não transacional

`saveOnlineSession()` apaga participantes e depois insere o snapshot atual. Uma falha entre as operações pode deixar a sessão sem participantes ou parcialmente atualizada.

**Mitigação recomendada:** RPC/transação no banco ou upsert individual com remoção controlada por versão.

### MEDIUM-02 — Dedup online não é atômico no banco

O servidor consulta `action_id` existentes e depois insere novos eventos. Sem constraint única composta por sessão/actionId ou RPC atômica verificada, processos concorrentes podem gravar duplicatas.

**Mitigação recomendada:** índice `UNIQUE(session_code, action_id)` para IDs não nulos e insert/upsert atômico; validar concorrência contra o banco real.

### MEDIUM-03 — Access token sem refresh

O servidor verifica expiração para ações online do Mestre, mas o cliente não implementa refresh token. Ao expirar, o fluxo exige nova autenticação/reconexão.

**Mitigação recomendada:** sessão Supabase com refresh seguro, rotação e limpeza explícita no logout.

### MEDIUM-04 — Rate limits locais ao processo

Os limites ficam em memória e usam endereço remoto. Eles não são compartilhados entre réplicas e podem penalizar clientes atrás do mesmo proxy/NAT.

**Mitigação recomendada:** rate limiter distribuído no online e configuração explícita de proxy confiável.

### MEDIUM-05 — Ownership do jogador limitado no realtime

O fluxo LAN autentica posse pelo código, aprovação do Mestre e reconnect token. O servidor garante a ficha atribuída na sessão, mas não comprova ownership global de conta/personagem para jogadores LAN.

**Mitigação recomendada:** manter aprovação obrigatória na LAN e, no online, exigir identidade autenticada e vínculo persistente de personagem.

### LOW-01 — Persistência LAN de processo único

O arquivo JSON é limitado a 64 MiB e possui escrita atômica/backup, mas não é banco multi-processo, replicado ou adequado a HA.

### LOW-02 — CSP de conexão ampla

O CSP ainda permite `connect-src` para esquemas HTTP(S)/WS(S) amplos. Origin validation protege o servidor, mas uma CSP mais específica reduziria capacidade de exfiltração no cliente.

## Limites desta evidência

Não foram executados neste ciclo:

- Supabase real, migrations externas, RLS ou múltiplas réplicas online;
- navegadores físicos em Wi-Fi, Android/iOS ou recuperação após troca real de rede;
- TLS/WSS local;
- fuzzing prolongado, soak test ou carga até os limites máximos;
- auditoria completa de admin vault, PWA, uploads e demais superfícies fora do realtime.

O modo online deve permanecer **NÃO VALIDADO** até cumprir o roteiro de `docs/ONLINE_PLAYTEST.md` em ambiente autorizado.
