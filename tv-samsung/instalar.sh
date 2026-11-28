#!/bin/bash
# Dentro do container: empacota o app com o endereco do servidor e instala.
#   TV_IP   endereco da TV na rede (obrigatorio para instalar)
#   SERVER  endereco do PC com o juntos, ex. 192.168.0.10:8099
set -u

say() { printf '  %s\n' "$*"; }

if [ -z "${SERVER:-}" ]; then say '[x] Falta o endereco do servidor (SERVER).'; exit 2; fi

work=$(mktemp -d)
cp -r /home/juntos/widget/. "$work/"
sed -i "s|__JUNTOS_SERVER__|${SERVER}|g" "$work/index.html"

say '[..] Empacotando e assinando o app...'
if ! tizen package -t wgt -s juntos -- "$work" > /tmp/package.log 2>&1; then
  cat /tmp/package.log
  say '[x] Nao consegui empacotar o app.'
  exit 3
fi
wgt=$(ls "$work"/*.wgt 2>/dev/null | head -n 1)
if [ -z "$wgt" ]; then cat /tmp/package.log; say '[x] O pacote .wgt nao foi gerado.'; exit 3; fi
cp "$wgt" "$work/juntos.wgt" 2>/dev/null || true
if [ -d /out ]; then cp "$wgt" /out/juntos.wgt && say '[ok] Copia do pacote em tv-samsung\saida\juntos.wgt'; fi

if [ -z "${TV_IP:-}" ]; then say '[ok] Pacote pronto (sem TV_IP, nao instalei).'; exit 0; fi

say "[..] Conectando na TV em ${TV_IP}..."
sdb kill-server >/dev/null 2>&1
sdb start-server >/dev/null 2>&1
out=$(sdb connect "$TV_IP" 2>&1)
echo "    $out"
sleep 2
name=$(sdb devices | grep -F "$TV_IP" | awk '{print $3}' | head -n 1)
state=$(sdb devices | grep -F "$TV_IP" | awk '{print $2}' | head -n 1)
if [ -z "$name" ] || [ "$state" != "device" ]; then
  sdb devices
  say '[x] A TV nao aceitou a conexao.'
  say '    Confira: Modo Desenvolvedor LIGADO, o IP do PC certo nele, e a TV reiniciada depois.'
  exit 4
fi

say "[..] Instalando na TV (${name})..."
if ! tizen install -n "$wgt" -t "$name" 2>&1 | tee /tmp/install.log; then
  say '[x] A instalacao falhou.'
  exit 5
fi
if grep -qi 'fail\|error' /tmp/install.log && ! grep -qi 'installed' /tmp/install.log; then
  say '[x] A TV recusou a instalacao (veja as linhas acima).'
  exit 5
fi
say '[ok] Instalado! Na TV: botao Home > Apps > juntos.'
