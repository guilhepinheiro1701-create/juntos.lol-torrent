# App da TV com vidro líquido

Mudança visual e de navegação da interface `/tv/` (o app da TV Samsung só carrega essa página do servidor, então o servidor atualizado já muda todas as TVs). O estilo e a interação seguem o app de vídeo do tvOS 26, sem nada da marca Apple: nenhum logo, nome, ícone ou fonte da Apple. Continua sendo o juntos.

## 1. O que foi estudado na referência

As capturas estão em `docs/referencias-appletv/` (só locais, fora do Git; a lista com as URLs de origem está em `docs/referencias-appletv/FONTES.md`).

| Item | Na referência | No juntos |
|---|---|---|
| Início | Arte em tela cheia. Logo do título embaixo à esquerda (~50% da altura), uma linha de dados, uma ou duas linhas de descrição. Botão branco em pílula ("Play") e botões redondos de vidro (✓, ⓘ, ›). Pontinhos do carrossel no centro. A primeira fileira só aparece no pé da tela. | Igual: `HeroBackdrop` (arte fixa) + `HeroInfo` (texto e botões, que sobem com a página). "Assistir"/"Continuar" toca direto, ⓘ abre a página, + põe na lista, › passa para o próximo destaque. |
| Margens | ~80 px de margem esquerda em 1920 (48 px na captura de 1146). | `--left: 96px` (antes 156, com o menu sempre visível). |
| Menu | Painel de vidro flutuante, cantos de ~40 px, afastado ~24 px da borda, altura quase toda. Item atual em pílula branca com texto escuro. Fechado, sobra só um rótulo "‹ Home" de vidro no canto. | Igual: `.tv-nav-pill` fechado e `.tv-nav-panel` aberto, com o relógio no topo do painel. |
| Fileiras | Títulos em branco a ~60%, semibold, ~30 px. Capas com cantos de ~18 px e ~30 px entre elas. | Títulos a 70% de branco, que acendem na fileira em uso; cantos de 18 px; 30 px de espaço. |
| Foco | O item cresce ~10%, sobe, ganha sombra funda e um contorno de luz. Mola rápida que assenta. | `translate3d(0,-10px,0) scale(1.1)`, sombra funda, brilho na cor do título, contorno de luz e reflexo que atravessa a capa. Mola `cubic-bezier(0.2, 0.9, 0.25, 1.12)` em 280 ms. |
| Rolagem | As fileiras deslizam com desaceleração longa. | 420 ms na fileira e 480 ms na página, `cubic-bezier(0.22, 0.61, 0.24, 1)`, sempre por `transform`. |
| Página do título | Logo grande à esquerda, linha de dados, descrição, botão branco e botões de vidro, temporadas e episódios logo abaixo. | Igual, com a arte em tela cheia. |
| Player | Episódio pequeno em cima do título, barra fina, tempo restante à direita, pílulas de vidro embaixo, painéis de vidro sobre o vídeo. | Título e episódio no pé, barra de 10 px (14 px em uso), pílulas de vidro e o painel de áudio e legendas flutuando à direita. |
| Tipografia | Fonte do sistema, títulos pesados com tracking negativo. | Fonte da TV (SamsungOne, Roboto); títulos 800 com `letter-spacing` negativo. |
| Vidro | Refrata o que está atrás, reflete a luz e tem lente nas bordas; fica mais forte no player e nos controles. | Três níveis (abaixo). |

## 2. Vidro líquido: implementação e licença

