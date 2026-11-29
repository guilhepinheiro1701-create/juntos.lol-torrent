# Umbrel no Acer Nitro 5 (AN515-58)

Este guia transforma o notebook num servidor ligado o tempo todo. O Windows continua disponível para quando você precisar dele.

| Disco | Tamanho no Windows | Função |
|---|---|---|
| C: "Acer" | 475 GB (~512 GB) | **Windows**: não mexer |
| D: (antigo "Jogos", já formatado) | 931 GB (~1 TB) | **umbrelOS**: o instalador apaga e usa este disco inteiro |
| WD Blue 1 TB (externo) | 1 TB | Filmes e downloads (fase 2) |

Depois de pronto, funciona assim:
- **Ligou normal:** abre o Umbrel.
- **Precisa do Windows:** ligue apertando **F12** e escolha o disco do Windows.

---

## ✅ Já feito
- [x] Disco D: formatado. O nome não importa: o instalador apaga.
- [x] BitLocker desativado, então nenhuma chave de recuperação será pedida.

## 1. Antes de começar (no Windows)
- [ ] No **NitroSense**, ative o **limite de carga da bateria em 80%**. Ele protege a bateria com o notebook ligado na tomada o tempo todo. Talvez continue valendo depois da troca de sistema, mas isso não está confirmado.
- [ ] Separe:
  - um **pendrive de 4 GB ou mais** (ele será apagado);
  - um **cabo de rede** ligando o notebook ao roteador (mais garantido que o Wi-Fi na instalação).

> **Sobre o "Intel RST VMD Managed Controller"**: ele aparece no Gerenciador de Dispositivos e **talvez não atrapalhe**. O instalador do umbrelOS, baseado no Debian 12, deve enxergar os discos mesmo assim. Então **tente instalar primeiro sem mexer no VMD**. Se o disco não aparecer, siga o [Plano B](#plano-b-o-instalador-não-mostrou-o-disco-de-1-tb).

## 2. Criar o pendrive de instalação
1. Em **umbrel.com**, baixe o **umbrelOS para PC/x86 (amd64)**, versão **USB installer** (arquivo `.iso`).
2. Baixe e abra o **balenaEtcher** (balena.io/etcher).
3. No Etcher, faça nesta ordem:
   1. **Flash from file**: escolha o `.iso`.
   2. **Select target**: escolha o pendrive, conferindo pelo tamanho.
   3. **Flash**.

## 3. Ajustar a BIOS
1. Reinicie o notebook apertando **F2** sem parar até abrir a BIOS.
2. Aba **Main**: deixe **F12 Boot Menu** em **Enabled**.
3. Aba **Security**:
   1. Use **Set Supervisor Password** para criar uma senha. A Acer exige isso para liberar o Secure Boot. **Anote a senha.**
   2. Deixe **Secure Boot** em **Disabled**. A opção fica na aba Security ou na aba Boot.
4. Aperte **F10** e confirme para salvar e sair.

## 4. Instalar o umbrelOS
1. Com o pendrive e o cabo de rede conectados, ligue o notebook apertando **F12**.
2. Escolha o **pendrive** na lista.
3. No instalador, escolha o disco de **~1 TB (931 GB)**.
   - ⚠️ **Nunca escolha o de ~512 GB (475 GB): é o do Windows.**
   - Se tiver dúvida, compare o tamanho e o modelo de cada disco antes de confirmar.
4. Confirme e aguarde o fim da instalação. Tire o pendrive quando o instalador pedir e reinicie.

## 5. Deixar o Umbrel como padrão
1. Reinicie apertando **F2** e vá até a aba **Boot**.
2. Coloque o disco do Umbrel (o de ~1 TB) **em primeiro** na ordem de inicialização.
3. Aperte **F10** para salvar.

Para usar o Windows depois, ligue apertando **F12** e escolha o disco de ~512 GB.

## 6. Primeiro acesso
1. Em outro aparelho da mesma rede (celular ou PC), abra **`http://umbrel.local`**.
   - Se não abrir, veja o IP do notebook na página ou no app do roteador, na lista de dispositivos, e abra `http://ESSE-IP`.
2. Crie a conta e a senha do Umbrel.
3. Na **App Store** do Umbrel, instale o **Portainer**. É por ele que o juntos vai rodar.
4. **Teste a tampa**: feche o notebook e confira se `umbrel.local` continua abrindo em outro aparelho.

## 7. Cuidados do dia a dia
- **Ventilação**: deixe as saídas de ar livres. Um suporte que eleve o notebook ajuda bastante, e vale limpar as ventoinhas antes de começar.
- **Consumo**: no Linux, a placa NVIDIA pode ficar ligada sem necessidade. Use um medidor de tomada (R$ 40 a 60) na primeira semana. O esperado é **25 a 45 W**, ou seja, **R$ 30 a 50 por mês** na Light.
- **IP fixo**: no roteador, reserve um IP para o notebook (opção "DHCP estático" ou "reserva de IP"). Assim o endereço não muda e o app da TV sempre encontra o servidor.

---

## Plano B: o instalador não mostrou o disco de 1 TB

O motivo é o **VMD** (Intel RST) ligado. Siga **todos** os passos, nesta ordem.

> ⚠️ **Não desligue o VMD direto na BIOS.** Sem estes passos, o Windows passa a dar tela azul (`INACCESSIBLE_BOOT_DEVICE`).

1. Desligue o notebook e ligue o Windows normalmente. Se o pendrive abrir primeiro, use **F12** e escolha o disco do Windows.
2. Abra o **Prompt de Comando como administrador** e rode:
   ```
   bcdedit /set {current} safeboot minimal
   ```
3. Reinicie apertando **F2** para abrir a BIOS.
4. Na aba **Main**, aperte **Ctrl+S** para mostrar as opções escondidas.
5. Mude **VMD Controller** para **Disabled**.
6. Aperte **F10** para salvar. O Windows vai abrir em **Modo de Segurança**.
7. No Modo de Segurança, abra o Prompt como administrador e rode:
   ```
   bcdedit /deletevalue {current} safeboot
   ```
8. Reinicie. O Windows deve abrir normalmente.
9. Volte à **etapa 4**. Agora o instalador enxerga os discos.

> Se a opção **VMD Controller** não aparecer nem com Ctrl+S, pare nesse ponto. Desfaça o passo 2 com `bcdedit /deletevalue {current} safeboot` e reinicie.

---

## Fase 2: o juntos no Umbrel (depois da etapa 6)
Quando o Umbrel estiver funcionando, falta:
- [ ] montar o pacote do juntos (servidor, banco e conversor) para subir pelo Portainer;
- [ ] configurar o **WD Blue** como disco dos filmes;
- [ ] atualizar o app da TV para o endereço novo, refazendo o `instalar-tv.bat` ou digitando o endereço na própria TV.

## Se algo der diferente do guia
Tire uma foto da tela e mande. Os casos mais comuns são:
- o disco não aparece no instalador;
- a opção não existe na BIOS;
- `umbrel.local` não abre.
