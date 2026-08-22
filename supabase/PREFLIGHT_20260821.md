# Evidencia agregada de preflight — 2026-08-21

Esta evidencia veio de uma unica consulta diagnostica no MCP oficial,
project-scoped, com OAuth e modo read-only. Nenhum identificador, payload,
registro de aplicacao ou segredo foi lido ou registrado aqui.

- Grupos duplicados em `session_events(session_code, action_id)`: 0. A 00010
  estava pronta quanto a esse pre-requisito no instante da consulta.
- Grupos duplicados de token de reconexao: 0.
- Grupos duplicados de participantes por `(session_code, user_id)`, considerando
  apenas identidades nao nulas: 0. O preflight nao contou quantos participantes
  possuem `user_id`; portanto nenhuma inferencia sobre esse total e feita aqui.
- Linhas orfas ou associacoes entre sessoes divergentes nos relacionamentos
  auditados: 0.
- Linhas em `session_feedback`: 0.
- Sessoes: 17 no total, sendo 15 ativas e 2 encerradas.
- `live_sessions.master_user_id` nulo: 17 de 17 sessoes.

O ultimo item e divida legada P1: as policies de Mestre baseadas em
`master_user_id = auth.uid()` nao reconhecem essas sessoes. Nao existe neste
lote uma correspondencia confiavel para preencher proprietarios; qualquer
backfill exige mapeamento aprovado e preflight separado.

Nenhuma migration foi aplicada remotamente. Este snapshot nao substitui um
novo preflight imediatamente antes da 00010, nem backup, revisao do plano,
janela aprovada ou autorizacao operacional.
