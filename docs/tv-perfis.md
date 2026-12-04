# App da TV: travadas, foco, perfis, categorias e produtoras

Continuação de `docs/tv-vidro-liquido.md`. O app das TVs carrega `/tv/` do servidor. Por isso, atualizar o servidor muda a TV antiga e a nova sem reinstalar nada. O modo leve da TV antiga continua igual.

## 1. Travadas e atraso

### O que o vídeo da TV mostrou

Do vídeo (10 s, 60 quadros por segundo; quadros em `docs/comparacao-tv/perfis/00-video-tv-antes.jpg`, só local):
- a tela "Conectando ao servidor" fica cerca de 2 s;
- o destaque aparece sem arte e a arte chega cerca de 1 s depois;
- ao descer, as fileiras aparecem com capas vazias, que só depois se enchem.

### O que a medida mostrou

Medido no Chrome, com a CPU 6 vezes mais lenta e o user agent da Samsung de 2021 (nível leve), sobre o Umbrel com a versão `4d1314d`.

| Causa | Medida |
|---|---|
| As listas vinham de `tmdb.elfhosted.com`, pela internet. | ~2 s por lista. São 12 fileiras, 3 por vez: 5,7 a 7,8 s até todas as fileiras. |
| A primeira vez que o Umbrel serve uma capa, ele a busca no TMDB. | 200 a 650 ms por capa. Depois, 6 ms. |
| As capas só eram pedidas a 400 px da tela. | A fileira seguinte chegava vazia. |
| Cada parada num título refazia a luz ambiente e o vidro do menu, decodificando a arte no thread principal. | `getImageData` 139 ms + `toDataURL` 102 ms. Fica uma tarefa longa de 64 a 185 ms, justo quando a pessoa aperta a próxima tecla. Era a travada. |
| Um observador acompanhava cada capa (~150 alvos) a cada quadro de animação. | 607 ms de CPU na navegação medida. |
| No nível leve, a luz ambiente e a cor do brilho eram calculadas e depois escondidas pelo CSS. | Trabalho jogado fora. |

### O que mudou

- **Cópia do catálogo no servidor** (`internal/httpapi/catalog.go`, `/api/catalog/...`):
  - a TV pede as listas ao Umbrel, que guarda cada uma em disco;
  - com mais de 30 min, entrega a cópia e busca a nova por trás;
  - renova sozinho, a cada 20 min, as listas usadas nos últimos 3 dias;
  - ao baixar uma lista, já baixa as capas dela (e os fundos do topo);
  - se o servidor falhar, a TV busca direto na internet, como antes.
- **Capas por fileira:** um alvo por fileira, e as capas são pedidas com a fileira a ~3 fileiras de distância.
- **Destaque parado longe do topo:** a arte do destaque fica escondida lá, então não é trocada.
- **Vidro do menu quando ninguém está mexendo:** é calculado 1,2 s depois de o destaque parar, num momento ocioso, ou na hora em que o menu abre.
- **Nível leve:** não calcula mais a luz nem a cor.
- **Abertura:** antes de "Quem está assistindo?", a tela com a marca baixa as primeiras listas, as artes do destaque, as capas que aparecem sem rolar e as fotos dos perfis. Fica no mínimo 1,4 s e no máximo 7 s. Quando a página recarrega sozinha (versão nova), dura até 2,5 s e volta direto ao mesmo perfil.

### Antes e depois

Mesma máquina e mesmo método (`lag.mjs`: perfil novo, CPU 6×, user agent Tizen 6). Depois, com o servidor Go novo rodando localmente.

| | Antes (`4d1314d`, Umbrel) | Depois |
|---|---|---|
| Primeira capa na tela, primeira abertura | 2,5 a 2,9 s | 0,08 a 0,18 s depois do OK no perfil (a abertura leva ~2 s, já baixando) |
| Todas as fileiras do início | 5,7 a 7,8 s | 0,19 a 0,44 s depois do OK |
| Tarefas longas (> 50 ms) navegando, 22 teclas | 1 (64 a 185 ms) | 0 |
| Tecla até o quadro (mediana / p90) | 19–21 / 27–31 ms | 20 / 31 ms |
| CPU nas decodificações de arte | 241 ms | ~10 ms |
| CPU do observador de imagens | 607 ms | 64 ms |

O tempo de cada tecla já era bom no emulador. O que se sentia como atraso eram as tarefas longas depois das paradas e as capas chegando tarde. Não foi medido na TV de verdade.

## 2. Botões pretos no foco

Duas regras de CSS ganhavam da regra do foco (`.tv-btn:focus` deixa o botão branco com texto preto):
- **Ponteiro/hover** (`html.tv-pointer .tv-btn:hover`): o fundo ficava 26% branco com o texto preto do foco. Valia para Assistir, Trailer, Minha lista, os botões redondos e as opções de Configurações.
- **Vidro no nível leve** (`html.fx-lite .tv-glass`): na TV antiga, os botões de vidro em foco ficavam cinza-escuro com texto preto, mesmo sem ponteiro.

Agora o hover só vale fora do foco, e o vidro do leve também. A varredura `focosweep.mjs` foca cada botão de cada tela (perfis, início, título, menu, Configurações, Buscar) nos três níveis, com e sem ponteiro:

| Versão | Verificados | Problemas |
|---|---|---|
| `4d1314d` (instalada) | 642 | 59 |
| Depois | 684 | 0 |

## 3. Perfis

