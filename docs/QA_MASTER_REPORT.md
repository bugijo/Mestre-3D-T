# QA Master Report — auditoria final local

## Escopo e veredicto

Auditoria executada sobre `origin/mobile-alpha` (`ee1c69cff9d97c7e80570659876cd53cfee5da9a`) na branch local `sol/final-technical-audit`.

**Resultado:** gates automatizados locais aprovados; início de playtest físico LAN autorizado de forma condicionada. Release Android/iOS e modo ONLINE não estão aprovados porque não foram exercitados nos ambientes correspondentes.

## Falhas críticas encontradas e corrigidas

| Severidade | Problema | Evidência de regressão |
|---|---|---|
| BLOCKER | Origin do IP LAN real era rejeitado enquanto o smoke omitira Origin | Handshake com Origin/Host real no security smoke |
| CRITICAL | Socket podia trocar de sessão sem sair da anterior e receber dados como Mestre | Cenário cross-session adversarial |
| CRITICAL | Request com encoding inválido/diretório podia derrubar Node | Requests reais e health após ataque |
| HIGH | Traversal por prefixo de `dist` | Caminho codificado recusado |
| CRITICAL externo | Snapshot Supabase legado com RLS anônimo | Sync frontend bloqueado + SQL de ownership; migração externa pendente |
| HIGH | Projeção transmitia personagem/combat/mapa além do necessário | Asserções de bytes/objetos recebidos por três jogadores |
| HIGH | Persistência podia sobrepor/truncar sessão | Escritas serializadas, backup, corrupção/restart e arquivo de teste isolado |
| HIGH | Ownership online se perdia após restart | `masterUserId` persistido e validado |
| HIGH | Sessão encerrada continuava mutável | Mensagens posteriores negadas |

## Testes finais

| Gate | Resultado |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | PASS — 47 arquivos, 138 testes |
| `npm run test:regression` | Mesmo comando de `npm test`; não duplicado |
| `npm run test:coverage` | PASS — baseline global 52,34% linhas |
| `npm run test:security` | PASS — 3 arquivos, 11 testes |
| `npm run test:lan` | PASS — funcional + adversarial |
| `node server/playtest-e2e.mjs` | PASS — 20 etapas, 78 asserções |
| `npm run test:playwright` | PASS — 10/10 |
| `npm run test:performance` | PASS — 3/3 |
| `npm run test:load` | PASS — 10 mesas/50 jogadores simulados no AppStore |
| `npm run test:degraded` | PASS — desktop/mobile emulados |
| `npm run build` | PASS — PWA gerada |
| `npm run build:mobile` | PASS — sem service worker PWA |
| `npx cap sync android` | PASS |
| Gradle assemble/unit/lint | PASS — 141 tarefas |

Playwright usa build fresco e servidor próprio com `reuseExistingServer: false`. O perfil móvel é Pixel 5 emulado pelo Chromium, não Android físico.

## O que o harness 1M+3J prova

- join e três aprovações;
- associação e isolamento de personagem/recursos;
- palco público, NPC e segredo direcionado;
- reconnect durante mudança de cena;
- canvas/mapa/fog e ocultação de tokens;
- combate com HP/condições próprios e dados de terceiros removidos;
- rolagem pública e privada;
- fim de combate e volta narrativa;
- recompensa por actionId, duplicate ACK, resume e persistência sem duplicação;
- encerramento recebido pelos três clientes.

Ele testa o protocolo Node/WebSocket, não a interação visual em aparelhos reais.

## Dependências

- Atualizações sem major removeram 2 critical, 3 high e vários moderates do audit inicial.
- Estado final completo: 1 high + 6 moderates, concentrados em Vite dev, React Router e Capacitor CLI/transitivos.
- Estado final de produção: 2 moderates de React Router.
- Major upgrades automáticos foram evitados; exigem migração e regressão próprias.

## Não executado

- Firebase/Test Lab/App Testing Agent;
- APK em dispositivo/emulador;
- iOS Simulator/dispositivo;
- PWA instalada/offline em aparelho;
- Firefox/WebKit;
- Supabase/backend online real;
- harness online 1 Mestre + 4 jogadores;
- rede doméstica, perda real de Wi-Fi, TV/projetor e áudio físico.

## Critério para o próximo gate

Executar `docs/PLAYTEST_GUIDE.md` em uma mesa real e registrar falhas por dispositivo/rede. Só depois atualizar “playtest físico” para PASS.
