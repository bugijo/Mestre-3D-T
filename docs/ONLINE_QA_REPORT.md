# QA online — registro histórico

Este documento já descreveu testes em uma implantação pública anterior. Esses resultados não foram reproduzidos no commit-base nem no ciclo atual e, portanto, **não constituem evidência vigente**.

O estado atual está documentado em `ONLINE_PLAYTEST.md`:

- mesa online com 1 Mestre e 4 jogadores: **NÃO EXECUTADA**;
- autenticação, persistência após restart e WebSocket público: **NÃO REVALIDADOS**;
- migração externa de owner/RLS do Supabase: pendente de aplicação e prova cross-user;
- nenhuma conta, segredo, Firebase, Render ou outro serviço em nuvem foi usado neste ciclo.

Antes de liberar o modo online, executar o roteiro isolado descrito em `ONLINE_PLAYTEST.md`, sem reutilizar dados reais e sem registrar tokens.
