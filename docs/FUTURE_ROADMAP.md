# Roadmap futuro

Este roadmap começa depois do playtest físico da V1. Itens não listados como entregues em `V1_TODO.md` não devem aparecer na UI/documentação como prontos.

## 1. Fechar a V1 presencial

- executar e corrigir o playtest com 1 Mestre + 3 jogadores em aparelhos reais;
- validar reconexão/restart, QR, áudio, mapa, combate, recompensa e feedback;
- adicionar ACK/versionamento a estado, palco e encerramento;
- ampliar testes de UI nas páginas Host/Player e mapa;
- decompor apenas os módulos que o playtest mostrar como difíceis de manter.

Critério de saída: os 23 itens do critério V1 do `AGENTS.md` comprovados em uma mesa real, sem perda/vazamento/duplicação.

## 2. Personagem realmente persistente

- remover ownership de personagem pela campanha;
- implementar `CharacterVersion` e `CharacterParticipation`/`CampaignCharacter`;
- permitir novo começo, faixa de progressão, adaptação e legado completo;
- registrar histórico imutável de campanhas, sessões, recompensas, morte/retorno e aposentadoria;
- exportar/importar ficha com revisão obrigatória.

Critério de saída: adaptar um personagem global sem destruir sua versão original.

## 3. Online/híbrido confiável

- aplicar migrations versionadas e RLS por usuário;
- tornar sessão/participantes/eventos uma transação/RPC;
- constraint única para dedup de actionId;
- refresh rotation/reauth e logout/revogação;
- TLS, rate limit distribuído e observabilidade sem segredos;
- carga/reconnect multi-instância;
- harness gratuito 1 Mestre + 4 jogadores em ambiente isolado.

Critério de saída: nenhum dado cross-user e recuperação determinística sob restart/race.

## 4. Plugins de ruleset

- estabilizar contrato de schema, validação, recursos, dados, combate, progressão e tema;
- remover regras restantes da UI/store;
- implementar um segundo ruleset completo como prova da extensão;
- somente depois avaliar D&D 5e, 3DeT Victory e custom;
- respeitar licenças e usar conteúdo/identidade visual originais.

Critério de saída: adicionar um ruleset sem alterar componentes de domínio específicos do anterior.

## 5. Experiência e acessibilidade

- PWA instalada/offline/update em navegadores reais;
- Android/iOS com safe area, back, teclado, portrait/landscape e acessibilidade;
- mapa/tokens escaláveis para celular e projetor;
- áudio com política de autoplay, preloading e fallback;
- Firefox/WebKit e leitores de tela no gate.

## 6. Social e monetização, somente depois

Preparar entidades para amizade, grupo, chat, notificações, wallet, entitlement e transação. Não implementar marketplace, pagamentos ou mesas públicas antes de:

- segurança online aprovada;
- moderação, privacidade e suporte definidos;
- orçamento explicitamente autorizado;
- garantia de jogo normal na versão gratuita e ausência de pay-to-win.

## 7. IA e 3D

IA generativa, retrato, 2D→3D, Blender e miniaturas físicas são opcionais/premium futuros. Devem:

- ser desativáveis por capability do ruleset;
- exigir consentimento e revisão do usuário;
- respeitar direitos autorais e privacidade;
- nunca ser dependência da V1;
- nunca gerar custo sem autorização explícita.
