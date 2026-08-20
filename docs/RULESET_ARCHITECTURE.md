# Arquitetura de rulesets

> Estado do código em 2026-08-19. O contrato é multi-ruleset, mas somente `ordem-compatible` possui implementação registrada e fluxo end-to-end.

## Estado de suporte

| ID | Contrato/tipos | Registrado em `registry.ts` | Fluxo `Ruleset` end-to-end |
|---|---:|---:|---:|
| `ordem-compatible` | Sim | Sim | Sim |
| `dnd5e` | Sim | Não | Não |
| `3det-victory` | Sim | Não | Não |
| `custom` | Sim | Não | Não |

D&D 5e e 3DeT Victory possuem campos de modelo, builders e adapters legados em partes da aplicação. Isso não equivale a uma implementação da interface `Ruleset`: não há arquivos de ruleset registrados para esses sistemas, e `custom` também não possui engine.

## Objetivo e limite atual

A camada em `src/rulesets/` centraliza metadados e operações específicas do sistema:

- schema de identidade, atributos, recursos e perícias;
- categorias de item e condições;
- metadados de combate e progressão;
- rolagem de dados;
- tema e capabilities.

O isolamento ainda não é total. Combate, inventário, progressão e vários formulários conservam estruturas genéricas ou legadas no `AppStore` e em componentes React. Portanto, o princípio “toda regra vive no Ruleset” é uma direção arquitetural, não uma propriedade já satisfeita por todo o código.

## Contrato implementado

`src/rulesets/types.ts` define:

| Tipo | Responsabilidade |
|---|---|
| `RulesetId` | União dos quatro IDs planejados |
| `CharacterSchema` | `identityFields`, `attributes`, `resources` e `skills` |
| `ItemDefinition` | Categorias e suporte a quantidade/peso |
| `ConditionDefinition` | Catálogo de condições |
| `DiceRules` | Expressão padrão e função `roll(request, random?)` |
| `CombatRules` | Atributo de iniciativa, grid e turnos |
| `ProgressionRules` | Label, mínimo, máximo e valor inicial |
| `ThemeDefinition` | Identidade e paleta declarativas |
| `RulesetCapability` | Flags de IA, ficha livre, conteúdo comercial e importação |
| `Ruleset` | Agregado de todos os contratos anteriores |

### Dados

```ts
type DiceRequest = {
  expression?: string
  attributeId?: string
  attributeValue?: number
  bonus?: number
  difficulty?: number
}

type DiceResult = {
  expression: string
  rolls: number[]
  kept: number[]
  total: number
  outcome?: 'critical' | 'success' | 'failure' | 'fumble'
}
```

O parâmetro `random` torna a função de rolagem determinística quando o chamador injeta uma fonte controlada. O contrato não modela ainda dados de dano, rolagens opostas, vantagem/desvantagem genérica ou parsing arbitrário de expressões.

## Registry real

`src/rulesets/registry.ts` inicia com um único item:

```ts
const registry = new Map<RulesetId, Ruleset>([
  [ordemCompatibleRuleset.id, ordemCompatibleRuleset],
])
```

As funções disponíveis são:

- `registerRuleset(ruleset)`: insere ou substitui pelo mesmo ID;
- `listRulesets()`: retorna somente implementações registradas;
- `getRuleset(id)`: retorna o item registrado; para ID ausente, desconhecido ou nulo, retorna `ordemCompatibleRuleset` como fallback.

O fallback de `getRuleset()` é compatibilidade, não prova de suporte. Código que precisa distinguir “registrado” de “não registrado” deve consultar `listRulesets()` ou restringir explicitamente o ID. `SessionRunner` faz essa restrição e só passa um ruleset ao `DiceRoller` quando o ID ativo é `ordem-compatible`.

## `ordem-compatible`

A implementação fica em `src/rulesets/ordemCompatible.ts` e usa o nome original “Protocolo Paranormal”.

### Identidade e atributos

| Campo de identidade | Obrigatório |
|---|---:|
| `name` | Sim |
| `origin` | Sim |
| `path` | Sim |
| `concept` | Não |

