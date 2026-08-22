# Supabase schema

`migrations/20260812014417_00001_create_profiles.sql` ate
`migrations/20260812014633_00008_fix_advisors.sql` sao o baseline historico
recuperado da tabela de migrations remota por consulta read-only. Seus corpos
nao devem ser reformatados; `BASELINE_SHA256SUMS` registra a evidencia local.

O `QUICK_SETUP.sql` da raiz e somente uma ponte inerte para este diretorio. O
instalador anterior foi preservado em `legacy/QUICK_SETUP.legacy.sql` para
arqueologia, com aviso `DO NOT EXECUTE`; ele nao representa o backend atual. A
instrucao antiga de executar `QUICK_SETUP.sql` ainda referenciada por
`docs/TESTING_GUIDE.md` e obsoleta e nao deve ser seguida.

As migrations novas sao:

- `00009`: revoga privilegios de tabela perigosos de `anon`/`authenticated`,
  corrige default privileges, remove policies universais, elimina a policy de
  eventos duplicada e restringe as funcoes trigger-only.
- `00010`: interrompe a aplicacao se houver `action_id` duplicado por sessao e
  cria `UNIQUE (session_code, action_id)`. Ela pressupoe o servidor que usa
  upsert atomico com esse conflito composto.

## Validacao antes de qualquer ambiente remoto

1. Validar os hashes do baseline a partir deste diretorio:
   `sha256sum -c BASELINE_SHA256SUMS`.
2. Aplicar o baseline e as migrations novas em uma stack Supabase local limpa.
3. Executar `tests/00009_security_contract.sql`,
   `tests/00009_rls_event_trigger_contract.sql` e
   `tests/00009_handle_new_user_contract.sql`, alem de
   `tests/00010_action_id_contract.sql`.
4. Antes da 00010 em qualquer banco existente, executar somente a consulta
   read-only em `tests/00010_action_id_preflight.sql`. Resultado `ready=true`
   e `duplicate_groups=0` e obrigatorio.
5. Revisar os rollbacks em `rollback/`; eles sao break-glass e a reversao da
   00009 restaura deliberadamente a configuracao insegura anterior.

`PREFLIGHT_20260821.md` registra somente os agregados da inspecao remota
read-only que motivou estas migrations; isso nao equivale a autorizar ou
executar uma aplicacao remota.

Nao ha project ref, senha, token ou dado de producao versionado neste diretorio.
