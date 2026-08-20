# Mobile QA — resultado automatizado atual

## Status

A implementação possui evidência automatizada local para TypeScript, resolução de URLs no Capacitor, servidor LAN, Playwright em Chromium, builds web/mobile e tarefas Android de unidade/lint.

Isso **não equivale a uma aprovação física de release mobile**. Instalação e execução em aparelho/emulador, Firebase Test Lab, iOS e integração com um backend online real não foram executadas nesta validação e permanecem pendentes.

## Resultados comprovados

| Área | Evidência executada | Resultado | Limite da evidência |
|---|---|---|---|
| TypeScript | `npm run typecheck` | PASS | Compilação estática, sem execução física |
| Suíte Vitest completa | `npm test` | PASS — 47 arquivos, 138 testes | Inclui testes unitários e de integração em ambiente local |
| Cobertura integral elegível | `npm run test:coverage` | PASS — linhas 52,34%; statements 49,57%; funções 41,82%; branches 38,59% | Thresholds: 50/47/40/35; não substitui testes físicos |
| URL da API no Capacitor | `npm test -- src/config/env.test.ts` | PASS — 3/3 | Simula `capacitor://localhost`; não abre um WebView nativo |
| LAN/realtime | `npm run test:lan` | PASS | Harness Node local; não usa celulares ou roteador físico |
| Browser desktop | Playwright `chromium-desktop` | PASS — 5/5 | Chromium local |
| Browser mobile | Playwright `chromium-mobile` com perfil Pixel 5 | PASS — 5/5 | Emulação de viewport/dispositivo no Chromium, não Android físico |
| Build web/PWA | Build web fresco iniciado pelo Playwright | PASS | Gera manifest, registro e service worker |
| Bundle Capacitor | Build Vite em modo `mobile` e inspeção dos artefatos | PASS | Sem manifest PWA, `registerSW.js` ou `sw.js` |
| Android unitário | `:app:testDebugUnitTest` | PASS | JVM local com JDK 21 |
| Android lint | `lintDebug` | PASS | Sem novos achados no módulo da aplicação |
| Android instrumentado | `:app:assembleDebugAndroidTest` | PASS | Teste compilado/empacotado, mas não executado |
| Workflows alterados | Parse YAML local | PASS | GitHub Actions não foi executado nesta validação |

Playwright executou 10 testes no total. As verificações cobrem:

- headers CSP, `X-Content-Type-Options`, `Referrer-Policy` e `Permissions-Policy`;
- ausência de chaves/tokens sensíveis conhecidos no `localStorage`, sem imprimir seu conteúdo;
- endpoint de QR retornando PNG, assinatura binária correta e `Cache-Control: no-store`;
- abertura efetiva de conexão WebSocket em `/ws`;
- rejeição de código de sessão bem-formado, porém inexistente;
- os mesmos cinco cenários em Chromium desktop e no perfil móvel Pixel 5.

## Mudanças verificadas

### API, QR e Capacitor

- `src/config/env.ts` centraliza `apiBaseUrl()`, `apiUrl()` e a detecção de API remota.
- Uma URL configurada prevalece sobre a origem local do WebView, inclusive com origem `capacitor://localhost`.
- `LiveSessionHostPanel` usa a base da API para `/api/lan-info` e `/api/qr` e usa a base remota no endereço de entrada quando aplicável.
- A presença de `VITE_API_URL` e `VITE_WS_URL` no arquivo de ambiente mobile foi confirmada sem ler ou registrar seus valores.

O teste unitário comprova a construção da URL absoluta. O escaneamento real do QR e a abertura do link em outro aparelho continuam pendentes.

### PWA e acessibilidade

- Documento e manifest usam `pt-BR`.
- O viewport não bloqueia zoom e inclui `viewport-fit=cover`.
- Existem ícones PNG 192×192, 512×512 e 512×512 maskable derivados do SVG existente.
- O build web mantém PWA/service worker.
- O modo `mobile` não registra service worker, evitando cache PWA duplicado dentro do Capacitor.

### Android

- Testes Java usam o package `com.bugijo.rpgalpha`.
- O teste unitário valida `APPLICATION_ID`, versão e variante debug via `BuildConfig`.
- O teste instrumentado valida o package do contexto alvo.
- `allowBackup` e `fullBackupContent` estão desativados.
- O `FileProvider` expõe apenas o cache privado configurado, sem `external-path` amplo.
- Arquivos de keystore são ignorados pelo Git.

### CI gratuita

- O workflow geral contém typecheck, cobertura, build e smoke LAN.
- O workflow Android contém unitários e lint antes do APK.
- Passos do Firebase exigem `workflow_dispatch` e segredo configurado; não rodam automaticamente em push/PR.
- Nenhum workflow iOS foi modificado.

Essas afirmações descrevem a configuração versionada. Os workflows não foram disparados durante esta validação.

## Pendências obrigatórias

| Validação | Status |
|---|---|
| Instalar e abrir o APK em Android físico | PENDENTE / NÃO EXECUTADO |
| Executar o `androidTest` em emulador ou aparelho | PENDENTE / NÃO EXECUTADO |
| Testar QR e entrada LAN com aparelhos reais | PENDENTE / NÃO EXECUTADO |
| Testar reconexão sob perda real de Wi-Fi | PENDENTE / NÃO EXECUTADO |
| Firebase Test Lab/Robo/App Testing Agent | PENDENTE / NÃO EXECUTADO |
| Backend online real, autenticação e WebSocket público | PENDENTE / NÃO EXECUTADO |
| Build/launch em simulador iOS | PENDENTE / NÃO EXECUTADO |
| Instalação e uso em iPhone/iPad físico | PENDENTE / NÃO EXECUTADO |
| PWA instalada e atualização/offline em aparelho real | PENDENTE / NÃO EXECUTADO |
| Firefox e WebKit | PENDENTE / NÃO EXECUTADO nesta suíte Playwright |

## Risco Android conhecido

`./android/gradlew -p android assembleDebugAndroidTest` sem qualificar o módulo falhou no subprojeto `capacitor-cordova-android-plugins` por classes Kotlin duplicadas entre `kotlin-stdlib` 1.8.22 e artefatos `kotlin-stdlib-jdk7/jdk8` 1.6.21.

A tarefa da aplicação `:app:assembleDebugAndroidTest` passou. O conflito agregado deve ser resolvido antes de adotar a tarefa global como gate de CI.

## Veredicto

**Automação local do lote: aprovada. Release mobile em dispositivos reais: pendente.**

Não houve execução de Firebase, cloud, serviço pago, backend público ou dispositivo físico nesta validação.
