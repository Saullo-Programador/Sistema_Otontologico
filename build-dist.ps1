# Gera o pacote portatil do Sistema Odontologico (Windows, sem Node instalado no cliente).
$ErrorActionPreference = "Stop"

Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "   GERANDO PACOTE PORTATIL: SISTEMA ODONTOLOGICO" -ForegroundColor Cyan
Write-Host "======================================================" -ForegroundColor Cyan

$rootDir = $PSScriptRoot
$distDir = Join-Path $rootDir "dist\SistemaOdontologico"
$zipFile = Join-Path $rootDir "dist\SistemaOdontologico-Portatil.zip"

if (Test-Path $distDir) {
    Write-Host "[-] Limpando pasta dist antiga..." -ForegroundColor Yellow
    Remove-Item -Recurse -Force $distDir
}
if (Test-Path $zipFile) {
    Remove-Item -Force $zipFile
}

New-Item -ItemType Directory -Path $distDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $distDir "engine") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $distDir "logs") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $distDir "data") -Force | Out-Null

Write-Host "[+] Compilando launcher..." -ForegroundColor Green
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
    throw "Compilador C# nao encontrado em $csc."
}
$launcherSrc = Join-Path $rootDir "launcher\Program.cs"
$iconPath = Join-Path $rootDir "launcher\app.ico"
$outputExe = Join-Path $distDir "SistemaOdontologico.exe"

$cscArgs = @("/target:winexe", "/optimize+", "/platform:anycpu", "/out:$outputExe", "/r:System.dll,System.Drawing.dll,System.Windows.Forms.dll")
if (Test-Path $iconPath) { $cscArgs += "/win32icon:$iconPath" }
$cscArgs += $launcherSrc

& $csc $cscArgs
if ($LASTEXITCODE -ne 0) {
    throw "Falha ao compilar o executavel launcher."
}

Write-Host "[+] Copiando motor Node.js portatil..." -ForegroundColor Green
$nodeSystemPath = (Get-Command node).Source
if (-not (Test-Path $nodeSystemPath)) {
    throw "Node.js nao encontrado no sistema para embutir."
}
Copy-Item $nodeSystemPath (Join-Path $distDir "engine\node.exe") -Force

Write-Host "[+] Gerando build do painel Angular..." -ForegroundColor Green
if (-not (Test-Path (Join-Path $rootDir "frontend\node_modules"))) {
    & npm --prefix frontend install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar as dependencias do frontend." }
}
& npm --prefix frontend run build
if ($LASTEXITCODE -ne 0) { throw "Falha ao gerar o build do frontend Angular." }

$frontendBuild = Join-Path $rootDir "frontend\dist\sistema-odontologico-frontend\browser"
if (-not (Test-Path (Join-Path $frontendBuild "index.html"))) {
    throw "Build do frontend Angular nao encontrado em $frontendBuild."
}

Write-Host "[+] Copiando codigo e painel..." -ForegroundColor Green
Copy-Item (Join-Path $rootDir "server.js") $distDir -Force
Copy-Item (Join-Path $rootDir "package.json") $distDir -Force
Copy-Item -Recurse (Join-Path $rootDir "src") $distDir -Force
$uiDir = Join-Path $distDir "ui"
New-Item -ItemType Directory -Path $uiDir -Force | Out-Null
Copy-Item -Recurse -Force (Join-Path $frontendBuild "*") $uiDir

if (Test-Path (Join-Path $rootDir "license.public.txt")) {
    Copy-Item (Join-Path $rootDir "license.public.txt") $distDir -Force
    Write-Host "[+] Chave publica de licenca incluida." -ForegroundColor Green
} else {
    Write-Host "[!] license.public.txt ausente: o pacote sai sem controle de licenca." -ForegroundColor Yellow
}

Write-Host "[+] Copiando dependencias de producao..." -ForegroundColor Green
Copy-Item -Recurse (Join-Path $rootDir "node_modules") $distDir -Force

foreach ($dir in @("data", "data\media", "data\backups", "logs")) {
    $path = Join-Path $distDir $dir
    if (-not (Test-Path $path)) { New-Item -ItemType Directory -Path $path -Force | Out-Null }
}

$shortcutBat = @"
@echo off
chcp 65001 > nul
echo Criando atalho na Area de Trabalho...
powershell -NoProfile -ExecutionPolicy Bypass -Command "`$ws = New-Object -ComObject WScript.Shell; `$exe = Join-Path '%~dp0' 'SistemaOdontologico.exe'; `$s = `$ws.CreateShortcut([System.IO.Path]::Combine([Environment]::GetFolderPath('Desktop'), 'Sistema Odontologico.lnk')); `$s.TargetPath = `$exe; `$s.WorkingDirectory = [System.IO.Path]::GetDirectoryName(`$exe); `$s.IconLocation = (`$exe + ',0'); `$s.Save()"
echo Atalho criado na Area de Trabalho.
timeout /t 3 > nul
"@
Set-Content -Path (Join-Path $distDir "Criar-Atalho.bat") -Value $shortcutBat -Encoding ASCII

$leiaMe = @"
SISTEMA ODONTOLOGICO - GUIA RAPIDO

1. De dois cliques em SistemaOdontologico.exe.
2. O painel abre no navegador padrao.
3. No primeiro acesso, o sistema pede para criar um PIN de 4 a 6 digitos.
   Guarde esse PIN: ele abre o painel desta maquina.
4. O banco de dados fica em data\db.json e os backups em data\backups\.
5. Para abrir o painel novamente, use o icone perto do relogio.
6. WhatsApp: abra Atendimento, clique em Conectar e leia o QR Code com o
   celular da clinica (WhatsApp > Aparelhos conectados). Em Configuracoes >
   Inteligencia artificial, salve a chave da Groq ou do Gemini para a IA
   responder e marcar consultas automaticamente.

Atalho na Area de Trabalho: execute Criar-Atalho.bat.

Licenca: ative conforme o contrato. O sistema funciona apenas neste computador,
escutando em 127.0.0.1 (sem acesso pela rede).
"@
Set-Content -Path (Join-Path $distDir "LEIA-ME.txt") -Value $leiaMe -Encoding UTF8

Write-Host "[+] Gerando ZIP final..." -ForegroundColor Green
Compress-Archive -Path "$distDir\*" -DestinationPath $zipFile -CompressionLevel Optimal

$zipSizeMb = [math]::Round((Get-Item $zipFile).Length / 1MB, 2)
Write-Host ""
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "   PACOTE GERADO COM SUCESSO" -ForegroundColor Green
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "Pasta portatil: $distDir"
Write-Host "Arquivo para envio: $zipFile ($zipSizeMb MB)" -ForegroundColor Yellow
