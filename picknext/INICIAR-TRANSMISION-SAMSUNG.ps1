$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcher = Join-Path $projectDir 'cast-bridge\INICIAR-CINECAST.ps1'
& $launcher
