# Auditoria técnica do WebCine

**Jornada principal.** A pessoa cria uma sala no PC, envia o link, a convidada abre no tablet e a transmissão começa uma vez. O vídeo deve aparecer e o áudio tocar automaticamente ou após um toque em **Ativar som**, quando o navegador exigir. Recarregar a página, trocar de aba ou ter uma queda curta de rede precisa ter um resultado previsível.

## Correções executadas

| Área | Achado verificado | Correção |
| --- | --- | --- |
| Tela compartilhada e áudio | Era possível pedir um toque antes de chegar uma faixa de áudio. Tentativas antigas de reprodução podiam voltar a silenciar o vídeo. | O player decide pelo resultado da reprodução da faixa real. O toque funciona com a fonte atual e o áudio recebido é verificado pela conexão. |
| Queda de rede e F5 | A perda do canal do anfitrião encerrava a transmissão de imediato. | A transmissão aguarda a volta da sessão por até 10 segundos. Um anfitrião que recarregou e perdeu a captura ainda libera o vídeo. |
| Salas trancadas | Participantes admitidos perdiam acesso quando saíam da lista de conexões ativas. | A admissão fica associada à sessão que estava na sala ao trancar. A sala continua recusando novas entradas. |
| Duas abas | A aba antiga reconectava após ser substituída, derrubando a nova em sequência. | A aba substituída para de reconectar e oferece **Retomar nesta aba**. |
| Criação e persistência | A primeira gravação podia deixar `data` nulo, duas solicitações podiam alocar o mesmo nome e salas legadas vazias não carregavam. | Reserva de nomes enquanto a sala é criada, gravação inicial no Postgres e restauração de registros antigos vazios. Leitura de armazenamento só para salas ausentes da memória. |
| Entrada e convite | Falha de API podia deixar a sala em carregamento. O convite indicava cópia antes de o navegador confirmá-la. | Prazo e nova tentativa preservam o link. A cópia só é confirmada após sucesso e há um caminho manual em caso de bloqueio. |
| Player e arquivos | Falhas de streaming adaptativo e de conversão podiam deixar a espera ativa ou anunciar uma mídia sem validação. | Erros do player ganham feedback. Cancelamento e verificação da conversão acompanham toda a operação. O fallback de tela cheia móvel chama o nome de API correto. |
| PWA e atualização | O limite do cache só era aplicado na instalação. Uma aba antiga podia pedir um arquivo que saiu do deploy e ficar em branco. | Limite aplicado durante a sessão, fallback offline e uma recarga automática para recuperar a rota. Se a recuperação falhar, aparece uma ação manual. |
| Catálogo e mídia externa | URLs de parceiros seguiam sem validação, cache de busca crescia e CDNs de HLS/DASH ficavam sem opção de configuração. | Links passam por validação HTTP(S), cache limitado a 256 entradas e lista de origens de mídia em `MEDIA_CONNECT_ORIGINS`. O proxy entrega playlists HLS com o tipo de conteúdo correto. |
| Dependências | O lockfile de produção tinha sete alertas na leitura inicial. A renderização de links do chat usava um analisador antigo. | Atualização do lockfile e da dependência de links. `npm audit --omit=dev` passou com zero alertas. O WebTorrent opcional ainda tem avisos transitivos de desenvolvimento e vem desativado por padrão. |
| Empacotamento e publicação | O servidor da imagem final não recebia o módulo compartilhado que importa. A resposta pública de saúde não informava qual versão do código estava servindo. | A imagem inclui `shared/`, possui contexto de build filtrado e ganha teste de inicialização no CI. `/version` retorna a revisão disponível no ambiente, sem cache. |

## Mapa de otimização

