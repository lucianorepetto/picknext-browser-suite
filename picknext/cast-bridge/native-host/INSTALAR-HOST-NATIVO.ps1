$ErrorActionPreference = 'Stop'
$hostRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$bridgeRoot = Split-Path -Parent $hostRoot
$publishDir = Join-Path $hostRoot 'bin'
$project = Join-Path $hostRoot 'CineShieldNativeHost.csproj'

dotnet publish $project -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -o $publishDir

$exe = Join-Path $publishDir 'CineShieldNativeHost.exe'
$manifest = Join-Path $hostRoot 'com.cineshield.castbridge.json'
$definition = @{
  name = 'com.cineshield.castbridge'
  description = 'PickNext Cast Bridge'
  path = $exe
  type = 'stdio'
  allowed_origins = @('chrome-extension://affajpgccimlopeoiejjcghdoldnlmao/')
} | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText($manifest, $definition, [Text.UTF8Encoding]::new($false))

$registry = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.cineshield.castbridge'
New-Item -Path $registry -Force | Out-Null
Set-Item -Path $registry -Value $manifest
Write-Host 'PickNext Cast Bridge quedó integrado con Chrome.' -ForegroundColor Green
