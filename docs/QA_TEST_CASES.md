# Matriz de casos de teste QA — mobile

Esta matriz separa resultados efetivamente executados nesta validação de casos ainda pendentes. Ela não reaproveita como prova afirmações históricas de cloud, dispositivos ou backend público.

## Legenda

- `PASS`: executado nesta validação e aprovado.
- `FAIL`: executado nesta validação e reprovado.
- `PENDING`: não executado; nenhuma conclusão funcional deve ser inferida.
- `PARTIAL`: parte automatizada comprovada, mas falta validação de runtime/dispositivo.

## 1. API, QR e Capacitor

| ID | Caso | Evidência | Status |
|---|---|---|---|
| MOB-URL-001 | API configurada prevalece sobre `capacitor://localhost` | `src/config/env.test.ts` | PASS |
| MOB-URL-002 | Browser LAN sem API explícita usa a origem atual | `src/config/env.test.ts` | PASS |
| MOB-URL-003 | Base remove barra final sem corromper esquema nativo | `src/config/env.test.ts` | PASS |
| MOB-QR-001 | URL de `/api/qr` é construída sobre a base absoluta da API | Helper unitário + uso em `LiveSessionHostPanel.tsx` | PASS |
| MOB-QR-002 | Endpoint trata texto arbitrário como PNG inerte e não cacheável | `tests/security.spec.ts`, desktop e Pixel 5 | PASS |
| MOB-QR-003 | QR é lido e abre a sessão em um segundo aparelho | Nenhuma execução física | PENDING |
| MOB-LAN-001 | Smoke LAN valida aprovação, privacidade, deduplicação, concorrência e reconexão | `npm run test:lan` | PASS |
| MOB-LAN-002 | Mesa funciona entre Mestre e jogadores em aparelhos no mesmo Wi-Fi | Nenhuma execução física | PENDING |
| MOB-LAN-003 | Reconexão funciona após perda real de Wi-Fi | Nenhuma execução física | PENDING |
| MOB-ONLINE-001 | Aplicativo conecta, autentica e joga contra backend público | Nenhuma execução online real nesta validação | PENDING |

## 2. Browser e segurança

| ID | Caso | Evidência | Status |
|---|---|---|---|
| WEB-SEC-001 | Documento retorna headers de segurança esperados | Playwright Chromium desktop + Pixel 5 | PASS |
| WEB-SEC-002 | Storage inicial não expõe tokens/chaves sensíveis conhecidos | Playwright, sem logar valores | PASS |
| WEB-SEC-003 | WebSocket `/ws` chega ao estado `open` | Playwright Chromium desktop + Pixel 5 | PASS |
| WEB-SEC-004 | Código de sessão válido no formato, mas inexistente, é rejeitado | Playwright Chromium desktop + Pixel 5 | PASS |
| WEB-COMP-001 | Cinco cenários passam em Chromium desktop | `npm run test:playwright` — 5/5 | PASS |
| WEB-COMP-002 | Cinco cenários passam em perfil Pixel 5 | `npm run test:playwright` — 5/5 | PASS |
| WEB-COMP-003 | Mesmos cenários passam em Firefox | Não configurado/executado nesta suíte | PENDING |
| WEB-COMP-004 | Mesmos cenários passam em WebKit | Não configurado/executado nesta suíte | PENDING |

O perfil Pixel 5 do Playwright é emulação no Chromium. Ele não constitui teste de Android, Chrome móvel físico ou WebView Capacitor.

## 3. PWA e acessibilidade

| ID | Caso | Evidência | Status |
|---|---|---|---|
| PWA-001 | Build web gera manifest e service worker | Inspeção do build web | PASS |
| PWA-002 | Manifest web usa `pt-BR` e ícones 192/512/maskable | Inspeção do manifest gerado | PASS |
| PWA-003 | Build `mobile` não gera manifest, registro ou service worker | Inspeção do bundle mobile | PASS |
| A11Y-001 | Viewport permite zoom e usa `viewport-fit=cover` | Inspeção de `index.html` e build | PASS |
| A11Y-002 | Documento usa `lang="pt-BR"` | Inspeção de `index.html` | PASS |
| PWA-004 | Instalação, atualização e modo offline funcionam em aparelho real | Não executado | PENDING |
| A11Y-003 | Leitor de tela, teclado externo, contraste e zoom são validados manualmente | Não executado | PENDING |

