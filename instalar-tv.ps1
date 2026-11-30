# Instala o app do juntos na TV Samsung (Tizen), pela rede.
#
# O que acontece:
#   1. descobre o endereco deste PC na rede (a TV so aceita instalacao vinda
#      dele); o app da TV abre o servidor juntos no Umbrel (192.168.0.219);
#   2. guia o Modo Desenvolvedor da TV, que e o que deixa instalar um app
#      que nao veio da loja;
#   3. num container do Docker (o mesmo Docker do juntos), baixa a
#      ferramenta oficial do Tizen, empacota e assina o app e manda para a TV.
#
# Nada e instalado no Windows. A primeira vez baixa uns 300 MB (a ferramenta
# do Tizen); as seguintes reaproveitam.

param(
    # Onde o juntos roda. Desde a mudanca para o Umbrel, e ele, e nao este PC.
    # Para outro endereco: instalar-tv.ps1 -Servidor 192.168.0.50:8099
    [string]$Servidor = '192.168.0.219:8099'
)

$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot

function Ok($texto)    { Write-Host "  [ok] $texto" -ForegroundColor Green }
function Passo($texto) { Write-Host "  [..] $texto" -ForegroundColor Gray }
function Erro($texto)  { Write-Host "  [x]  $texto" -ForegroundColor Red }
function Nota($texto)  { Write-Host "       $texto" -ForegroundColor DarkGray }
function Destaque($texto) { Write-Host "       $texto" -ForegroundColor White }
function Fim($codigo) {
    Write-Host ''
    Read-Host '  Pressione Enter para fechar' | Out-Null
    exit $codigo
}

Write-Host ''
Write-Host '  juntos.lol - app para TV Samsung' -ForegroundColor White
Write-Host ''

# --- Docker -----------------------------------------------------------------
$saida = @(& docker version --format '{{.Server.Version}}' 2>&1)
if ($LASTEXITCODE -ne 0) {
    Erro 'O Docker Desktop nao esta rodando.'
    Nota 'Abra o Docker Desktop, espere a baleia parar de se mexer e rode de novo.'
    Fim 1
}
Ok 'Docker de pe.'

# --- Endereco deste PC ------------------------------------------------------
function EnderecosDaRede {
    try {
        $nome = [System.Net.Dns]::GetHostName()
        return @([System.Net.Dns]::GetHostAddresses($nome) |
            Where-Object { $_.AddressFamily -eq 'InterNetwork' } |
            ForEach-Object { $_.IPAddressToString } |
            Where-Object { $_ -match '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)' } |
            Select-Object -Unique)
    } catch {
        return @()
    }
}

function PareceIP($texto) {
    if ($texto -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { return $false }
    foreach ($parte in $texto.Split('.')) { if ([int]$parte -gt 255) { return $false } }
    return $true
}

$meus = @(EnderecosDaRede)
$pc = ''
if ($meus.Count -eq 1) {
    $pc = $meus[0]
} elseif ($meus.Count -gt 1) {
    Write-Host ''
    Nota 'Este PC tem mais de um endereco na rede:'
    for ($i = 0; $i -lt $meus.Count; $i++) { Destaque "  $($i + 1)) $($meus[$i])" }
    Nota 'O certo costuma ser o que comeca igual ao da TV (ex.: 192.168.0.x).'
    $escolha = Read-Host '  Qual numero'
    $n = 0
    if ([int]::TryParse($escolha, [ref]$n) -and $n -ge 1 -and $n -le $meus.Count) { $pc = $meus[$n - 1] }
}
if (-not $pc) {
    $pc = (Read-Host '  Nao achei o endereco deste PC. Digite (veja no ipconfig, "Endereco IPv4")').Trim()
}
if (-not (PareceIP $pc)) { Erro "Endereco invalido: $pc"; Fim 1 }
Ok "Este PC: $pc (so para instalar; e o Host PC IP da TV)"
Ok "Servidor juntos: o app da TV vai abrir http://${Servidor}/tv/"

# --- Modo Desenvolvedor -----------------------------------------------------
Write-Host ''
Write-Host '  Na TV, ligue o Modo Desenvolvedor (so uma vez):' -ForegroundColor White
Nota '  1. Aperte Home no controle e va em Apps.'
Nota '  2. Ja dentro de Apps, digite 1 2 3 4 5 no controle'
Nota '     (no controle sem numeros: use o botao 123 para abrir o teclado).'
Nota '  3. Em "Developer mode" escolha ON.'
Destaque "  4. Em ""Host PC IP"" digite:  $pc"
Nota '  5. OK, e DESLIGUE e LIGUE a TV (segure o botao de energia ate reiniciar).'
Write-Host ''
Nota 'O endereco da TV fica em: Configuracoes > Geral > Rede > Status da rede >'
Nota 'Configuracoes de IP > Endereco IP.'
Write-Host ''
$tv = (Read-Host '  Endereco IP da TV').Trim()
if (-not (PareceIP $tv)) { Erro "Endereco invalido: $tv"; Fim 1 }

# --- Ferramenta do Tizen (imagem do Docker) ---------------------------------
Write-Host ''
Passo 'Preparando a ferramenta do Tizen (a primeira vez demora alguns minutos)...'
& docker build -t juntos-tv-instalador "$PSScriptRoot\tv-samsung"
if ($LASTEXITCODE -ne 0) {
    Erro 'Nao consegui preparar a ferramenta do Tizen.'
    Nota 'Confira a internet e rode de novo. Se repetir, mande esta janela.'
    Fim 1
}
Ok 'Ferramenta pronta.'

# --- Empacota e instala -----------------------------------------------------
$saidaDir = Join-Path $PSScriptRoot 'tv-samsung\saida'
New-Item -ItemType Directory -Force -Path $saidaDir | Out-Null
Write-Host ''
& docker run --rm -e "TV_IP=$tv" -e "SERVER=$Servidor" -v "${saidaDir}:/out" juntos-tv-instalador
$codigo = $LASTEXITCODE
Write-Host ''
if ($codigo -eq 0) {
    Ok 'Pronto! Na TV: Home > Apps > juntos (role ate o fim da lista).'
    Nota 'Dica: segure OK em cima do app para mover para o inicio da barra.'
    Nota "O Umbrel ($Servidor) precisa estar ligado e acordado para o app abrir."
    Write-Host ''
    Nota 'Se o IP do Umbrel mudar um dia, o app pergunta o endereco novo na TV;'
    Nota 'para evitar, reserve o IP do Umbrel no roteador (DHCP fixo).'
    Fim 0
}
if ($codigo -eq 4) {
    Nota 'A TV recusou a conexao. Os motivos de sempre:'
    Nota ' - o Modo Desenvolvedor nao esta ON, ou o Host PC IP nao e este PC;'
    Nota ' - a TV nao foi reiniciada depois de ligar o Modo Desenvolvedor;'
    Nota ' - TV e PC em redes diferentes (ex.: Wi-Fi de convidados).'
}
if ($codigo -eq 5) {
    Nota 'A TV nao aceitou o app. Tente: desligar e ligar a TV e rodar de novo.'
    Nota "O pacote ficou em $saidaDir\juntos.wgt, se quiser instalar de outro jeito."
}
Fim $codigo
