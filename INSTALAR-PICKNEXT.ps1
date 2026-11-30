$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pickNext = Join-Path $root 'picknext'
$astraBlock = Join-Path $root 'astrablock'

if (-not (Test-Path (Join-Path $pickNext 'manifest.json'))) {
  throw 'No se encontró la carpeta de PickNext.'
}
if (-not (Test-Path (Join-Path $astraBlock 'manifest.json'))) {
  throw 'No se encontró la carpeta de AstraBlock.'
}

Start-Process 'chrome.exe' 'chrome://extensions/'
Start-Sleep -Milliseconds 800
Start-Process 'explorer.exe' "/select,`"$(Join-Path $pickNext 'manifest.json')`""
Start-Sleep -Milliseconds 500
Start-Process 'explorer.exe' "/select,`"$(Join-Path $astraBlock 'manifest.json')`""

Write-Host ''
Write-Host 'PickNext está listo para instalar.' -ForegroundColor Magenta
Write-Host '1. Activá Modo de desarrollador en Chrome.'
Write-Host '2. Elegí Cargar descomprimida y seleccioná la carpeta picknext.'
Write-Host '3. Repetí el paso con la carpeta astrablock.'

