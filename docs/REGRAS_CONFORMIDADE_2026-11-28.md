# Conformidade de regras por modo de jogo (2026-11-28)

Esta auditoria compara o código com os manuais em `reference/regras/`. A comparação foi feita lendo o código, sem rodar o app.

Para cada item, a coluna **Estado** traz um destes valores:

- ✅ confere com o manual;
- ❌ diverge do manual;
- ⚠️ parcial ou ausente;
- ❓ não dá para verificar com o material gratuito.

## Problema geral: o motor de dados não segue o sistema

| Onde | O que faz hoje | Efeito |
|---|---|---|
| `src/components/game/DiceRoller.tsx` | Oferece os botões 1d/2d/3d com o dado padrão do sistema e soma tudo. "CRÍTICO" só aparece quando todos os dados dão o máximo. | No D&D, "2d20 somados" não existe. No 3DeT, os botões mostram d20 (veja 3DeT-1). |
| `src/pages/LivePlayerPage.tsx:92` | Lê o valor do atributo só de `character.ordem`. | Em fichas de D&D e de 3DeT, o atributo sai sempre como 1, e o modificador não entra na rolagem. |
| `src/pages/LivePlayerPage.tsx:83` | Fora do Ordem, os recursos são fixos em PV/PE, com `max = current`. | No 3DeT faltam PM e PA. No D&D aparece "PE", que não existe no sistema. |
| `src/rulesets/initiative.ts` + `AppStore.tsx:1097` | A iniciativa é um valor fixo e não há rolagem. | Diverge nos três sistemas (veja os itens de cada sistema abaixo). |

## 3DeT Victory (manual: Demo / Kit Introdutório oficial)

| # | Regra oficial | App | Estado |
|---|---|---|---|
| 3DeT-1 | Um teste é 1D6 + atributo. A perícia dá +1D, o Ganho +1D e a Perda −1D. O limite é de 1 a 3 dados. | `threeDetVictory.ts` rola **1d20 + bônus** e ignora o atributo. | ❌ Grave |
| 3DeT-2 | Cada 6 tirado soma o atributo de novo. É falha crítica quando **todos** os dados dão 1. | Crítico no 20 e falha no 1 do d20. | ❌ Grave |
| 3DeT-3 | As metas são 6, 9, 12 e 15. Num teste resistido, o empate fica com quem age. | O resultado é comparado com uma `difficulty` livre. Não há teste resistido. | ⚠️ |
| 3DeT-4 | Combate: o ataque é um teste de P e a defesa um teste de R. O dano é a diferença, com mínimo de 1. Se a defesa for pelo menos o dobro do ataque, o dano é 0. | Não está implementado. | ⚠️ Ausente |
| 3DeT-5 | Iniciativa: teste de H (1D6 + H). No empate, age primeiro quem tem mais H. | Usa o valor fixo de H, sem rolagem. | ❌ |
| 3DeT-6 | PV = R×5, PM = H×5, **PA = P**. | PV e PM conferem. **PA não existe.** Há ainda um mínimo de 1 que o manual não prevê. | ⚠️ |
| 3DeT-7 | A criação dá 10 pontos e as desvantagens podem dar até −2. Cada ponto compra 1 de atributo, até 5. | Confere. | ✅ |
| 3DeT-8 | Há 12 perícias: Animais, Arte, Conhecimento/Saber, Esporte, Influência, Luta, Manha, Máquinas, Medicina, Mística, Percepção e Sustento. | O app tem 9. **Faltam Animais, Máquinas e Medicina.** | ⚠️ |
| 3DeT-9 | Há pares de vantagem e desvantagem que se excluem: Ágil×Atrapalhado, Forte×Fracote, Carismático×Antipático, Vigoroso×Frágil, Resoluto×Indeciso, Gênio×Tapado. | O app só bloqueia o mesmo id nas duas listas. **Ágil + Atrapalhado passa.** | ❌ |
| 3DeT-10 | Ataque Especial, Defesa Especial e Código podem ser comprados mais de uma vez. | O app proíbe opções duplicadas. | ⚠️ |
| 3DeT-11 | Faltam as vantagens Anulação, Alcance, Defesa Especial e Maestria, e as desvantagens Código e Infame. | Não existem no app. | ⚠️ |
| 3DeT-12 | Evolução: 10 XP valem 1 ponto. | `progression` vai de 0 a 10 "pontos" e não modela XP. | ⚠️ |
| 3DeT-13 | Arquétipos Elfo, Kemono e Osteon; Magia, Ilusão, Artefato e Sentido; pré-requisitos como "Ataque Especial exige P1+ ou Luta". | Implementado. | ❓ Não estão na Demo; os pré-requisitos podem ter sido inventados |

## D&D 5e (manual: SRD 5.1 2014, CC-BY-4.0, mais as Basic Rules 2014)

