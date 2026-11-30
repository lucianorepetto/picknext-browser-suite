$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$bridge = Join-Path $root 'picknext\cast-bridge'
$nativeInstaller = Join-Path $bridge 'native-host\INSTALAR-HOST-NATIVO.ps1'

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'Instalá Node.js LTS y ejecutá este archivo nuevamente.'
}
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
  throw 'Instalá .NET 8 y ejecutá este archivo nuevamente.'
}

Push-Location $bridge
try {
  npm ci --omit=dev
} finally {
  Pop-Location
}

& $nativeInstaller
Write-Host 'La transmisión local quedó preparada.' -ForegroundColor Green

