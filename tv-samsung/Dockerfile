# Instalador do app da TV Samsung. Roda no Docker Desktop que o juntos ja usa:
# baixa a ferramenta oficial do Tizen (CLI do Tizen Studio), cria um
# certificado de autor so seu, empacota o app (.wgt), assina e instala na TV
# pela rede (sdb), com a TV em Modo Desenvolvedor.
#
# Nada daqui vai para a TV alem do app; o certificado fica dentro da imagem.
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates wget zip unzip pciutils locales libssl3 \
 && rm -rf /var/lib/apt/lists/* \
 && locale-gen en_US.UTF-8
ENV LANG=en_US.UTF-8

# O instalador do Tizen se recusa a rodar como root.
RUN useradd -m -s /bin/bash juntos
USER juntos
WORKDIR /home/juntos

ARG TIZEN_CLI=https://download.tizen.org/sdk/Installer/tizen-studio_5.5/web-cli_Tizen_Studio_5.5_ubuntu-64.bin
RUN wget -q -O cli.bin "$TIZEN_CLI" \
 && chmod +x cli.bin \
 && ./cli.bin --accept-license /home/juntos/tizen-studio \
 && rm cli.bin
ENV PATH=${PATH}:/home/juntos/tizen-studio/tools/ide/bin:/home/juntos/tizen-studio/tools

# Certificado de autor proprio (o de distribuidor e o publico do Tizen). As
# senhas vao direto no profiles.xml: sem chaveiro do sistema dentro do
# container, o CLI nao acharia os arquivos .pwd.
RUN tizen certificate -a juntos -p juntoslocal -c BR -s SP -ct SaoPaulo -o juntos -n juntos -e tv@juntos.local -f juntos \
 && tizen security-profiles add -n juntos -a /home/juntos/tizen-studio-data/keystore/author/juntos.p12 -p juntoslocal \
 && sed -i 's|/home/juntos/tizen-studio-data/keystore/author/juntos.pwd|juntoslocal|g' /home/juntos/tizen-studio-data/profile/profiles.xml \
 && sed -i 's|/home/juntos/tizen-studio/tools/certificate-generator/certificates/distributor/tizen-distributor-signer.pwd|tizenpkcs12passfordsigner|g' /home/juntos/tizen-studio-data/profile/profiles.xml

COPY --chown=juntos:juntos widget /home/juntos/widget
COPY --chown=juntos:juntos instalar.sh /home/juntos/instalar.sh
ENTRYPOINT ["/bin/bash", "/home/juntos/instalar.sh"]
