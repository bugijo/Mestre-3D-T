# Notas de regras usadas pelo motor (resumo próprio, sem cópia de texto)

As fontes são:

- **D&D 5e (2014):** o SRD 5.1 (CC-BY-4.0, nesta pasta) e o Livro do Jogador PT-BR do acervo pessoal (Drive), usado apenas para conferir.
- **3DeT Victory:** a Demo oficial (nesta pasta).
- **3D&T Alpha:** o Manual Revisado de 2015 (acervo pessoal, fora do repositório: `~/Documentos/manuais-rpg/`).

## D&D 5e (2014)

- **Testes d20.** Todo teste é d20 + modificador do atributo + proficiência, quando ela se aplica. O modificador é `floor((valor − 10) / 2)`.
- **Vantagem e desvantagem.** Rola 2d20 e fica com o maior (vantagem) ou o menor (desvantagem). Várias fontes de vantagem ainda dão um único d20 extra. Ter vantagem e desvantagem ao mesmo tempo anula as duas.
- **20 e 1 naturais.**
  - Em **ataques**: o 20 acerta sempre (crítico) e o 1 erra sempre.
  - Em testes de atributo e salvaguardas: não há efeito automático; vale o total contra a CD.
  - Na salvaguarda contra a morte: o 1 conta como 2 fracassos e o 20 devolve 1 PV.
- **Iniciativa.** É um teste de Destreza: d20 + modificador de DES.
- **Compra de pontos.** São 27 pontos, com valores de 8 a 15 antes dos bônus raciais. Custos: 8=0, 9=1, 10=2, 11=3, 12=4, 13=5, 14=7, 15=9.
- **Anão da Colina (Tenacidade Anã).** +1 no PV máximo, e +1 a cada nível.
- **Salvaguardas por classe.**

  | Classe | Salvaguardas |
  |---|---|
  | Guerreiro | FOR, CON |
  | Clérigo | SAB, CAR |
  | Ladino | DES, INT |
  | Mago | INT, SAB |

- **Perícias dos antecedentes.**

  | Antecedente | Perícias |
  |---|---|
  | Acólito | Intuição, Religião |
  | Criminoso | Enganação, Furtividade |
  | Sábio | Arcanismo, História |
  | Soldado | Atletismo, Intimidação |

- **Condições (15).** Agarrado, Amedrontado, Atordoado, Caído, Cego, Contido, Enfeitiçado, Envenenado, Exaustão, Incapacitado, Inconsciente, Invisível, Paralisado, Petrificado, Surdo.

## 3DeT Victory

- **Teste.** Rola de 1 a 3 d6 e soma o atributo (P, H ou R).
  - A perícia adequada dá +1D, o Ganho +1D e a Perda −1D.
  - Ganhos e Perdas se anulam, e cada um vale no máximo 1D.
  - Sempre se rola pelo menos 1D e no máximo 3D.
- **Crítico.** Cada 6 tirado soma o atributo mais uma vez.
- **Falha crítica.** Acontece quando todos os dados dão 1.
- **Metas.** Fácil 6, Média 9, Difícil 12, Muito Difícil 15.
- **Teste resistido.** No empate, vence quem está agindo.
- **Combate.**
  1. Iniciativa: teste de H. No empate, age primeiro quem tem mais H.
  2. Ataque: teste de P.
  3. Defesa: teste de R.
  - O dano é ataque − defesa, com **mínimo de 1**.
  - Se a defesa for pelo menos o dobro do ataque, o dano é 0.
- **Recursos.** PA = P, PM = H×5, PV = R×5.
- **Criação.** São 10 pontos, e as desvantagens podem dar até −2. Cada atributo vai até 5 e cada perícia custa 1.
- **Perícias (12).** Animais, Arte, Esporte, Influência, Luta, Manha, Máquinas, Medicina, Mística, Percepção, Saber, Sustento.
- **Pares de vantagem e desvantagem que se excluem.** Ágil×Atrapalhado, Forte×Fracote, Carismático×Antipático, Vigoroso×Frágil, Resoluto×Indeciso, Gênio×Tapado.
- **Evolução.** 10 XP valem 1 ponto de personagem.

## 3D&T Alpha (edição anterior, ainda não é um modo do app)

- Usa 5 características: Força, Habilidade, Resistência, Armadura e Poder de Fogo.
- **Ataque.** Força de Ataque (FA) = F (ou PdF) + H + 1d.
- **Defesa.** Força de Defesa (FD) = A + H + 1d.
- **Dano.** O dano é FA − FD.
- **Crítico.** Um 6 no dado dobra F ou PdF na FA, ou A na FD.
- **Recursos.** PV = R×5, PM = R×5.
- É incompatível com o Victory. As fichas legadas do app com os campos `armor` e `firepower` vêm desta edição.
