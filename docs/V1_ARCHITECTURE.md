# Arquitetura da V1 presencial

> Estado do código em 2026-08-19. Este documento descreve comportamento implementado; não é uma declaração de cobertura de testes nem de conclusão de roadmap.

## Escopo real

A V1 combina dois estados relacionados, mas ainda não transacionais entre si:

- o `AppStore` do navegador do Mestre mantém campanhas, personagens, cenas, combate, recompensas e histórico local;
- o servidor WebSocket mantém o envelope autoritativo da sessão live: código, participantes, aprovação, projeção publicada, palco, eventos, sequência e estado de encerramento.

O servidor não executa regras de combate ou progressão. Ele valida o protocolo, aceita atualizações autorizadas do Mestre, persiste o estado live e calcula a visão de menor privilégio entregue a cada jogador.

Somente `ordem-compatible` está registrado na camada `Ruleset` e integrado de ponta a ponta. Existem modelos e telas legadas para D&D 5e e 3DeT Victory, e os IDs `dnd5e`, `3det-victory` e `custom` existem no contrato, mas esses três rulesets ainda não possuem implementação registrada equivalente à de Ordem.

## Limites e responsabilidades

| Parte | Responsabilidade implementada | Limite atual |
|---|---|---|
| `src/store/AppStore.tsx` | Estado de jogo local, reducers, snapshot, combate, recompensa e histórico | Não recebe de volta uma confirmação transacional do servidor live |
| `src/realtime/projection.ts` | Monta a projeção do Mestre e remove segredos, anexos e dados operacionais de cena antes do envio | A origem continua sendo o snapshot local do Mestre |
| `server/protocol-validation.mjs` | Validação estrutural e sanitização por allowlist; projeção específica por participante | Não valida regras específicas do sistema de RPG |
| `server/lan-server.mjs` | Autoridade live, papéis, aprovação, audiência, sequência, deduplicação e retomada | `session:state`, `stage:present` e `session:end` não têm ACK de aplicação |
| `src/realtime/LiveSessionContext.tsx` | Socket, autenticação de vínculo, reconexão e outbox de eventos | Outbox é somente em memória e somente para `event:send` |
| `src/pages/LivePlayerPage.tsx` | Visão mobile da projeção autorizada, palco, mapa e ações do jogador | Fluxo end-to-end confiável apenas para Ordem |

## Fluxo da sessão LAN

1. O Mestre inicia uma sessão local no `AppStore`.
2. `LiveSessionHostPanel` chama `createSessionProjection(state)` e envia `host:create`.
3. O servidor sanitiza a projeção, cria ou retoma a sessão e responde `host:ready` seguido de `session:resume`.
4. O jogador envia `player:join`; permanece `pending` até o Mestre enviar `participant:approve` com um `characterId`. Quando a projeção contém personagens, o servidor exige que esse ID pertença a ela.
5. Para um jogador aprovado, o servidor envia uma projeção calculada no servidor: apenas seu personagem e visões reduzidas de combate e mapa.
6. Mudanças posteriores do `AppStore` ou do mapa fazem o HostPanel enviar uma nova projeção completa via `session:state`.
7. Palco e eventos seguem canais separados: `stage:present`/`stage:update` e `event:send`/`event:new`.
8. Tokens de retomada permitem ao Mestre e aos jogadores recuperar `projection`, palco relevante e eventos recentes por `session:resume`.

### Mensagens principais

| Cliente → servidor | Autorização e efeito |
|---|---|
| `host:create` | Cria ou retoma uma sessão de Mestre |
| `player:join` | Cria ou retoma uma participação pendente/aprovada |
| `participant:approve` | Somente Mestre; associa personagem da projeção |
| `session:state` | Somente Mestre; substitui a projeção live sanitizada |
| `stage:present` | Somente Mestre; atualiza o palco para uma audiência válida |
| `event:send` | Mestre ou ação permitida de jogador; exige `actionId` |
| `session:end` | Somente Mestre; marca a sessão como encerrada e força persistência |

| Servidor → cliente | Uso |
|---|---|
| `host:ready` / `player:status` | Confirma o vínculo com a sessão |
| `session:resume` | Reidrata o estado live após vínculo ou reconexão |
| `participant:list` | Atualiza a lista do Mestre |
| `session:state` | Entrega a projeção individual do jogador |
| `stage:update` | Entrega o palco somente à audiência autorizada |
| `event:new` | Entrega evento autorizado |
| `event:ack` | Confirma aceitação ou duplicidade de um `actionId` |
| `session:ended` | Informa encerramento aos sockets vinculados |