`web/src/tv/liquidGlass.ts` é uma adaptação de **[archisvaze/liquid-glass](https://github.com/archisvaze/liquid-glass)**, commit `dd9e4acdbd614fa4335e51da0540f3b5e5811296`, licença **MIT** (Copyright (c) 2026 Archis Vaze). O aviso de licença está no topo do arquivo. A técnica: um mapa de deslocamento gerado num canvas a partir da refração de Snell numa borda "squircle", um mapa de brilho especular, e um filtro SVG (`feGaussianBlur` → `feDisplacementMap` → `feColorMatrix` → `feBlend` do brilho) usado por `backdrop-filter: url(#...)`. Mudanças: só a superfície convexa, mapas em meia resolução, filtros criados uma vez por tamanho e guardados.

Outras opções olhadas (todas MIT): `nikdelvin/liquid-glass`, `shuding/liquid-glass`, `Rethink-JS/rt-liquid-glass`. A escolhida é a que gera os mapas por física (índice de refração, espessura, bisel) e a mais usada.

### Os três níveis (`web/src/tv/fx.ts`)

| Nível | Classe | O que liga | Para quem |
|---|---|---|---|
| Vidro | `fx-glass` | Refração SVG no menu e nos botões redondos, desfoque ao vivo nos outros vidros, luz ambiente, brilho colorido, reflexo na capa, desfoque no painel de áudio sobre o vídeo. | TVs que passam no teste. |
| Fosco | `fx-frost` | `backdrop-filter: blur()` sem refração; o painel de áudio do player fica opaco. | Meio-termo. |
| Leve | `fx-lite` | Nenhum filtro ao vivo. O menu usa **vidro pré-renderizado** (`frost.ts`): a arte do destaque é desfocada uma vez num canvas de 320x180 e vira a imagem de fundo do painel, alinhada com a tela. Brilhos viram sombras curtas fixas; sem luz ambiente nem reflexo. | TVs fracas, e todo Chromium antes do 90 (Tizen 6.5 e anteriores, como a Samsung de 2021). |

Em **Configurações > Efeitos visuais**, o padrão é **Automático**:
1. Chromium antes do 90 já começa no leve, sem teste.
2. Os outros começam no fosco e, 2,5 s depois de abrir, passam por um teste de cerca de 1 s: uma superfície de vidro líquido de 560x760 anda pela tela (invisível, com opacidade 0,02) e os quadros são medidos. p75 até 19 ms vira vidro, até 26 ms vira fosco, acima disso vira leve. O resultado fica guardado por aparelho (user agent).
3. Depois, um vigia mede 700 ms de quadros após cada tecla. Se 8 das últimas 12 janelas ficarem abaixo de 30 quadros por segundo, o nível desce um degrau e fica guardado.

"Completos" força o vidro; "Leves" força o leve. Escolher "Automático" de novo apaga a medida e testa outra vez. A tela mostra o nível em uso e o motivo.

O que foi feito para o vidro não pesar:
- O painel do menu desliza com o vidro pré-renderizado (é só uma imagem) e o filtro de verdade entra quando ele para (`animation-delay` de 340 ms). Fechado, ele não tem filtro.
- Botão em foco fica branco e opaco, então o filtro dele é desligado (`:focus`).
- O mapa de deslocamento é gerado uma vez por tamanho, na primeira vez que a superfície aparece, e depois reaproveitado.
- Longe do topo, a arte do destaque escurece até a cor do fundo e sai da composição (`visibility: hidden`).
- Sem máscara (`mask-image`) na arte em tela cheia; o rótulo do menu e o relógio não têm filtro ao vivo, porque ficam sobre o que rola.

## 3. Navegação

- Foco espacial já existente (`focus.ts`), com uma mudança: cada fileira pode pedir a própria altura de rolagem (`data-scroll-at`). A primeira fileira do início fica a 600 px do topo, com o destaque ainda à vista; as outras a 140 px, e a arte escurece (`.is-deep`).
- **Voltar como no tvOS**: longe do topo, Voltar sobe para o topo (o botão Assistir do destaque); no topo, abre o menu; no menu, volta ao Início; no Início, pergunta se quer sair. Na página do título, volta para onde estava. No player, nada mudou (esconde a barra, avisa, e só sai com o segundo Voltar).
- **Menos cliques**: o app abre com o foco no botão do destaque, que é o primeiro de "Continuar assistindo". Um OK retoma o filme. Para outro título, basta parar na capa, subir e apertar Assistir, sem abrir a página dele.
- Mantidos: "Continuar assistindo" (fileira e tela), o selo "Dublado" e o comportamento do Voltar no player.

## 4. Desempenho

Mesmo método da sessão anterior (`measure.mjs`): Chrome sem GPU (renderização por software), preso a um núcleo, 26 setas no mesmo roteiro (direita, baixo, esquerda, cima, com paradas), 3 rodadas, mediana. Mesmo servidor local, mesmo catálogo. **Não é a TV**: serve para comparar versões, não para prever a TV.

| Versão | Nível | Quadros perdidos | Raster (ms) | CPU (ms) | Tecla até o quadro (mediana / p95, ms) |
|---|---|---|---|---|---|
| Antes (`da293ff`) | completo | 32 | 810 | 5062 | 14 / 20 |
| Antes (`da293ff`) | leve | 15 | 700 | 3157 | 7 / 16 |
| Primeira versão nova | vidro | 189 | 4512 | 8609 | 33 / 240 |
| Primeira versão nova | leve | 52 | 991 | 5578 | 11 / 18 |
| **Final** | **vidro** | **29** | **776** | **4609** | **13 / 20** |
| **Final** | **leve** | **17** | **397** | **3578** | **10 / 19** |

O que a medida mostrou na primeira versão (cada linha tirando uma coisa, no nível vidro, 2 rodadas):

| Tirando | Perdidos | Raster |
|---|---|---|
| nada | 189 | 4512 |
| desfoque ao vivo nas pílulas | 143 | 3857 |
| máscara na arte em tela cheia | 196 | 2615 |
| animações mais curtas | 179 | 3701 |
| sombra nova do foco | 202 | 4152 |
| contorno de luz | 188 | 3844 |
| tudo junto | 71 | 2104 |

No leve, o que pesava era manter a arte e o véu escuro em tela cheia na composição (sem o véu: 38; com a arte menor: 36). Daí a arte sair da composição longe do topo.

Detecção automática conferida no navegador: com o user agent da Samsung de 2021 (Chromium 76) ficou no leve na hora; no Chrome sem GPU o teste escolheu leve; com GPU, vidro (também com a CPU 6x mais lenta, porque o teste mede o desenho e não o JavaScript).

Não medido: nas TVs de verdade. Na TV, conferir em Configurações > Efeitos visuais qual nível o automático escolheu.

Testes: `tsc -b`, `oxlint src/tv` e os 870 testes do `web` passam (6 novos: detecção, nível por quadros, perfil de refração, migração da configuração, Assistir direto do destaque e o próximo destaque). Teste de controle remoto contra o Umbrel (`e2e.mjs`): TUDO OK, com Continuar assistindo, retomada do Sintel em 5:00, Voltar no player (esconde a barra, avisa, toque duplicado não fecha, sai com o ponto salvo) e segunda retomada.

## 5. Instalar

Não precisa reinstalar nada nas TVs: elas carregam `/tv/` do servidor.

1. Enviar a branch ao GitHub (o repositório é público) e juntar em `local`, depois de conferir que só os arquivos do app entram: as capturas de `docs/referencias-appletv/` estão no `.gitignore` e não podem ir.
2. Esperar o CI montar a imagem do app.
3. No Portainer do Umbrel (`http://192.168.0.220:9000`), stack `juntos` (id 3): trocar só a tag e o contexto da imagem do **app** e o `GIT_SHA` para o novo commit; manter o worker e as outras variáveis. Atualizar a stack.
4. Conferir que `http://192.168.0.220:8099/tv/` serve o arquivo `tv-*.js` novo e rodar o teste de controle remoto (`e2e.mjs`).
5. Nas TVs: abrir o juntos. A versão nova entra sozinha quando a TV está parada no catálogo. Se ficar lenta, em Configurações > Efeitos visuais, escolher "Leves".

Para voltar atrás: a imagem anterior do app é a `da293ff`.
