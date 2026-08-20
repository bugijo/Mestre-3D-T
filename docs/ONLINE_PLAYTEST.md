# Playtest online

**Ciclo:** 2026-08-19

**Status atual:** **NÃO EXECUTADO**

O modo online não foi conectado a um backend Supabase real neste ciclo. Portanto, este documento não marca como PASS criação de sessão, persistência, reconexão, concorrência, audiência privada ou encerramento online.

Resultados históricos de uma URL ou sessão anterior não foram reexecutados e não constituem evidência atual. Qualquer marcação de sucesso anterior deve ser tratada apenas como registro histórico externo, não como validação desta versão do código.

## Por que não foi executado

O playtest online exige, em ambiente autorizado:

- backend Supabase acessível;
- schema/migrations compatíveis com `live_sessions`, `session_participants` e `session_events`, incluindo ownership do Mestre;
- credenciais de servidor e contas de teste válidas;
- frontend publicado sob HTTPS/WSS com `PUBLIC_APP_URL` e origens exatas configuradas;
- autorização para criar, inspecionar e remover dados de teste.

Valores de credenciais, access tokens e service-role keys não devem ser incluídos neste arquivo, em comandos versionados ou em logs.

## O que foi validado localmente

Somente o caminho LAN/local foi executado neste ciclo:

- `npm run test:lan`: PASS;
- `node server/playtest-e2e.mjs`: 20 etapas, 78 asserções, 0 falhas;
- typecheck e checagens sintáticas: PASS.

Esses resultados exercitam o protocolo compartilhado, mas não comprovam persistência, autenticação, atomicidade ou comportamento operacional do Supabase.

## Riscos online conhecidos antes do playtest

### Persistência de participantes não transacional

O snapshot online remove os registros de `session_participants` e depois insere os participantes atuais. Uma falha intermediária pode produzir estado vazio ou parcial.

**Ação necessária:** substituir por RPC/transação ou estratégia de upsert/versionamento validada no banco.

### Deduplicação no banco sem garantia atômica verificada

O processo consulta `action_id` existentes antes de inserir eventos. Não há, nos artefatos versionados e validados neste ciclo, prova de constraint única composta ou RPC que torne a operação atômica entre processos.

**Ação necessária:** migration com `UNIQUE(session_code, action_id)` para IDs não nulos, insert/upsert atômico e teste de corrida com dois writers.

### Access token sem refresh no cliente

O cliente armazena o access token e o servidor rejeita ações do Mestre após a expiração, mas não existe fluxo de refresh token no realtime atual.

**Impacto esperado:** uma mesa longa pode exigir novo login e reconexão do Mestre.

**Ação necessária:** implementar refresh seguro, rotação, logout e testes de expiração durante sessão ativa.

### Migration Supabase externa

O schema realtime esperado pelo servidor não está integralmente representado por uma migration versionada e exercitada neste repositório. Isso cria risco de drift, coluna ausente, constraint divergente e política RLS incompatível.

**Ação necessária:** trazer a migration efetiva para controle de versão, revisar privilégios/índices e aplicá-la primeiro em ambiente descartável.

### Tokens no navegador e transporte

O online deve operar exclusivamente sob HTTPS/WSS. Access token, master token e reconnect tokens persistidos no navegador ampliam o impacto de XSS.

**Ação necessária:** CSP mais restrita, revisão XSS e estratégia de cookie `HttpOnly` para credenciais duradouras quando compatível com a arquitetura.

## Roteiro obrigatório para uma execução futura

Todas as etapas abaixo permanecem **PENDENTES / NÃO EXECUTADAS**:

1. Aplicar e registrar a versão exata da migration em ambiente de teste descartável.
2. Confirmar que service-role existe somente no servidor e que nenhum valor aparece no bundle ou nos logs.
3. Validar Origin permitido, rejeição de Origin hostil e operação exclusiva por HTTPS/WSS.
4. Autenticar dois Mestres distintos e provar que um não retoma a sessão do outro.
5. Criar uma sessão com 1 Mestre + 3 jogadores, aprovar personagens e validar projeções privadas.
6. Apresentar palco público, privado e master-only; comprovar ausência de vazamento após reconnect.
7. Executar rolagens pública e privada com todos os destinatários relevantes.
8. Enviar reward com `actionId` estável, repetir em paralelo por duas conexões/processos e provar uma única linha no banco.
9. Derrubar/reiniciar o servidor e validar palco, eventos, participantes, ownership e dedup restaurados.
10. Injetar falha entre remoção/inserção de participantes e confirmar rollback ou recovery definido.
11. Expirar o access token durante uma sessão e validar o comportamento de refresh/reautenticação.
12. Encerrar a sessão, rejeitar ações posteriores e confirmar o estado persistido no banco.
13. Remover dados e contas de teste conforme a política do ambiente.

## Critério para mudar o status

Este arquivo só pode mudar de **NÃO EXECUTADO** para um resultado atual quando houver:

- data, ambiente e versão/migration identificados sem expor segredos;
- saída dos testes ou evidência reproduzível;
- verificação direta das tabelas e constraints;
- resultados separados em PASS, FAIL e BLOCKED;
- riscos encontrados registrados sem reaproveitar PASS histórico.