As audiências válidas são `{ kind: 'all' }`, `{ kind: 'master' }` e `{ kind: 'participants', participantIds }`. Não existe `audience.kind = 'player'`.

## Autoridade, projeção e privacidade

O servidor mantém uma projeção sanitizada da sessão, mas não confia em uma projeção arbitrária do cliente:

- `validateClientMessage()` rejeita tipos, campos extras e valores fora dos limites;
- `sanitizeProjection()` conserva apenas campanha, sessão, cena, combate, personagens, áudio, mapa e `updatedAt` nos formatos aceitos;
- `projectProjectionForParticipant()` filtra personagens pelo `characterId` aprovado;
- participantes de combate que não são do jogador perdem recursos e condições privadas;
- com fog of war, tokens não revelados são removidos, exceto o token do próprio personagem;
- palco e eventos são filtrados por audiência no servidor, não por CSS.

O cliente também reduz dados antes do envio (`sanitizeCharacterForPlayers` e `sanitizeSceneForPlayers`), mas essa primeira redução não substitui a projeção server-side.

## Entrega de eventos, deduplicação e reconexão

### `event:send`

`LiveSessionContext` mantém uma outbox limitada a 100 eventos:

- cada item conserva o mesmo `actionId` durante uma reconexão automática;
- o envio só ocorre depois de vínculo confirmado por `host:ready`, `session:resume` ou status de jogador aprovado;
- um item é enviado no máximo uma vez por geração de socket;
- `event:ack` remove o item da outbox;
- IDs já confirmados são lembrados em memória, com limite de 200, para evitar novo enqueue local.

A outbox é volátil. Ela não vai para IndexedDB ou localStorage, é limpa em desconexão intencional/logout e não sobrevive a refresh, encerramento do processo ou nova conexão iniciada do zero.

No servidor, cada sessão mantém até 5.000 `actionId`s. Um ID já conhecido recebe `event:ack` com `duplicate: true` e não gera outro `event:new`. Eventos e IDs recentes são incluídos na persistência da sessão.

O ACK confirma aceitação pelo servidor em memória; ele não espera o flush LAN de 150 ms. Portanto, não deve ser interpretado como garantia individual de `fsync` antes da resposta.

### Estado, palco e encerramento

`syncProjection`, `presentStage` e `endSession` usam envio direto, sem outbox e sem ACK específico. Seus estados locais são otimistas:

- uma queda durante `session:state` ou `stage:present` pode exigir uma nova mudança/sincronização após reconectar;
- o `SessionRunner` impede o encerramento local quando já existe uma sessão live e o status conhecido não é `connected`;
- mesmo conectado, uma queda entre `session:end` e o processamento no servidor pode deixar o encerramento local divergente, pois não há ACK de fim.

Esta é a principal lacuna da integração `AppStore` ↔ `LiveSessionContext`.

## Mapa sincronizado

O mapa não possui uma mensagem WebSocket `map:update` própria. O fluxo real é:

1. `InteractiveMap` mantém viewport, tokens, grid, fog e áreas reveladas e salva por cena em localStorage após debounce de 120 ms.
2. `saveMapState()` normaliza o conteúdo e dispara o evento de navegador `dk-live:map-state-changed` somente quando o valor serializado muda.
3. `LiveSessionHostPanel` escuta esse evento, incrementa `mapRevision` e recompõe a projeção.
4. Após debounce de 500 ms, a projeção é enviada por `session:state` quando a sessão live está conectada.
5. O servidor valida o mapa e filtra tokens conforme fog/audiência antes de entregá-lo.

`canvasSize` registra a largura e a altura do canvas do Mestre. `PlayerMapView` usa essa base com `fitScale`, preservando as coordenadas de tokens, viewport e áreas de fog em telas de tamanhos diferentes. O servidor limita cada dimensão a 1–10.000.

## Persistência

### Aplicação local

- O snapshot completo do `AppStore` é salvo como um único registro IndexedDB (`current_snapshot`) após debounce de 1 s.
- BroadcastChannel replica snapshots entre abas do mesmo navegador.
- Para o snapshot do `AppStore`, localStorage é apenas o caminho de migração do formato antigo. Mapa, preferências e tokens de retomada ainda usam chaves próprias de localStorage.
- Falhas de gravação são registradas, mas não existe confirmação de durabilidade exposta à UI.

### Sessões LAN

Em modo LAN, `server/persistence.mjs` grava todas as sessões em `.data/lan-sessions.json`:

- gravações são serializadas por uma fila de Promises;
- o conteúdo é escrito em arquivo temporário exclusivo, seguido de `sync()` e `rename()` para substituição atômica;
- uma cópia válida anterior é mantida em `.bak` e usada como fallback de leitura;
- diretório e arquivos tentam usar permissões `0700` e `0600`;
- o arquivo é limitado a 64 MiB;
- mutações comuns agendam persistência após 150 ms; encerramento e shutdown aguardam a fila.

