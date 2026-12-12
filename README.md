# Synq

Minimalist Obsidian & Pearl-White 1-on-1 chat, live presence, **auto-gaming detection**, voice-to-status, synced profile avatars, photo messages, and hangout countdowns built with **Rust + Tauri v2** and a headless **Cloudflare Workers** relay.

## Quick Start (Windows)

1. **Update your Cloudflare API Relay (`ali`)** so avatars & photos sync too:
   ```powershell
   py deploy_synq_api.py
   ```
2. **Launch the Synq Desktop App** (pre-configured for `wss://ali.aligholimj1.workers.dev/ws`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\run_synq.ps1
   ```
   *(First time only, install Tauri CLI if needed: `cargo install tauri-cli --version "^2"`)*
3. Enter your **Display Name**, upload your **Profile Picture**, use the same **Shared Room Code** (e.g. `VESPER-01`) on both PCs, and click **Save & Connect**.
