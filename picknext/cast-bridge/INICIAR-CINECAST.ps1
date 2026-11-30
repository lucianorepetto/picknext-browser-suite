$ErrorActionPreference = 'Stop'
$bridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $bridgeDir
if (-not (Test-Path -LiteralPath (Join-Path $bridgeDir 'node_modules'))) {
  npm install
}
npm start