Cada sessão serializa no máximo 20 apresentações de palco, 200 eventos e 5.000 `actionId`s, também com limites de bytes para históricos de palco e eventos.

### Modo online

O adaptador Supabase existe, mas sua persistência não é transacional. Ele executa separadamente:

1. upsert da sessão;
2. delete/insert dos participantes;
3. consulta de `action_id` existentes;
4. inserts de eventos em lotes.

Uma falha intermediária pode deixar tabelas parcialmente atualizadas. O modo online não oferece a atomicidade do arquivo LAN e ainda não deve ser descrito como sincronização transacional do domínio local.

## Recursos canônicos de Ordem

Para personagens `ordem-compatible`, a fonte canônica é `character.ordem.resources`:

- `health` → PV;
- `effort` → PE;
- `sanity` → SAN.

Os campos legados `currentHp` e `currentMp` continuam como adapters para componentes e estruturas de combate. Os helpers de `src/domain/models.ts` preferem os valores canônicos de Ordem, aplicam clamp e mantêm os adapters coerentes por `synchronizeCharacterResourceAdapters()`.

A criação guiada deriva máximos em `src/rulesets/ordemCompatible.ts`; criação, edição, ajuste direto, entrada no combate, dano/PE durante combate e encerramento do combate preservam a coerência entre `ordem.resources.health/effort` e `currentHp/currentMp`. Sanidade não possui adapter legado equivalente.

## Recompensas e idempotência

Há duas chaves de idempotência diferentes:

- no domínio local, `RewardEvent.id` impede reaplicação no reducer `REWARDS/GRANT`;
- no realtime, `actionId` impede a duplicação de `event:send` no servidor.

O encerramento automático usa `combat-reward:<combatId>`. A tela pós-batalha também fornece IDs estáveis por combate/cena e regra selecionada. Com o mesmo ID, XP, ouro, itens, histórico e nota não são aplicados novamente.

`grantRewards()` ainda gera um ID novo quando o chamador não fornece `eventId`; nesse caso chamadas distintas são recompensas distintas. Além disso, receber um evento realtime `reward` não aplica automaticamente a mutação no `AppStore`: a recompensa persistente continua sendo concedida pelo fluxo local do Mestre.

## Dados por ruleset

- `rollOrdemCompatible()` implementa `Nd20kh1`, soma bônus, classifica crítico em 20, fumble em 1 com um único dado e sucesso/falha quando há dificuldade.
- `DiceRoller` aceita um `Ruleset` opcional e delega a ele a rolagem, preservando expressão, dados mantidos e resultado semântico.
- `SessionRunner` passa o ruleset somente para campanha Ordem; fora de Ordem mantém o rolador legado de 1–3d6 com soma.
- `LivePlayerPage` usa a camada Ruleset para atributos e rolagens, razão pela qual o fluxo live deve ser considerado end-to-end somente para Ordem enquanto outros engines não forem registrados.

## Domínio preparado, mas sem fluxo completo

- `CharacterParticipation` existe como tipo e coleção em `V1DomainState`, com dados de demonstração, mas não há CRUD/fluxo completo de entrada, saída, adaptação e aprovação persistida.
- `Campaign.entryPolicy` pode ser editado e salvo, porém não é aplicado de ponta a ponta no join/approve do servidor.
- `CharacterVersion` não existe como entidade implementada; não há versionamento ou restauração de ficha adaptada por campanha.
- O modelo principal ainda mantém `Character.campaignId`, portanto a separação “personagem global” versus participação de campanha não está concluída.
- D&D 5e, 3DeT Victory e `custom` continuam futuros na arquitetura `Ruleset`, apesar de campos e construtores legados existentes.

## Referências de implementação

| Arquivo | Papel |
|---|---|
| `src/store/AppStore.tsx` | Estado local, recursos, combate e recompensa |
| `src/domain/models.ts` | Modelo legado e adapters de recursos |
| `src/domain/v1.ts` | Tipos V1 ainda parcialmente integrados |
| `src/realtime/projection.ts` | Projeção inicial do Mestre |
| `src/realtime/LiveSessionContext.tsx` | Cliente WS, reconexão e outbox |
| `src/realtime/mapState.ts` | Persistência/evento local do mapa |
| `server/protocol-validation.mjs` | Validação e projeção por participante |
| `server/lan-server.mjs` | Autoridade da sessão live |
| `server/persistence.mjs` | Persistência LAN/online |
