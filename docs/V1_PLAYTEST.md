# V1 Playtest — estado atual das evidências

## Leitura correta deste relatório

As evidências automatizadas atuais passaram nos itens descritos abaixo. Elas usam processos locais, navegadores automatizados e clientes WebSocket simulados.

Elas **não comprovam uma mesa física**, um backend público, Android/iOS em runtime ou comportamento em uma rede doméstica real. Esses cenários permanecem separados e pendentes.

## 1. Automação executada

| Área | Comando/evidência | Resultado atual | Escopo real |
|---|---|---|---|
| TypeScript | `npm run typecheck` | PASS | Verificação estática |
| Vitest | `npm test` | PASS — 47 arquivos, 138 testes | jsdom/Node local |
| Cobertura global | `npm run test:coverage` | PASS — thresholds atuais | Métricas detalhadas abaixo |
| Segurança unitária | `npm run test:security` | PASS — 3 arquivos, 11 testes | Admin, criptografia e integridade local |
| LAN smoke | `npm run test:lan` | PASS | Smoke funcional e smoke de segurança locais |
| Mesa 1M+3J | `node server/playtest-e2e.mjs` | PASS — 20 etapas, 78 asserções | Quatro clientes WebSocket simulados |
| Playwright | `npm run test:playwright` | PASS — 10/10 | 5 desktop + 5 Pixel 5 emulado |
| Carga | `npm run test:load` | PASS — 1/1 | Simulação local de carga |
| Performance | `npm run test:performance` | PASS — 3/3 | Benchmarks automatizados locais |
| Modo degradado | `npm run test:degraded` | PASS | Simulação automatizada local |
| Build web | `npm run build` | PASS | Bundle web/PWA gerado |
| Build mobile | `npm run build:mobile` | PASS | Bundle Capacitor gerado sem service worker PWA |
| Android unitário/lint | Gradle `testDebugUnitTest` + `lintDebug` | PASS | JVM/lint; não instala APK |
| Android instrumentado | Gradle `:app:assembleDebugAndroidTest` | PASS na compilação | APK de teste compilado, não executado |

### Cobertura global medida

| Métrica | Cobertura |
|---|---:|
| Lines | 52.34% |
| Statements | 49.57% |
| Functions | 41.82% |
| Branches | 38.59% |

As métricas estão acima dos thresholds atualmente configurados, mas ainda mostram áreas relevantes sem cobertura. Aprovação do gate não significa cobertura funcional completa.

## 2. Mesa automatizada 1M+3J

O harness `server/playtest-e2e.mjs` terminou com **20 etapas, 78 asserções e 0 falhas**.

Ele comprovou, no protocolo local:

1. conexão e criação da sessão pelo Mestre;
2. geração de URL e QR;
3. entrada e aprovação de três jogadores;
4. projeção individual de personagem;
5. cena e NPC públicos;
6. segredo somente para o alvo;
7. troca de cena durante desconexão e retomada correta;
8. mapa, canvas, fog e tokens projetados;
9. combate sem vazar HP/condições de terceiros;
10. rolagens pública e privada com audiência correta;
11. encerramento do combate;
12. recompensa deduplicada por `actionId`;
13. reconexão preservando exatamente uma recompensa;
14. encerramento e persistência da sessão.

Esse resultado é automação de protocolo. Não houve quatro pessoas operando quatro aparelhos, câmera lendo QR, Wi-Fi sendo interrompido fisicamente ou áudio tocando em celulares.

## 3. Playwright desktop/mobile

| Projeto | Casos | Resultado |
|---|---:|---|
| `chromium-desktop` | 5 | PASS |
| `chromium-mobile` — perfil Pixel 5 | 5 | PASS |
| **Total** | **10** | **PASS** |

Os casos verificam headers de segurança, ausência de material sensível conhecido no storage inicial, QR PNG não cacheável, abertura WebSocket efetiva e rejeição de sessão inexistente.

O perfil Pixel 5 é emulação no Chromium. Não é Chrome Android físico nem WebView Capacitor.

## 4. Build web, mobile e Android

### Web/PWA

- build web: PASS;
- manifest em `pt-BR`: presente;
- ícones 192, 512 e maskable: presentes;
- service worker: presente no build web.

