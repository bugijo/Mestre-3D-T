# Dungeon Keeper — Mesa Presencial

Plataforma React/TypeScript para preparar e conduzir RPG presencial. A V1 usa o ruleset original `ordem-compatible`, mantém dados locais em IndexedDB/PWA e oferece uma mesa LAN autoritativa por WebSocket.

## Estado da V1

O código está aprovado nos gates automatizados locais e pronto para iniciar o playtest físico controlado. Isso ainda não significa release mobile aprovado: Android/iOS em aparelhos reais, Wi-Fi doméstico, áudio físico e backend online continuam pendentes.

O fluxo automatizado cobre:

- criação e retomada de sessão pelo Mestre;
- entrada por código/QR, aprovação e associação de personagem;
- projeção isolada por jogador, palco público/privado e reconexão;
- mapa responsivo com tokens, grid e fog filtrado no servidor;
- combate, rolagens públicas/privadas e recompensa idempotente;
- encerramento terminal e persistência LAN com escrita atômica/backup;
- PWA web e bundle Capacitor sem service worker concorrente.

Somente `ordem-compatible` está registrado e validado de ponta a ponta. D&D 5e, 3DeT Victory e rulesets customizados são extensões futuras, não sistemas prontos.

## Stack

- React 18, TypeScript e Vite
- Tailwind CSS
- IndexedDB e PWA
- Node HTTP/WebSocket para LAN ou modo online
- Capacitor Android/iOS
- Vitest e Playwright
- Supabase opcional no servidor online

## Instalação

```bash
npm ci
```

Desenvolvimento local do frontend:

```bash
npm run dev
```

## Playtest presencial seguro

Na raiz de `app/`, execute:

```bash
npm run playtest:lan
```

Esse comando faz um build fresco e inicia o servidor próprio em modo de produção. Abra a URL do Mestre exibida no terminal, inicie a sessão e use o endereço/QR mostrado para os jogadores na mesma rede.

`npm run dev:lan` usa o middleware de desenvolvimento do Vite. Reserve-o para desenvolvimento em rede confiável; não o exponha em Wi-Fi público ou compartilhado.

O transporte LAN é HTTP/WS, sem TLS. Código, aprovação e tokens de retomada são adequados ao modelo de uma rede doméstica confiável, não à Internet.

Consulte [docs/PLAYTEST_GUIDE.md](docs/PLAYTEST_GUIDE.md) antes da primeira mesa física.

## Comandos de qualidade

```bash
npm run typecheck
npm test
npm run test:coverage
npm run test:security
npm run test:lan
node server/playtest-e2e.mjs
npm run test:performance
npm run test:load
npm run test:degraded
npm run test:playwright
npm run build
npm run build:mobile
npx cap sync android
```

`npm test` e `npm run test:regression` são atualmente o mesmo comando; uma única execução limpa cobre ambos.

Android via CLI requer JDK 21 e SDK configurados. O gate usado é:

```bash
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug --no-daemon
```

O teste instrumentado pode ser compilado com `:app:assembleDebugAndroidTest`, mas só é executado com emulador/aparelho.

## Persistência e segurança

- O snapshot principal é local-first.
- A persistência de sessão LAN usa arquivo configurável, fila serializada, arquivo temporário, `fsync`, rename e backup.
- O servidor valida mensagens em runtime, limita payload/rate, valida Origin/Host e filtra dados privados antes da transmissão.
- O sync remoto legado de snapshots/cofre está desativado no frontend até existir autenticação por usuário e RLS com `owner_id` no banco já implantado.
- `QUICK_SETUP.sql` contém a direção de migração; aplicar SQL em um projeto externo é uma ação operacional e não foi feita por esta auditoria.
- Nunca trate slot, código de sessão ou token em `localStorage` como segredo apropriado para uma implantação pública.

## Modo online

O servidor possui caminho ONLINE com Supabase Auth/persistência, mas não foi exercitado contra um backend real neste ciclo. Antes de uso público, ainda são necessários:

- schema/migrações compatíveis e RLS aplicadas externamente;
- transação/RPC para sessão, participantes e eventos;
- restrição única de `actionId` no banco;
- refresh/reauth do access token;
- teste 1 Mestre + 4 jogadores em ambiente isolado.

Não use os resultados LAN como prova do modo online.

## Estrutura principal

- `src/domain/`: modelos e entidades de domínio
- `src/rulesets/`: contrato e implementação do ruleset V1
- `src/store/`: estado local e persistência do aplicativo
- `src/realtime/`: cliente, protocolo e projeção ao vivo
- `server/`: servidor LAN/ONLINE, validação e harnesses
- `android/` e `ios/`: projetos Capacitor existentes
- `docs/`: arquitetura, auditoria, QA e roteiro de playtest

## Limites conhecidos

- `AppStore` ainda é grande e deve ser decomposto por domínio após o playtest.
- `session:state`, palco e encerramento não possuem ACK transacional; eventos de jogador possuem outbox/ACK em memória.
- `CharacterVersion` e o fluxo completo de participação/adaptação entre campanhas ainda não existem.
- Chat e quadro legados são locais entre abas do mesmo navegador e agora aparecem rotulados como tal.
- A cobertura global é uma linha de base, não cobertura exaustiva de UI: 52,34% das linhas no último gate.

Leia [docs/V1_AUDIT.md](docs/V1_AUDIT.md), [docs/V1_ARCHITECTURE.md](docs/V1_ARCHITECTURE.md) e [docs/V1_TODO.md](docs/V1_TODO.md) para o estado técnico atual.