| Atributo | ID | Faixa | Padrão |
|---|---|---:|---:|
| Agilidade | `agility` | 0–5 | 1 |
| Intelecto | `intellect` | 0–5 | 1 |
| Presença | `presence` | 0–5 | 1 |
| Força | `strength` | 0–5 | 1 |
| Vigor | `vigor` | 0–5 | 1 |

As perícias declaradas são Atletismo, Reflexos, Investigação, Medicina, Percepção, Vontade, Furtividade e Tecnologia, cada uma vinculada ao atributo indicado no schema.

### Recursos canônicos e adapters

O shape canônico de Ordem é:

```ts
type OrdemCompatibleCharacterData = {
  // identidade, progressão, atributos, perícias e demais campos
  resources: {
    health: { current: number; max: number }
    effort: { current: number; max: number }
    sanity: { current: number; max: number }
  }
}
```

`deriveOrdemCompatibleResources(attributes)` concentra a derivação usada na criação guiada:

- PV (`health`) = `12 + vigor * 3`;
- PE (`effort`) = `6 + presence * 2`;
- SAN (`sanity`) = `15 + presence * 3`.

`character.ordem.resources` é a fonte canônica para personagens Ordem. Os campos históricos `currentHp` e `currentMp` permanecem como adapters de PV e PE porque UI e combate ainda os consomem.

Os helpers em `src/domain/models.ts` implementam a ponte:

- `getCharacterMaxHp/Mp()` e `getCharacterCurrentHp/Mp()` preferem `ordem.resources` quando o personagem é Ordem;
- `synchronizeCharacterResourceAdapters()` aplica clamp e grava simultaneamente os valores canônicos e os adapters;
- para D&D/3DeT ou personagens sem dados Ordem, os caminhos anteriores continuam válidos.

O `AppStore` chama essa sincronização em criação, edição, ajuste direto de PV/PE, propagação do combate para personagem e encerramento de combate. O início de combate também lê os helpers canônicos. SAN permanece apenas em `ordem.resources`, pois não há campo legado correspondente.

A sincronização não recalcula máximos a partir de atributos em toda atualização genérica. Essa derivação acontece no builder guiado; a ficha livre pode preservar valores de recursos informados pelo usuário.

### Rolagem

`rollOrdemCompatible()` implementa:

1. `N = max(1, floor(attributeValue ?? 1))`;
2. rolagem de `N` d20;
3. `kept = [maior resultado]`;
4. `total = maior + floor(bonus ?? 0)`;
5. crítico quando o dado mantido é 20;
6. fumble quando o dado mantido é 1 e apenas um dado foi rolado;
7. sucesso/falha somente quando `difficulty` foi informada.

A expressão gerada é `Nd20kh1` com bônus opcional. Embora o schema permita atributo 0, a implementação atual o trata como um dado; não existe ainda a regra específica de “rolar e manter o menor” para valor zero.

#### Integração com UI

- `LivePlayerPage` resolve o ruleset da projeção e usa `ruleset.dice.roll()` para a rolagem de atributo.
- `DiceRoller` aceita `ruleset?: Ruleset`; quando presente, deriva as opções do máximo dos atributos, chama `ruleset.dice.roll()` e conserva `expression`, `rolls`, `kept`, `total` e `outcome`.
- `SessionRunner` passa Ordem quando a campanha tem `rulesetId = 'ordem-compatible'` ou sistema inferido como Protocolo Paranormal.
- Fora de Ordem, o `DiceRoller` da sessão mantém o comportamento legado: botões 1–3d6 e soma dos resultados.
- `PlayerConsole` ainda instancia `DiceRoller` sem ruleset e, portanto, permanece no caminho d6 legado.

### Outros metadados

- combate: iniciativa por `agility`, com grid e turnos declarados;
- progressão: “Exposição”, faixa 0–100, valor inicial 5;
- tema: `paranormal-dossier`, classe declarada `theme-paranormal` e paleta carvão/vermelho dessaturado;
- capabilities: IA desabilitada, ficha livre e importação habilitadas, conteúdo comercial desabilitado.

