# Guia de playtest presencial — V1

Este guia é um roteiro para uma mesa física com **1 Mestre e 3 jogadores**. Os itens abaixo não são alegações de aprovação: cada caixa deve ser preenchida durante uma execução real com quatro aparelhos na mesma rede.

## 1. Topologia mínima

- 1 computador do Mestre;
- 3 celulares, um para cada jogador;
- rede Wi-Fi privada e confiável;
- TV ou projetor opcional para o Palco;
- Node.js e dependências do projeto instaladas no computador do Mestre.

Use uma rede em que os aparelhos possam conversar entre si. Desative isolamento de clientes/AP, VPN e troca automática para dados móveis durante o teste. Não encaminhe a porta 4173 no roteador e não exponha o servidor diretamente à internet.

## 2. Preparação

No computador do Mestre:

```bash
cd /caminho/para/RPG/app
npm ci
```

Antes de reunir a mesa, confirme:

- [ ] os quatro aparelhos estão na mesma rede Wi-Fi;
- [ ] o firewall permite conexões do Node.js na rede privada;
- [ ] há três personagens distintos disponíveis para atribuição;
- [ ] o navegador dos celulares tem câmera/QR habilitados;
- [ ] o conteúdo de áudio usado no teste é próprio ou autorizado e acessível pelos celulares;
- [ ] nenhum token, senha ou arquivo de ambiente será fotografado ou registrado na evidência.

## 3. Servidor para uma mesa real

Use:

```bash
npm run playtest:lan
```

Esse script executa, em sequência:

```text
npm run build
npm run serve:lan
```

Assim, a mesa usa um build web fresco servido pelo caminho de produção, sem depender do middleware de desenvolvimento do Vite. Se o build falhar, corrija a falha antes do playtest.

O terminal deve informar endereços semelhantes a:

```text
Mestre: http://localhost:4173/session
LAN: http://192.168.X.X:4173
WebSocket: ws://0.0.0.0:4173/ws
```

Use exatamente o endereço LAN mostrado no terminal. Mais de uma interface pode aparecer; escolha o IP pertencente à mesma rede Wi-Fi dos celulares.

### Quando usar `npm run dev:lan`

`npm run dev:lan` é destinado ao desenvolvimento, com middleware Vite, transformação de módulos e atualização durante a edição. Use-o apenas enquanto estiver programando e somente em rede confiável.

Para mesa real, prefira `npm run playtest:lan`. Nenhum dos comandos transforma o computador em um serviço público endurecido; mantenha a porta restrita à LAN privada.

## 4. Abrir a mesa

1. No computador, abra `http://localhost:4173/session`.
2. Escolha ou carregue a campanha de teste.
3. Inicie a sessão presencial.
4. Clique em **Abrir mesa na rede**.
5. Confirme que aparecem o QR, a URL LAN e um código de sessão de **oito caracteres**.
6. Verifique que a URL do QR começa com o IP LAN correto, e não com `localhost` nem com `capacitor://localhost`.

## 5. Entrada e aprovação dos três jogadores

Em cada celular:

1. Escaneie o QR com a câmera.
2. Confirme que o navegador abre `/join/<CODIGO>` no endereço LAN do computador.
3. Informe um nome de jogador diferente.
4. Toque em **Solicitar entrada**.

No computador do Mestre:

1. Aguarde os três pedidos aparecerem.
2. Associe um personagem distinto a cada jogador.
3. Aprove os três pedidos individualmente.
4. Confirme que cada celular mostra apenas o personagem e os recursos atribuídos a ele.

## 6. Checklist físico objetivo — 1M+3J

Marque `PASS` somente depois de observar o resultado nos quatro aparelhos. Em caso de falha, registre passos, navegador, sistema operacional e mensagem visível, sem copiar storage ou tokens.