### Capacitor/mobile

- build mobile: PASS;
- service worker, registro Workbox e manifest PWA: ausentes no bundle mobile;
- URL absoluta de QR/API sob origem Capacitor: coberta por teste unitário.

O bundle não foi instalado ou aberto em aparelho nesta execução.

### Android/Gradle

- unitários do módulo: PASS;
- `lintDebug`: PASS;
- `androidTest`: compilado por `:app:assembleDebugAndroidTest`;
- execução do `androidTest` em emulador/aparelho: NÃO EXECUTADA.

Compilação não equivale a instalação, launch, ausência de crash/ANR ou aprovação de UX física.

## 5. Testes físicos pendentes

O roteiro objetivo está em `docs/PLAYTEST_GUIDE.md`.

| Cenário | Status atual |
|---|---|
| 1 Mestre no computador + 3 jogadores em celulares | PENDENTE / NÃO EXECUTADO |
| Leitura real do QR e abertura do endereço LAN | PENDENTE / NÃO EXECUTADO |
| Aprovação e isolamento de três personagens em aparelhos | PENDENTE / NÃO EXECUTADO |
| Palco, NPC e segredo em quatro telas | PENDENTE / NÃO EXECUTADO |
| Mapa, fog, zoom/pan e tokens em celulares | PENDENTE / NÃO EXECUTADO |
| Combate, iniciativa, dados e recompensa | PENDENTE / NÃO EXECUTADO |
| Queda real de Wi-Fi e reconexão | PENDENTE / NÃO EXECUTADO |
| Restart do servidor e restauração do estado | PENDENTE / NÃO EXECUTADO |
| Feedback persistido | PENDENTE / NÃO EXECUTADO |
| Áudio em navegadores móveis | PENDENTE / NÃO EXECUTADO |
| Instalação/launch do APK Android físico | PENDENTE / NÃO EXECUTADO |
| Execução instrumentada em emulador Android | PENDENTE / NÃO EXECUTADO |
| Execução instrumentada em Android físico | PENDENTE / NÃO EXECUTADO |

## 6. Online e cloud

| Cenário | Status atual |
|---|---|
| **Mesa online 1 Mestre + 4 jogadores** | **NÃO EXECUTADO** |
| Backend público real e WebSocket público | PENDENTE / NÃO EXECUTADO |
| Login/signup real contra serviço online | PENDENTE / NÃO EXECUTADO |
| Firebase Test Lab/Robo/App Testing Agent | PENDENTE / NÃO EXECUTADO |

Não há evidência atual para classificar 1M+4J online como PASS. O resultado automatizado 1M+3J é LAN/local e não pode ser usado como substituto.

## 7. iOS pendente

| Cenário | Status atual |
|---|---|
| Build para iOS Simulator | PENDENTE / NÃO EXECUTADO |
| Instalação e launch no iOS Simulator | PENDENTE / NÃO EXECUTADO |
| Instalação em iPhone/iPad físico | PENDENTE / NÃO EXECUTADO |
| QR/API/WebSocket no runtime iOS | PENDENTE / NÃO EXECUTADO |

## 8. Critério para promover a V1

O estado atual permite afirmar que **a automação local passou**. Ainda não permite afirmar que a V1 foi validada por uma mesa real.

Antes dessa promoção, é necessário:

1. concluir o checklist físico 1M+3J;
2. testar QR, privacidade, mapa/fog/tokens, combate, dados, recompensa, reconexão, restart, feedback e áudio em aparelhos;
3. executar e registrar Android em runtime;
4. validar iOS separadamente;
5. executar 1M+4J online se o modo online fizer parte do release;
6. registrar falhas e repetir somente os cenários afetados após correção.

## Resumo

- Automação local: PASS nos resultados listados.
- Cobertura global: 52.34% lines / 49.57% statements / 41.82% functions / 38.59% branches.
- Playtest automatizado local: 1M+3J, 20 etapas, 78 asserções.
- Playwright: 10/10 em Chromium desktop e Pixel 5 emulado.
- Mesa física 1M+3J: PENDENTE.
- Mesa online 1M+4J: NÃO EXECUTADO.
- Android em runtime: PENDENTE.
- iOS simulator/físico: PENDENTE.
