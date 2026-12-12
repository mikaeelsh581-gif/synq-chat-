$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = Join-Path $Root "synq-app"

Set-Location $AppDir
Write-Host "==> Launching Synq Desktop App (Rust + Tauri v2)..." -ForegroundColor White
Write-Host "    Connected by default to: wss://ali.aligholimj1.workers.dev/ws" -ForegroundColor Gray
cargo tauri dev
