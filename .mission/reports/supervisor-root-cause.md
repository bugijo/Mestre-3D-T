# Causa raiz e correção do Ralph

Data: 2026-10-14. Branch: `codex/autonomous-mission`.

## Evidência do estado travado

O estado legado salvo continha `status=blocked`, `current_task=null`, `last_event=blocked-tasks`. A unidade systemd seguia em `active`, porém a inspeção encontrou apenas o PID do supervisor, sem worker. As duas tentativas de `fix-virtual-table-simulator` têm logs de zero bytes; a execução `ruleset-registry-audit` foi classificada como `passed`, embora o log termine pedindo aprovação e sem alterações daquele worker. O diff de regrasets existente necessitava verificação independente.

## Caminho antigo

`Supervisor.run_once` selecionava apenas `ready`/`retrying` via `MissionStore.select_task`. Com backlog sem elegíveis, persistia `blocked-tasks` e retornava. `main(run)` repetia esse mesmo caminho sem reconciliar o resultado, planejar diagnóstico nem liberar dependências. `Validator.validate` aprovava qualquer processo com `exit_code == 0` e texto não vazio; portanto um relatório de agente podia virar `passed` sem teste, alteração ou evidência. `subprocess.run(..., timeout=300, capture_output=True)` descartava saída em execução e terminava trabalhos longos pelo tempo de parede. `MissionLock` roubava locks apenas por idade, inclusive de processos vivos. `recover_state` podia restaurar apenas STATE e deixar BACKLOG de outro ciclo.

## Prova de regressão

`orchestration/test_blocked_regression.py` grava o estado e backlog acima, reinicia o agendador e exige que a receita concreta `on_failure` gere e execute `diagnose-simulator`. Antes da correção, o teste falhou porque a tarefa não foi criada. O teste de texto do Codex também falhou antes: `{exit_code:0, changed:true, kind:codex, checks:[]}` era aprovado.

## Correções

- Máquina de estados explícita e validação de transições, com migração de `passed/retrying/blocked` sem promover texto legado a prova nova.
- Planejador reconcilia dependências, ciclos, IDs repetidos, receitas de recuperação concretas e retestes com limite global de tarefas geradas. Tarefas independentes seguem executáveis; tarefas marcadas como históricas opcionais não bloqueiam nem são repetidas.
- Lock `flock` mantido em inode estável: morte libera lease pelo kernel, idade não rouba lease vivo; somente um executor de tarefa por vez.
- Worker lançado com output direto em log durável, identidade PID/início/boot, estado persistido antes do spawn, lease e resultado versionados por run. Reinício aguarda processo vivo, monitora saída e só encerra após diagnóstico e janela de graça; processos longos ativos não recebem prazo absoluto.
- Write-ahead transaction sincroniza STATE, BACKLOG, checkpoint, transição e resumo; startup refaz a transação pendente. Worker desaparecido não é repetido silenciosamente se a operação não for idempotente.
- Codex tem modelo/effort explícitos por papel. Development usa `gpt-6-luna medium`; QA usa `gpt-6-luna low`; `gpt-6-astra high` exige marcação excepcional. Codex sem comandos de verificação aprovados não completa tarefa. QA usa saída e critérios determinísticos.
- Backlog inclui simulador, adaptadores e runtime dos três sistemas, seis contextos sintéticos, scorecards por categoria, duas rodadas consecutivas e reparos limitados.

## Estado de evidências

35 testes Python do supervisor/recuperação passaram. Suíte Vitest completa passou: 43 arquivos, 122 testes. Typecheck passou em Node 22. Os critérios de partidas ainda não foram atingidos e continuam pendentes no backlog; nenhum resultado de playtest foi inventado.
