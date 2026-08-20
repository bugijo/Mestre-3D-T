# Mobile QA — evidências reproduzíveis

Este documento registra somente evidências observadas na validação local atual. Resultados históricos de Firebase, dispositivos físicos, backend público ou iOS não são usados como prova deste lote.

## Evidências executadas

| Comando/verificação | Resultado observado |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | PASS — 47 arquivos, 138 testes |
| `npm run test:coverage` | PASS — linhas 52,34%; statements 49,57%; funções 41,82%; branches 38,59% |
| `npm test -- src/config/env.test.ts` | PASS — 1 arquivo, 3 testes |
| `npm run test:lan` | PASS — aprovação, projeção privada, palco, deduplicação, autorização, concorrência, encerramento e reconexão |
| `npm run test:playwright` | PASS final — 10/10 |
| Build web fresco do `webServer` Playwright | PASS |
| Build Vite web isolado | PASS — manifest e service worker presentes |
| Build Vite `mobile` isolado | PASS — manifest PWA, registro e service worker ausentes |
| `JAVA_HOME=<JDK_21> ./android/gradlew -p android testDebugUnitTest lintDebug --no-daemon` | PASS — unitários e lint |
| `JAVA_HOME=<JDK_21> ./android/gradlew -p android :app:assembleDebugAndroidTest --no-daemon` | PASS — APK de teste instrumentado compilado |
| Parse local de `.github/workflows/test.yml` e `.github/workflows/android-qa.yml` | PASS — YAML válido |
| `git diff --check` | PASS |

Nenhum valor de arquivo de ambiente, token, senha ou credencial foi impresso para produzir estas evidências.

## Evidência da resolução de URL mobile

Arquivo de teste: `src/config/env.test.ts`.

Casos aprovados:

1. Com origem `capacitor://localhost` e API configurada, `apiBaseUrl()` seleciona o backend configurado.
2. `apiUrl('/api/qr')` produz uma URL absoluta apontando para essa API.
3. Sem API explícita no navegador LAN, a origem HTTP atual é preservada.
4. Barras finais são normalizadas sem corromper o esquema nativo.

O componente `src/components/live/LiveSessionHostPanel.tsx` consome o mesmo helper em `/api/lan-info`, `/api/qr` e na base do link de entrada.

Limite: não houve escaneamento de QR, abertura do link por segundo aparelho ou chamada a backend público.

## Evidência Playwright

Configuração: `playwright.config.ts`.

| Projeto | Perfil | Testes | Resultado |
|---|---|---:|---|
| `chromium-desktop` | Desktop Chrome | 5 | PASS |
| `chromium-mobile` | Pixel 5 emulado pelo Chromium | 5 | PASS |
| **Total** | — | **10** | **PASS** |

Casos em `tests/security.spec.ts`:

| Caso | Assertiva principal |
|---|---|
| Headers de segurança | Valores concretos de CSP, `nosniff`, referrer e permissões |
| Storage local | Chaves/tokens sensíveis conhecidos não estão presentes; valores não são registrados em log |
| QR arbitrário | Resposta 2xx, `image/png`, `no-store` e assinatura PNG correta |
| WebSocket | Evento `open` real em `/ws`, com timeout explícito |
| Sessão inexistente | Código de oito caracteres válido no protocolo é rejeitado como sessão não encontrada |

A primeira tentativa usou um código inválido no próprio formato e terminou em 8/10. O caso foi corrigido para distinguir validação sintática de sessão inexistente; a execução final terminou em 10/10.

O `webServer` executa `npm run build && npm run serve:lan`, com `reuseExistingServer: false`, garantindo build fresco para a suíte.

## Evidência PWA/Capacitor

Fontes: `index.html` e `vite.config.ts`.

### Build web

Artefatos observados:

- `manifest.webmanifest` com `lang: pt-BR`;
- ícones `192x192`, `512x512` e `512x512 maskable`;
- `registerSW.js`;
- `sw.js` e arquivo Workbox.

### Build mobile

No output gerado com `mode=mobile` não foram encontrados:

- `manifest.webmanifest`;
- `registerSW.js`;
- `sw.js`;
- artefato Workbox.

Isso comprova a diferença entre os bundles gerados. Não comprova instalação PWA, atualização offline ou comportamento dentro de um WebView físico.

Os PNGs do repositório foram inspecionados localmente:

| Arquivo | Dimensão/formato |
|---|---|
| `public/dossier-mark-192.png` | PNG RGB 192×192 |
| `public/dossier-mark-512.png` | PNG RGB 512×512 |
| `public/dossier-mark-maskable-512.png` | PNG RGB 512×512 |

## Evidência Android

### Unidade e lint

O comando conjunto `testDebugUnitTest lintDebug` terminou com `BUILD SUCCESSFUL`.

- `AppConfigurationTest` usa o package correto e valida o `BuildConfig` do alpha instalável.
- `lintDebug` não reportou novo problema no módulo da aplicação.
- O Capacitor mantém seu próprio baseline no pacote de dependência; isso não foi alterado.

### Teste instrumentado

`AppContextInstrumentedTest` foi compilado e empacotado com sucesso por `:app:assembleDebugAndroidTest`. Ele valida que o contexto alvo usa `com.bugijo.rpgalpha`.

**Não houve execução em emulador ou aparelho.** Compilar o APK de teste não demonstra que o teste passou em runtime.

### Falha do agregador

O comando agregado `assembleDebugAndroidTest`, aplicado a todos os subprojetos, falhou em `:capacitor-cordova-android-plugins:checkDebugAndroidTestDuplicateClasses` por versões Kotlin conflitantes:

- `kotlin-stdlib` 1.8.22;
- `kotlin-stdlib-jdk7` 1.6.21;
- `kotlin-stdlib-jdk8` 1.6.21.

A tarefa qualificada da aplicação passou. O conflito permanece como dívida de build para quem precisar montar testes instrumentados de todos os subprojetos.

## CI: configuração versus execução

Foi comprovado apenas que os workflows são YAML válido e contêm os gates previstos.

- CI web: typecheck, cobertura, build e LAN.
- CI Android: build mobile, sync, unitários, lint e APK.
- Firebase: condicionado a disparo manual e segredo configurado.

**Os workflows não foram executados nesta validação.** Não há evidência nova de GitHub Actions, Firebase ou Test Lab registrada aqui.

## Não executado

- instalação/launch do APK em Android físico;
- execução de `androidTest` em emulador ou aparelho;
- Firebase Test Lab, Robo Test ou App Testing Agent;
- fluxo LAN entre aparelhos reais;
- integração com backend online real;
- autenticação online real;
- iOS Simulator;
- iPhone/iPad físico;
- instalação/atualização offline da PWA;
- Firefox ou WebKit;

Esses itens devem permanecer como `PENDENTE / NÃO EXECUTADO` até existirem logs ou artefatos verificáveis de uma nova execução.
