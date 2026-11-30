# juntos na TV Samsung

O app da TV tem visual de streaming: menu lateral, destaque grande no topo, fileiras de cartazes, Top 10, "Continuar assistindo", "Minha lista", busca com teclado na tela e player próprio para o controle remoto. Ele mostra o seu servidor juntos, que roda no Umbrel (`http://192.168.0.219:8099`).

Foi feito para a UN43AU7700 (Tizen 6.0, de 2021) e deve servir em qualquer Samsung de 2018 para cá.

## Jeito 1: instalar o app (recomendado)

O app fica em Apps, com ícone, e abre direto em tela cheia.

1. Confira que o Umbrel está ligado e que `http://192.168.0.219:8099` abre. No PC que vai instalar, deixe o Docker Desktop aberto (ele só empacota o app).
2. Rode **`instalar-tv.bat`**. Ele mostra o endereço deste PC (só para a instalação) e explica o resto:
   - na TV, aperte **Home** e entre em **Apps**;
   - digite **1 2 3 4 5** no controle (no controle sem números, abra o teclado pelo botão **123**);
   - ligue o **Developer mode** (**ON**) e, em **Host PC IP**, digite o endereço que o script mostrou;
   - **desligue e ligue a TV** (segure o botão de energia até ela reiniciar);
   - digite no script o IP da TV. Ele fica em Configurações › Geral › Rede › Status da rede › Configurações de IP.
3. Na primeira vez, o script baixa a ferramenta oficial do Tizen dentro do Docker (uns 300 MB). Em seguida empacota o app, assina com um certificado só seu e o instala na TV pela rede.
4. Na TV, abra **Home › Apps › juntos**.

**Atualizações:** as telas vêm do servidor, então chegam sozinhas: ao abrir o app ou, se ele já estiver aberto, depois de 1 minuto parado no catálogo. Nunca durante um filme. Só mudanças na tela de conexão pedem o `instalar-tv.bat` de novo.

**Servidor dormindo:** o app continua tentando e conecta sozinho quando ele acordar.

O app da TV abre o Umbrel, `192.168.0.219:8099`. Para outro servidor: `instalar-tv.ps1 -Servidor IP:8099`. Reinstalar com outro endereço substitui o que a TV tinha guardado. Se o IP do Umbrel mudar, o app pede o endereço novo na própria TV; para evitar, reserve o IP do Umbrel no roteador.

## Jeito 2: sem instalar nada

No navegador da TV (**Internet**), abra `http://192.168.0.219:8099/tv/`. É o mesmo app, só que dentro do navegador.

## Controle remoto

| Tecla | No catálogo | No player |
|---|---|---|
| Setas | navegam | ◀ ▶ voltam ou avançam 10 s; ▲ abre áudio e legendas |
| OK | abre / confirma | pausa / continua |
| Voltar | volta à tela anterior; no início, abre o menu | sai do vídeo |
| ⏪ ⏩ | — | 30 s para trás / para frente |

## O que tem

- **Início**: Continuar assistindo, Minha lista, Top 10 filmes e séries, e fileiras por gênero.
- **Filmes** e **Séries**: catálogos completos por gênero.
- **Detalhes**: classificação indicativa, nota, duração, elenco, trailer, Minha lista, temporadas e episódios com progresso.
- **Player**:
  - escolhe sozinho o áudio em português quando o arquivo tem;
  - liga a legenda em português quando o áudio não é em português;
  - lembra onde você parou.
- **Configurações**: qualidade preferida (Full HD é o padrão), dublado ou legendado, e legendas automáticas.

Para escolher a fonte, o app usa o mesmo motor do site: confere quais fontes estão vivas e abre três ao mesmo tempo, ficando com a primeira que responder.

## Problemas

- **"Não encontrei o servidor"**: o Umbrel está desligado ou dormindo (veja o app juntos Energia), ou a TV está em outra rede (Wi-Fi de convidados, por exemplo).
- **O script não conecta na TV**: confira se o Developer mode está ON com o IP deste PC e se a TV foi reiniciada depois disso.
- **O app sumiu depois de meses**: apps de Developer mode podem expirar. Rode o `instalar-tv.bat` de novo.