| # | Regra oficial | App | Estado |
|---|---|---|---|
| DND-1 | O 20 e o 1 naturais só têm efeito automático em **ataques** (SRD 5.1, "Rolling 1 or 20"). Em testes de atributo e salvaguardas, vale o total contra a CD. | `dnd5e.ts` marca crítico ou fumble em **qualquer** rolagem, até contra a CD. | ❌ |
| DND-2 | Vantagem e desvantagem: 2d20, fica com o maior ou o menor. | Não existe. | ⚠️ Ausente (mecânica central) |
| DND-3 | A iniciativa é um teste de DES: d20 + modificador de DES. | Usa o **valor** de DES (por exemplo 14) em vez do modificador (+2), e sem d20. | ❌ |
| DND-4 | Rolagens somam o modificador do atributo e a proficiência quando ela se aplica. | O jogador digita o bônus à mão; o modificador não é calculado na rolagem. | ⚠️ |
| DND-5 | Anão da Colina: Dwarven Toughness dá +1 PV por nível. | O PV é calculado como `hitDie + CON`, sem o +1. | ❌ |
| DND-6 | Point buy com custos 8=0 … 15=9 e orçamento de 27. | Confere. | ✅ (confere com as Basic Rules; o SRD 5.1 não tem point buy) |
| DND-7 | Bônus raciais: Humano +1 em tudo; Anão da Colina CON+2/SAB+1; Alto Elfo DES+2/INT+1; Halfling Pés-Leves DES+2/CAR+1. | Confere. | ✅ |
| DND-8 | Dados de vida: Guerreiro d10, Clérigo d8, Ladino d8, Mago d6. PV no nível 1 = dado máximo + CON. Proficiência +2. | Confere (fora o DND-5). | ✅ |
| DND-9 | CA inicial: Guerreiro 18 (cota de malha + escudo), Clérigo com brunea 14 + DES (máx. 2) + 2 de escudo, Ladino 11 + DES, Mago 10 + DES. | Confere. | ✅ |
| DND-10 | Equipamento inicial (um dos pacotes oficiais). | Confere. | ✅ |
| DND-11 | Salvaguardas, perícias, proficiências de classe e antecedente, as 15 condições, magias e truques. | `skills: []`, `conditions: []`. | ⚠️ Ausente |
| DND-12 | XP máximo de 355.000 e atributos de 1 a 30. | Confere. | ✅ |
| DND-13 | O app segue as regras de 2014. No SRD 5.2.1 (2024), os bônus de atributo vêm do antecedente, não da raça. | Coerente com 2014. | ℹ️ Decisão de produto |

## Protocolo Paranormal (`ordem-compatible`)

Não há manual gratuito oficial do Ordem Paranormal; o livro é pago. Os itens abaixo vêm do que conheço das regras e **precisam ser confirmados no livro**.

| # | Regra (a confirmar) | App | Estado |
|---|---|---|---|
| ORD-1 | Rola uma quantidade de d20 igual ao atributo e fica com o maior. | Confere. | ✅ |
| ORD-2 | Com atributo 0, rola 2d20 e fica com o **menor**. | `Math.max(1, attr)` rola 1d20. | ❓ Provável divergência |
| ORD-3 | A iniciativa é um teste de Agilidade (Reflexos). | Usa `character.skill`, um campo legado, sem rolagem. | ❌ |

## Prioridade sugerida

1. Implementar o motor de 3DeT: 1–3d6 + atributo, crítico no 6, falha crítica com todos os dados em 1, e PA (3DeT-1, 2, 6).
2. No D&D: crítico só em ataque, vantagem e desvantagem, iniciativa com d20 + modificador, e o +1 PV do anão (DND-1, 2, 3, 5).
3. Corrigir a rolagem no `LivePlayerPage` e no `DiceRoller`, para que usem o atributo e as regras de cada sistema.
4. No 3DeT: aplicar as exclusões entre vantagens e desvantagens e acrescentar as 3 perícias que faltam (3DeT-8, 9).
5. Criar testes unitários de cada regra, citando a página do manual.

---

## Atualização: correções aplicadas (2026-11-28, noite)

As regras foram conferidas também no Livro do Jogador 2014 (acervo pessoal) e no Manual 3D&T Alpha.
Os testes das regras estão em `src/rulesets/rules.test.ts`.

| Item | Antes | Agora |
|---|---|---|
| 3DeT-1/2 | 1d20 | De 1 a 3 d6 + atributo. Perícia, Ganho e Perda alteram a quantidade de dados. Cada 6 soma o atributo de novo, e todos os dados em 1 dão falha crítica. |
| 3DeT-4 | — | `resolveThreeDetDamage`: dano mínimo de 1 e defesa perfeita (helper; ainda não está ligado ao CombatTracker). |
| 3DeT-5 / DND-3 / ORD-3 | Valor fixo | Iniciativa rolada pelo sistema da campanha. No 3DeT, empate é decidido por H. No Ordem, usa a Agilidade real da ficha. |
| 3DeT-6 | Sem PA | PA = P (ruleset, ficha e tela do jogador). |
| 3DeT-8 | 9 perícias | 12 perícias (entraram Animais, Máquinas e Medicina). |
| 3DeT-9 | Pares proibidos passavam | Pares proibidos são bloqueados. |
| 3DeT-11 | — | Entraram Alcance (1 pt), Anulação, Defesa Especial, Maestria, Código e Infame. Ainda só podem ser compradas uma vez cada. |
| DND-1 | Crítico em qualquer rolagem | O 20 e o 1 só têm efeito automático em ataque e na salvaguarda contra a morte (CD 10). |
| DND-2 | — | Vantagem e desvantagem, que se anulam quando aparecem juntas. |
| DND-4 | Bônus manual | Soma o modificador do atributo da ficha. |
| DND-5 | Sem +1 | O Anão da Colina ganha +1 PV. |
| DND-11 | Vazio | 18 perícias, 15 condições, salvaguardas por classe e perícias por antecedente. |
| Tela do jogador | Atributo fixo em 1 | Usa o atributo de cada sistema. Ganhou seletores de vantagem/Ganho, perícia e tipo de rolagem. |
| Rolador do mestre | 1/2/3 dados somados | D&D: 1d20, vantagem e desvantagem. 3DeT: 1D, 2D e 3D em d6. Ordem: de 1 a 3 d20, fica com o maior. |

Pendências:
- Ligar o dano do 3DeT ao combate.
- Permitir comprar mais de uma vez as vantagens que aceitam isso.
- ORD-2 (atributo 0 rola 2d20 e fica com o menor) depende do livro do Ordem.
- Itens do livro completo do Victory ainda não verificados.
- O modo 3D&T Alpha não existe no app.