- **Na TV:** "Quem está assistindo?" aparece depois da abertura. Para trocar de perfil, use o último item do menu (a foto e o nome). Cada TV pode ter até 6 perfis.
- **Dados de cada perfil:** "Continuar assistindo", "Minha lista" e as recomendações ficam separados. Cada perfil grava em chaves próprias do navegador (`ss.recents.v1@<perfil>`), definidas em `web/src/profileScope.ts`.
- **Migração:** na primeira abertura, o que a TV já tinha vira o perfil **Principal**. Ele continua usando as chaves antigas, então nada é copiado nem apagado. O Principal não pode ser apagado. Apagar outro perfil apaga as chaves dele.
- **Recomendações:** fileiras "Porque você assistiu X" e "Parecidos com X", do gênero dos últimos títulos que o perfil viu ou marcou. Elas não repetem o que ele já viu.
- **Avatares prontos:** 16 ilustrações do **Open Peeps** (Pablo Stanley, licença CC0), geradas uma vez com a DiceBear e guardadas como SVG em `web/src/tv/avatar-art/` (veja `LICENCA.md`).
- **Foto pelo celular:**
  1. A TV pede um código ao servidor (`POST /api/profile-photos/tokens`) e mostra um QR com `http://<servidor>/foto/<código>`. O QR é gerado pela biblioteca `qrcode-generator`, MIT.
  2. A página do celular reduz a foto e envia (`POST /api/profile-photos/upload/<código>`).
  3. A TV pergunta a cada 2 s pelo código e atualiza sozinha.
- **Proteções do envio** (`internal/httpapi/profilephoto.go`):
  - o código tem 128 bits aleatórios, vale 10 min e serve para uma foto só (fica gasto antes de gravar, então dois envios juntos não passam);
  - no máximo 32 códigos abertos;
  - envio de até 12 MB e imagem de até 50 megapixels;
  - só JPEG, PNG ou GIF de verdade (o servidor decodifica);
  - o servidor endireita a foto pelo EXIF, recorta o quadrado do meio, reduz para 512×512 e grava um JPEG novo, sem os dados da câmera, com nome aleatório;
  - só aceita pedidos vindos direto de um endereço local (privado, loopback ou link-local) e recusa qualquer pedido com cabeçalho de proxy ou túnel (`X-Forwarded-For`, `Cf-Connecting-Ip` etc.), para que um túnel na mesma máquina não abra isso para a internet.

## 4. Categorias e produtoras

Referências: as categorias da Netflix e os cartões de marca da Disney+ (`docs/referencias-netflix/FONTES.md`).

- **Categorias** (Ação, Comédia, Policial, Suspense, Terror e outras, 16 no total):
  - o banner é a arte de um título do gênero, tingida com a cor da categoria, com o nome grande;
  - a arte vem do servidor (`/api/catalog-art/...`), que manda só as 4 primeiras de cada gênero em vez da lista inteira, e é pedida quando a fileira chega perto;
  - o cartão abre uma página com os filmes e as séries do gênero.
- **Produtoras e canais:** Pixar, Disney, Disney Animation, Marvel Studios, Lucasfilm, DreamWorks, Illumination, Studio Ghibli, HBO, Netflix, Warner Bros., Universal, Paramount, A24 e Blumhouse.
  - Os títulos vêm da **Wikidata**, sem chave: os mais conhecidos de cada produtora, ligados por produção (P272), exibição original (P449) ou, para filmes, distribuição (P750). Cada ficha vem do catálogo, pela cópia do servidor. A lista fica guardada uma semana e é montada 30 s depois de o servidor ligar.
  - O **logotipo** de cada uma é o da Wikidata (P154), baixado do Wikimedia Commons como PNG e guardado. A TV mostra todos em branco, menos o da Marvel, que já é letra branca em caixa vermelha.
- **Chave do TMDB:** não é necessária. Com uma chave gratuita, as listas das produtoras poderiam vir do próprio TMDB, ordenadas por popularidade no Brasil e com os lançamentos mais novos. A Wikidata ordena pelos mais conhecidos de todos os tempos.

## 5. Testes

- Go: `go vet ./...` e `go test ./...` passam, com testes novos de catálogo, banners, produtoras, logos e fotos (fluxo, uso único, validade, só rede local, arquivo que não é imagem, tamanho, nomes inválidos e EXIF). Rodados num contêiner `golang:1.26`.
- Web: `tsc -b`, `oxlint` e os 877 testes passam (novos: migração, listas por perfil, apagar perfil, fotos de fora recusadas, tela de perfis, QR e recomendações).
- `perfis.mjs`, com o servidor Go novo e o controle, deu TUDO OK. O roteiro passa por:
  - a abertura e a escolha de perfil;
  - um perfil novo, com o nome digitado no teclado da tela;
  - a foto enviada por uma página de celular, chegando na TV sozinha;
  - as listas separadas e a do Principal mantida;
  - as categorias, as produtoras e a página da Pixar;
  - a troca de perfil pelo menu;
  - nenhum erro na página.
- `e2e.mjs`, com a interface nova sobre o Umbrel, deu TUDO OK: "Continuar assistindo", a retomada do Sintel em 5:00 e o Voltar no player.
- Capturas em `docs/comparacao-tv/perfis/` (só locais).

## 6. Instalar

Igual à vez anterior (`docs/tv-vidro-liquido.md`, seção 5). Desta vez o servidor também muda (Go), por isso a imagem do app precisa ser montada de novo pelo CI. Dados novos em `/data`: `catalog/`, `studios/` e `profile-photos/`.

Para voltar atrás: a imagem do app `4d1314d`. Os perfis criados ficam guardados na TV e são ignorados pela versão antiga. O histórico do Principal nunca saiu das chaves antigas.