## 4. Android

| ID | Caso | Evidência | Status |
|---|---|---|---|
| AND-UNIT-001 | `BuildConfig` possui application ID, versão e variante esperados | `:app:testDebugUnitTest` | PASS |
| AND-LINT-001 | Módulo Android não introduz novos achados de lint | `lintDebug` | PASS |
| AND-TEST-001 | `androidTest` usa o package correto e compila | `:app:assembleDebugAndroidTest` | PASS |
| AND-TEST-002 | `androidTest` executa em emulador | Não executado | PENDING |
| AND-TEST-003 | `androidTest` executa em aparelho físico | Não executado | PENDING |
| AND-SEC-001 | Backup da aplicação está desativado | Revisão de `AndroidManifest.xml` + lint | PASS |
| AND-SEC-002 | `FileProvider` não expõe armazenamento externo amplo | Revisão de `file_paths.xml` + lint | PASS |
| AND-INSTALL-001 | APK instala e abre sem crash/ANR | Não executado em dispositivo | PENDING |
| AND-UX-001 | Teclado, scroll, back, safe area e rotação funcionam no WebView | Não executado em dispositivo | PENDING |
| AND-FIREBASE-001 | Firebase Test Lab/Robo executa o APK atual | Não executado; workflow é manual | PENDING |

### Falha conhecida fora do módulo da aplicação

| ID | Caso | Evidência | Status |
|---|---|---|---|
| AND-BUILD-AGG-001 | Montar `androidTest` de todos os subprojetos com a tarefa agregada | Falha de classes Kotlin duplicadas no `capacitor-cordova-android-plugins` | FAIL |

A tarefa específica `:app:assembleDebugAndroidTest` passa. A falha agregada não deve ser registrada como execução do teste instrumentado; ela ocorre durante resolução/empacotamento do subprojeto de plugins.

## 5. iOS

| ID | Caso | Evidência | Status |
|---|---|---|---|
| IOS-BUILD-001 | Projeto compila para iOS Simulator | Não executado nesta validação | PENDING |
| IOS-SIM-001 | Aplicativo instala e abre no iOS Simulator | Não executado nesta validação | PENDING |
| IOS-DEVICE-001 | Aplicativo instala e funciona em iPhone/iPad físico | Não executado | PENDING |
| IOS-NET-001 | QR, API e WebSocket funcionam no runtime iOS | Não executado | PENDING |

## 6. CI e regressão

| ID | Caso | Evidência | Status |
|---|---|---|---|
| CI-CONFIG-001 | Workflows web e Android possuem YAML válido | Parse local | PASS |
| CI-WEB-001 | Workflow executa typecheck, cobertura, build e LAN no GitHub | Configuração revisada; workflow não disparado | PENDING |
| CI-ANDROID-001 | Workflow executa unitários, lint e gera APK no GitHub | Configuração revisada; workflow não disparado | PENDING |
| CI-FIREBASE-001 | Firebase só roda manualmente e com segredo configurado | Revisão estática do workflow | PASS |
| REG-UNIT-001 | Teste focado do helper mobile | 3/3 | PASS |
| REG-FULL-001 | Suíte Vitest completa após integração dos lotes | `npm test` — 47 arquivos, 138 testes | PASS |
| REG-COV-001 | Thresholds de cobertura passam após integração | `npm run test:coverage` — 52,34/49,57/41,82/38,59% | PASS |

## Critério de saída

Os testes automatizados deste lote estão aprovados, mas o mobile não deve ser classificado como validado em aparelhos reais até, no mínimo:

1. executar `androidTest` em emulador ou aparelho;
2. instalar e abrir o APK em Android físico;
3. validar QR/LAN/reconexão entre aparelhos reais;
4. validar o backend online real separadamente, caso faça parte do release;
5. compilar e executar iOS em simulador e, depois, em dispositivo físico;
6. manter a suíte completa e a cobertura como gates em cada nova integração.
