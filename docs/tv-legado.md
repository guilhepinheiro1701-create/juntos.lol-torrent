# Modo legado (TV de 2021)

Na TV nova, a versão com vidro e perfis ficou mais leve. Na TV de 2021 (Tizen 6, Chromium 76), o nível "Leves" ainda travava a ponto de não dar para usar. O modo legado volta ao visual de antes do vidro e corta tudo o que custa num aparelho fraco.

## O que os apps grandes fazem

| Quem | O que faz em aparelho fraco |
|---|---|
| Netflix (UI de TV em WebKit, apresentação de 2011) | Três níveis de aparelho, que sobem ou descem conforme o aparelho anda. O nível mais baixo desliga as animações, faz menos pedidos ao mesmo tempo e guarda menos coisas. As fileiras reaproveitam elementos e só são montadas quando chegam perto da tela. Animam só `transform` e `opacity`, com poucas camadas. Um degradê de tela inteira trocado por imagem deixou o desenho 13 vezes mais rápido. |
| Disney+ Hotstar (web.dev, medido em TVs Tizen e webOS) | Monta só as 2 fileiras visíveis, mais uma acima e uma abaixo. Divide o trabalho em pedaços, para a tecla não esperar, e cancela o que a tela anterior ainda fazia. A resposta às teclas (p75, em campo) caiu de 675 para 272 ms, e a navegação entre fileiras de ~400 para ~100 ms. |
| Amazon Fire TV | Pede imagens do tamanho em que aparecem, separa a abertura em essencial e adiável e testa no aparelho mais fraco. |
| Prime Video | Reescreveu a interface das TVs em Rust e WebAssembly, mas manteve uma versão para aparelhos e navegadores antigos. |

Fontes: [Netflix, WebKit UI for TV devices](https://www.slideshare.net/slideshow/netflix-webkitbased-ui-for-tv-devices-9168822/9168822), [Disney+ Hotstar e o INP](https://web.dev/case-studies/hotstar-inp), [Amazon, desempenho no Fire TV](https://developer.amazon.com/apps-and-games/blogs/2024/12/optimize-fire-tv-app-performance), [Prime Video, Rust e WebAssembly](https://www.infoq.com/presentations/prime-video-rust).

## O que o legado faz

Escolha em **Configurações > Efeitos visuais > Legado**. No **Automático**, todo Chromium antes do 90 (a TV de 2021) já começa no legado. A medida antiga, que deixava essa TV no leve, foi descartada (`ss.tv.fx.v2`).

- **Nada anima:** o foco, a rolagem das fileiras e as trocas de tela acontecem de uma vez. Só o círculo e a barra de "carregando" continuam andando.
- **Visual de antes:**
  - o menu é a coluna de ícones fixa à esquerda e abre com os nomes quando recebe o foco;
  - a arte do destaque fica no alto à direita, com degradê só na beirada;
  - o foco é uma borda branca, sem crescer, sem sombra, sem brilho e sem reflexo.
- **Só as fileiras perto do foco têm imagens:** a fileira em foco, duas acima e duas abaixo (`rowWindow.ts`). As outras soltam as capas e a memória de vídeo.
- **Metade dos cartões** por fileira: 12 em vez de 24.
- **Imagens um tamanho menor:** capas de 185 px em vez de 342 px, e o destaque em 780 px em vez de 1280 px (`art.ts`).
- **Nada de luz ambiente nem vidro calculado:** o menu é sólido.
- **Abertura mais leve:** baixa as listas, um fundo de destaque e só as capas das duas primeiras fileiras.

Também vale para os outros níveis: o mesmo tipo de bug do botão preto aparecia no item atual do menu do legado, já corrigido. A varredura de foco agora passa pelos quatro níveis.

## Medidas

Medido no PC, que não é a TV: Chrome sem GPU, preso a um núcleo, 26 teclas, 3 rodadas, mediana (`measure.mjs`).

| Nível | CPU (ms) | Quadros desenhados | Quadros perdidos | Raster (ms) | Estilo (ms) |
|---|---|---|---|---|---|
| Leve | 3766 | 408 | 18 | 978 | 60 |
| **Legado** | **1266** | **42** | **2** | **214** | **8** |

Com a CPU 10× mais lenta e sem GPU (`lag.mjs`, user agent da TV de 2021):

| Nível | Tecla até a tela (mediana / p90 / pior) | Tarefas longas |
|---|---|---|
| Leve | 42–45 / 66–68 / 70–107 ms | 1–2 |
| **Legado** | **27–28 / 46–48 / 52–56 ms** | **0** |

## Medidas da TV de verdade

O emulador não imita a GPU nem a memória da TV. Por isso, o app agora manda ao servidor de casa, a cada minuto de uso, um resumo só com números (`telemetry.ts`, `internal/httpapi/telemetry.go`):
- quantas teclas e quanto cada uma demorou até a tela mudar (p50, p90, pior);
- as tarefas longas;
- os quadros lentos depois das teclas;
- quanto a abertura e a primeira capa demoraram;
- o nível de efeitos e o navegador.

O resumo aparece no log do app e nos últimos 200 em `GET /api/tv/telemetry`, só pela rede de casa. Não leva nada do que se assiste.

## Testes

- `tsc -b`, `oxlint` e os 879 testes do site passam (novos: legado guardado, classes e imagens menores).
- Varredura de foco nos quatro níveis: 912 botões, 0 problemas.
- `perfis.mjs` e `e2e.mjs` no legado: TUDO OK.
- Os testes Go do medidor rodam no CI. Aqui o Docker não abriu.