| Ordem | Área | Próxima medida | Como decidir se vale mudar |
| --- | --- | --- | --- |
| 1 | Rede e tablet físico | Medir áudio na primeira transmissão, tempo até o primeiro quadro e reconexão em Safari/iPadOS e Chrome/Android. Rodar na rede usual e entre Wi-Fi e 4G/5G. | Confirmar áudio recebido e reproduzido, tempo de volta e tipo de conexão selecionada. Habilitar TURN com credenciais temporárias onde redes não se conectam diretamente. |
| 2 | Sala e início rápido | Adicionar um teste breve de áudio e sinalizar no player se a faixa foi capturada, chegou ou aguarda toque. Carregar o SDK do YouTube só quando houver mídia do YouTube. | Medir a taxa de primeira reprodução com som e a redução de requisições a terceiros antes do primeiro quadro. |
| 3 | Home, criação, chat e configurações | Medir navegação fria e quente, verificar foco, teclado, mensagens de erro e alvos de toque nas larguras 320, 390 e 810 px. | As jornadas criar sala, convidar, copiar link, conversar e alterar configurações ficam concluíveis no teclado e em tela pequena. |
| 4 | Arquivos e navegadores | Manter fixtures locais de MP4, HLS e DASH, medir pausa ao trocar de faixa e provar o limite de espera sem conexão. Exercitar arquivos em Safari e Android físicos. | Sem estados de carregamento permanentes. Falhas indicam o próximo passo e quem pode tomá-lo. |
| 5 | Catálogo e parceiros | Medir latência real de TMDB e Watchmode, testar ausência de credencial e comparar chaveamento por região. | Usar cache apenas onde reduzir chamadas repetidas sem perder disponibilidade ou país correto. |
| 6 | Dados e operação | Medir reinícios, falhas de banco, conexões simultâneas e taxa de recuperação. Considerar `pg.Pool` quando migração da dependência ou carga justificar. | A sala mantém estado persistido e respeita a trava após reinício. Uma expansão para várias instâncias usa testes de concorrência e recuperação representativos. |
| 7 | Bundle e PWA | Medir bytes, LCP, INP e CLS. Auditar imagens públicas antigas e pesar o carregamento dos módulos de stream por rota. | Comparar os mesmos cenários frios e quentes. No build local, o custo inicial foi de 181.795 para 182.306 bytes gzip. HLS e DASH seguem sob demanda. |

O endpoint público `/webrtc/ice` respondeu HTTP 204 antes desta rodada de publicação. Essa resposta indica que o WebCine não entregava credenciais TURN pelo endpoint. O TURN depende de um servidor acessível e da configuração do ambiente, e a prova de funcionamento vem da conexão entre redes reais. [Transporte WebRTC](https://www.rfc-editor.org/rfc/rfc8835.html).

## Skills, orientações e frameworks

| Ferramenta ou método | Aplicação no WebCine |
| --- | --- |
| SocratiCode | Seguir os pontos de entrada e o impacto dos eventos desde `REC:host`, `roster` e `signalSS` até a tela ou persistência. |
| Ponytail | Preservar os contratos existentes de React, Mantine, Express, Socket.IO e WebRTC. Corrigir a causa com testes pequenos antes de considerar uma migração. |
| Impeccable e WCAG 2.2 AA | Revisar retentativa, feedback, foco, nomes acessíveis, contraste e alvos de toque. Validar visualmente a tela da sala, sem pressupor que emulação equivale a um tablet físico. |
| Vitest, `node:test` e Playwright | Cobrir funções e estados atômicos, contratos de Socket.IO e o fluxo real com dois contextos. Usar Postgres efêmero para provar restauração antes e depois de reiniciar o servidor. |
| WebRTC, Socket.IO e `getStats()` | Separar sinalização, entrega de mídia e reprodução. Verificar que amostras de áudio avançam e o player está desmutado. |
| Vite e Service Worker | Manter divisão por rota, custo inicial baixo, recuperação de chunks e testes de cache/offline. |
| Docker, GitHub Actions e Render | Construir e iniciar o artefato final. Comparar `/version` com o commit esperado e checar o site após a promoção. |

[WCAG 2.2](https://www.w3.org/TR/WCAG22/), [Recuperação Socket.IO](https://socket.io/docs/v4/connection-state-recovery/), [Falha de carregamento no Vite](https://vite.dev/guide/build.html#load-error-handling), [Versão no Render](https://render.com/docs/environment-variables#render_git_commit).

## Operação e diagnóstico

- Configure `MEDIA_CONNECT_ORIGINS` com as origens dos manifestos e dos segmentos HLS/DASH autorizados. A origem precisa liberar CORS quando o vídeo é baixado pelo player JavaScript.
- Em produção, use `TURN_URLS` e `TURN_SHARED_SECRET` no servidor para emitir credenciais temporárias. Confira `/webrtc/ice` e valide um par de conexão com retransmissão antes de atribuir a causa de um silêncio ou desconexão ao tablet.
- Salas trancadas por versões antigas podem exigir recuperação administrativa quando não há uma sessão verificável da época em que foram trancadas.
- Validação física pós-publicação. Crie a sala no PC, abra o link no tablet antes do início, selecione a aba com **Compartilhar áudio**, inicie uma vez e toque em **Ativar som** só se solicitado. Depois alterne a rede ou suspenda e retome o tablet.

Checagens do projeto. `npm run test:unit`, `npm run test:server`, `npm run test:cors`, `npm run test:e2e:ci` e `npm run build`. O teste de persistência passou em Postgres 17 local, com criação concorrente e recuperação após reinício. O CI também roda `scripts/validate-persistence.mjs` com Postgres recém-criado e verifica `/ping` e `/version` na imagem Docker em execução.