Esses metadados não são todos aplicados automaticamente. Em especial, o tema da sessão é selecionado por `body[data-theme]` no `SessionRunner`, e não pela `ThemeDefinition.className`; capabilities são consultadas apenas em pontos específicos, não como uma barreira global.

## Campanhas e seleção de sistema

`src/lib/campaignSystems.ts` normaliza labels e mapeia:

| Sistema normalizado | `RulesetId` |
|---|---|
| Protocolo Paranormal | `ordem-compatible` |
| D&D 5e | `dnd5e` |
| 3DeT Victory | `3det-victory` |

Esse mapeamento grava intenção no domínio; ele não registra automaticamente um engine. `AppStore` impede associar uma ficha de formato incompatível à campanha e impede trocar o sistema de campanha quando já há personagens vinculados, mas parte dessa validação ainda depende de branches legados (`ordem`, `dnd`, caso contrário 3DeT).

## Progressão, recompensa e idempotência

`ProgressionRules` hoje fornece apenas metadados. A concessão efetiva de XP, ouro e itens continua no reducer do `AppStore`, não em uma implementação de `ProgressionRules`.

- `RewardEvent.id` é a chave de idempotência local; o reducer ignora um evento já aplicado.
- fluxos de combate/pós-batalha fornecem IDs estáveis derivados de combate, cena e regra;
- no WebSocket, a chave independente é `actionId`, deduplicada pelo servidor e confirmada por `event:ack`.

Um evento realtime de recompensa não é convertido automaticamente em mutação do personagem local. Essa integração permanece fora da camada Ruleset e incompleta entre `AppStore` e sessão live.

## Entidades preparadas, sem fluxo completo

### Participação e política de campanha

- `CharacterParticipation` e `CampaignEntryPolicy` existem em `src/domain/v1.ts`;
- `V1DomainState` contém `participations`, e a demo cria registros iniciais;
- `CampaignForm` persiste a política de entrada;
- o protocolo `participant:approve` aprova um personagem presente na projeção, mas não avalia `entryPolicy`, faixa de progressão, itens aprovados ou adaptação.

Assim, participação e política estão modeladas parcialmente, sem workflow completo de entrada/saída/aprovação/adaptação.

### Versionamento de personagem

`CharacterVersion` não está implementado no domínio executável. Não há:

- criação de versão imutável;
- vínculo de uma versão adaptada à participação;
- restauração ou comparação de versões;
- garantia de que adaptar uma ficha para campanha preserve uma versão global independente.

O modelo principal ainda possui `Character.campaignId`, portanto o princípio de personagem totalmente independente da campanha não está concluído.

## Como adicionar um ruleset de verdade

Para que um ID passe de “planejado” a “suportado”, é necessário:

1. implementar um objeto completo `Ruleset` e registrá-lo;
2. definir o formato canônico de personagem e adapters de migração necessários;
3. ligar criação/edição, recursos, rolagem, combate, progressão e tema sem depender do fallback Ordem;
4. revisar projeção e sanitização server-side para os novos campos;
5. definir comportamento de importação e validação de campanha;
6. cobrir persistência, reconexão e compatibilidade com snapshots existentes.

Adicionar apenas o literal a `RulesetId` ou mapear o nome da campanha não torna o ruleset disponível.

## Referências

| Arquivo | Responsabilidade |
|---|---|
| `src/rulesets/types.ts` | Contratos da camada |
| `src/rulesets/registry.ts` | Registro e fallback |
| `src/rulesets/ordemCompatible.ts` | Schema, recursos, dados e metadados de Ordem |
| `src/domain/v1.ts` | Shape canônico Ordem e entidades V1 parciais |
| `src/domain/models.ts` | Modelo principal e adapters de recursos |
| `src/lib/campaignSystems.ts` | Normalização e mapeamento de sistemas |
| `src/components/game/DiceRoller.tsx` | Adaptador visual de rolagem |
| `src/pages/SessionRunner.tsx` | Seleção segura de Ruleset para o rolador da sessão |
| `src/pages/LivePlayerPage.tsx` | Consumo live de schema, recursos e dados |