| ID | Ação | Resultado esperado | Resultado |
|---|---|---|---|
| FIS-01 | Abrir a mesa no computador | Servidor responde, sessão abre e status LAN fica conectado | PENDENTE |
| FIS-02 | Escanear o QR nos três celulares | Cada câmera abre a URL LAN e o código correto de oito caracteres | PENDENTE |
| FIS-03 | Enviar três pedidos e aprová-los | Mestre vê 3 pedidos; cada jogador recebe um personagem diferente | PENDENTE |
| FIS-04 | Conferir fichas | Cada jogador vê somente seus PV/PE/SAN, inventário e habilidades | PENDENTE |
| FIS-05 | Apresentar uma cena no Palco | Os três celulares mudam para a mesma cena sem refresh manual | PENDENTE |
| FIS-06 | Revelar um NPC ou imagem | O conteúdo aparece nos três jogadores e permanece após refresh | PENDENTE |
| FIS-07 | Enviar segredo ao jogador 2 | Jogador 2 recebe; jogadores 1 e 3 não recebem nem após reconectar | PENDENTE |
| FIS-08 | Apresentar mapa, posicionar/mover tokens e ativar fog | Os três recebem mapa/tokens; apenas áreas reveladas ficam visíveis | PENDENTE |
| FIS-09 | Alterar zoom/pan, fog e tokens | Atualizações chegam sem expor estado oculto do Mestre | PENDENTE |
| FIS-10 | Iniciar combate e avançar iniciativa/rodada/turno | Modo tático e participante atual sincronizam nos três celulares | PENDENTE |
| FIS-11 | Alterar PV/recursos e encerrar combate | Estado permitido sincroniza e Palco volta ao modo narrativo | PENDENTE |
| FIS-12 | Fazer uma rolagem pública | Mestre e jogadores autorizados recebem um único resultado | PENDENTE |
| FIS-13 | Fazer uma rolagem privada | Somente jogador autor e Mestre recebem o resultado | PENDENTE |
| FIS-14 | Conceder recompensa | Recompensa aparece uma vez e o histórico/progresso correto é atualizado | PENDENTE |
| FIS-15 | Dar refresh após a recompensa | Recompensa e evento não são duplicados | PENDENTE |
| FIS-16 | Desconectar jogador 1 e mudar o Palco | Mestre vê desconexão; demais jogadores continuam normalmente | PENDENTE |
| FIS-17 | Reconectar jogador 1 | Mesmo participante/personagem retorna no estado atual, sem eventos duplicados | PENDENTE |
| FIS-18 | Parar e reiniciar o servidor | Estado crítico persistido volta sem recriar recompensa ou perder histórico | PENDENTE |
| FIS-19 | Enviar feedback pelos três jogadores | Cada avaliação e tags são registradas uma vez | PENDENTE |
| FIS-20 | Testar áudio | Após gesto de ativação, play/pause/stop, volume e loop funcionam nos aparelhos | PENDENTE |
| FIS-21 | Encerrar a sessão | Três jogadores recebem encerramento e resumo/histórico permanecem após restart | PENDENTE |

### Procedimento de reconexão

1. Com uma cena ou mapa visível, desligue o Wi-Fi do jogador 1.
2. No Mestre, apresente outra cena ou altere mapa/fog/tokens.
3. Religue o Wi-Fi e reabra a mesma URL no mesmo perfil do navegador.
4. Confirme o mesmo participante, personagem, estado atual e histórico permitido.
5. Conte eventos de dado e recompensa antes/depois para detectar duplicação.

### Procedimento de restart

1. Registre o código, Palco, combate encerrado, uma recompensa e o histórico visível.
2. Encerre o servidor com `Ctrl+C`.
3. Execute novamente `npm run playtest:lan`.
4. Reabra a sessão usando o mesmo perfil do navegador do Mestre.
5. Reconecte os jogadores e compare o estado com o registro anterior.

Não apague `.data/lan-sessions.json` entre os dois passos; o objetivo é testar persistência real.

### Procedimento de áudio

1. Use mídia própria/autorizada cuja URL seja alcançável por todos os aparelhos.
2. Em cada celular, toque em **Ativar som** quando solicitado; navegadores móveis bloqueiam autoplay sem gesto.
3. Valide play, pause, stop, volume e loop.
4. Não use uma URL `blob:` criada apenas no computador: esse endereço é local ao navegador e não pode ser reproduzido pelos celulares.

## 7. Registro mínimo da sessão

Preencha após o teste:

```text
Mestre — SO/navegador:
Jogador 1 — aparelho/SO/navegador:
Jogador 2 — aparelho/SO/navegador:
Jogador 3 — aparelho/SO/navegador:
Roteador/rede:
IP LAN utilizado:
Build/commit local:
Itens PASS:
Itens FAIL:
Passos para reproduzir cada falha:
Logs anexados sem credenciais:
```

Não registre tokens de reconexão, conteúdo integral do `localStorage`, senhas ou variáveis de ambiente.

## 8. Problemas comuns

| Sintoma | Verificação segura |
|---|---|
| Celular não abre a URL | Confirme mesma rede, IP correto, firewall privado e isolamento de clientes desativado |
| QR abre `localhost` | Feche a mesa, confirme `/api/lan-info` e gere novo QR usando o endereço LAN |
| Pedido não aparece | Confirme status WebSocket, código de oito caracteres e ausência de VPN/dados móveis |
| Reconexão cria novo jogador | Reuse o mesmo navegador/perfil; registre o caso antes de tentar novamente |
| Áudio não inicia | Faça um gesto em **Ativar som** e confirme que a mídia é acessível pelo celular |
| Estado antigo após restart | Confirme que o mesmo diretório `.data` foi preservado e que só um servidor usa a porta |
| Porta 4173 ocupada | Encerre o processo anterior; não altere porta durante o mesmo roteiro sem registrar |

## 9. Automação antes da mesa

Os comandos abaixo ajudam a detectar regressões, mas não substituem o checklist físico:

```bash
npm run typecheck
npm test
npm run test:coverage
npm run test:security
npm run test:lan
node server/playtest-e2e.mjs
npm run test:load
npm run test:performance
npm run test:degraded
npm run test:playwright
npm run build:mobile
```

Execute as suítes sequencialmente quando compartilharem porta ou artefatos de build.

## 10. Encerramento

1. Exporte ou anote somente a evidência necessária.
2. Encerre a sessão pela interface.
3. Pare o servidor com `Ctrl+C`.
4. Classifique cada item como `PASS`, `FAIL` ou `NÃO EXECUTADO`.
5. Mantenha todo item não observado como pendente.
