#!/usr/bin/env python3
"""
Synq Headless API & WebSocket Relay — One-File Cloudflare Auto-Deployer
Supports real-time chat, photos, synced profile avatars, auto-gaming status, and synced timers.
"""

import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

DEFAULT_WORKER_NAME = "ali"

WORKER_JS = r"""// Synq Headless API & WebSocket Relay Worker (No Website UI)
const MAX_HISTORY = 150;

class RoomCore {
  constructor(storage = null) {
    this.storage = storage;
    this.sessions = new Map();
    this.loaded = false;
    this.roomData = { peers: {}, messages: [], schedules: [] };
  }

  async ensureLoaded() {
    if (this.loaded) return;
    if (this.storage) {
      const saved = await this.storage.get('room_data');
      if (saved && typeof saved === 'object') {
        this.roomData = {
          peers: saved.peers || {},
          messages: saved.messages || [],
          schedules: saved.schedules || [],
        };
        for (const peer of Object.values(this.roomData.peers)) {
          peer.status = 'offline';
        }
      }
    }
    this.loaded = true;
  }

  async persist() {
    if (this.storage) {
      try {
        await this.storage.put('room_data', this.roomData);
      } catch (_) {
        // Trim oldest messages if storage size limit is approached
        if (this.roomData.messages.length > 40) {
          this.roomData.messages = this.roomData.messages.slice(-40);
          try { await this.storage.put('room_data', this.roomData); } catch (_) {}
        }
      }
    }
  }

  broadcast(packet) {
    const payload = JSON.stringify(packet);
    for (const ws of this.sessions.keys()) {
      try { ws.send(payload); } catch (_) {}
    }
  }

  async handleSocket(request, waitUntilFn = null) {
    await this.ensureLoaded();
    const url = new URL(request.url);
    const defaultRoom = (url.searchParams.get('room') || 'VESPER-01').trim().toUpperCase();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    server.accept();
    this.sessions.set(server, { userId: null, displayName: 'Friend', roomCode: defaultRoom });

    const runAsync = (p) => { if (typeof waitUntilFn === 'function') waitUntilFn(p); };
    server.addEventListener('message', (event) => runAsync(this.handleMessage(server, event.data)));
    const onDisconnect = () => runAsync(this.handleDisconnect(server));
    server.addEventListener('close', onDisconnect);
    server.addEventListener('error', onDisconnect);

    return new Response(null, { status: 101, webSocket: client });
  }

  async handleMessage(ws, raw) {
    await this.ensureLoaded();
    let packet;
    try {
      packet = JSON.parse(typeof raw === 'string' ? raw : '');
    } catch (_) {
      return;
    }

    const meta = this.sessions.get(ws);
    if (!meta || !packet || !packet.type) return;

    const nowIso = new Date().toISOString();

    switch (packet.type) {
      case 'join': {
        const roomCode = (packet.room_code || meta.roomCode || 'VESPER-01').trim().toUpperCase();
        const userId = (packet.user_id || '').trim();
        const displayName = (packet.display_name || 'Friend').trim() || 'Friend';
        if (!userId) return;

        meta.roomCode = roomCode;
        meta.userId = userId;
        meta.displayName = displayName;

        const existing = this.roomData.peers[userId];
        const presence = existing
          ? {
              ...existing,
              display_name: displayName,
              avatar_data: packet.avatar_data !== undefined ? packet.avatar_data : existing.avatar_data || null,
              status: existing.status === 'offline' ? 'online' : existing.status,
              last_seen: nowIso,
            }
          : {
              user_id: userId,
              display_name: displayName,
              status: 'online',
              location: 'At Desk',
              custom_note: '',
              avatar_data: packet.avatar_data || null,
              return_at: null,
              last_seen: nowIso,
              updated_via_voice: false,
            };

        this.roomData.peers[userId] = presence;
        await this.persist();

        ws.send(JSON.stringify({
          type: 'room_snapshot',
          room_code: roomCode,
          peers: Object.values(this.roomData.peers),
          messages: this.roomData.messages,
          schedules: this.roomData.schedules,
        }));
        this.broadcast({ type: 'presence_changed', presence });
        break;
      }

      case 'send_message': {
        const body = (packet.body || '').trim();
        const imageData = packet.image_data || null;
        if ((!body && !imageData) || !meta.userId) return;
        const msg = {
          id: crypto.randomUUID(),
          sender_id: meta.userId,
          sender_name: meta.displayName,
          body,
          image_data: imageData,
          timestamp: nowIso,
          read_by: [meta.userId],
        };
        this.roomData.messages.push(msg);
        if (this.roomData.messages.length > MAX_HISTORY) {
          this.roomData.messages = this.roomData.messages.slice(-MAX_HISTORY);
        }
        if (this.roomData.peers[meta.userId]) {
          this.roomData.peers[meta.userId].last_seen = nowIso;
        }
        await this.persist();
        this.broadcast({ type: 'message_received', message: msg });
        break;
      }

      case 'mark_read': {
        if (!meta.userId || !Array.isArray(packet.message_ids)) return;
        const updated = [];
        for (const msg of this.roomData.messages) {
          if (packet.message_ids.includes(msg.id) && !msg.read_by.includes(meta.userId)) {
            msg.read_by.push(meta.userId);
            updated.push(msg.id);
          }
        }
        if (updated.length > 0) {
          await this.persist();
          this.broadcast({ type: 'messages_read', reader_id: meta.userId, message_ids: updated });
        }
        break;
      }

      case 'typing': {
        if (!meta.userId) return;
        this.broadcast({
          type: 'peer_typing',
          user_id: meta.userId,
          display_name: meta.displayName,
          is_typing: Boolean(packet.is_typing),
        });
        break;
      }

      case 'update_presence': {
        if (!meta.userId) return;
        const prev = this.roomData.peers[meta.userId] || {};
        const presence = {
          user_id: meta.userId,
          display_name: meta.displayName,
          status: packet.status || 'online',
          location: (packet.location || '').trim(),
          custom_note: (packet.custom_note || '').trim(),
          avatar_data: packet.avatar_data !== undefined ? packet.avatar_data : prev.avatar_data || null,
          return_at: packet.return_at || null,
          last_seen: nowIso,
          updated_via_voice: Boolean(packet.updated_via_voice),
        };
        this.roomData.peers[meta.userId] = presence;
        await this.persist();
        this.broadcast({ type: 'presence_changed', presence });
        break;
      }

      case 'create_schedule': {
        if (!meta.userId) return;
        const schedule = {
          id: crypto.randomUUID(),
          title: (packet.title || 'Synced Hangout').trim() || 'Synced Hangout',
          note: (packet.note || '').trim(),
          scheduled_for: packet.scheduled_for || nowIso,
          created_by: meta.userId,
          created_by_name: meta.displayName,
          status: 'pending',
          created_at: nowIso,
        };
        this.roomData.schedules.push(schedule);
        await this.persist();
        this.broadcast({ type: 'schedule_upserted', schedule });
        break;
      }

      case 'respond_schedule': {
        const sched = this.roomData.schedules.find((s) => s.id === packet.schedule_id);
        if (!sched) return;
        sched.status = packet.status || sched.status;
        if (packet.snooze_minutes && Number(packet.snooze_minutes) > 0) {
          const nextMs = new Date(sched.scheduled_for).getTime() + Number(packet.snooze_minutes) * 60000;
          sched.scheduled_for = new Date(nextMs).toISOString();
        }
        await this.persist();
        this.broadcast({ type: 'schedule_upserted', schedule: sched });
        break;
      }

      case 'cancel_schedule': {
        this.roomData.schedules = this.roomData.schedules.filter((s) => s.id !== packet.schedule_id);
        await this.persist();
        this.broadcast({ type: 'schedule_removed', schedule_id: packet.schedule_id });
        break;
      }

      case 'nudge': {
        if (!meta.userId) return;
        this.broadcast({
          type: 'nudge_received',
          from_user_id: meta.userId,
          from_name: meta.displayName,
          reason: (packet.reason || '').trim(),
          timestamp: nowIso,
        });
        break;
      }

      case 'heartbeat': {
        if (meta.userId && this.roomData.peers[meta.userId]) {
          this.roomData.peers[meta.userId].last_seen = nowIso;
        }
        break;
      }
    }
  }

  async handleDisconnect(ws) {
    const meta = this.sessions.get(ws);
    this.sessions.delete(ws);
    if (!meta || !meta.userId) return;

    for (const other of this.sessions.values()) {
      if (other.userId === meta.userId) return;
    }

    if (this.roomData.peers[meta.userId]) {
      this.roomData.peers[meta.userId].status = 'offline';
      this.roomData.peers[meta.userId].last_seen = new Date().toISOString();
      await this.persist();
      this.broadcast({ type: 'presence_changed', presence: this.roomData.peers[meta.userId] });
    }
  }
}

const fallbackRooms = new Map();
function getFallbackRoom(code) {
  if (!fallbackRooms.has(code)) fallbackRooms.set(code, new RoomCore(null));
  return fallbackRooms.get(code);
}

export class VesperRoom {
  constructor(state) {
    this.state = state;
    this.core = new RoomCore(state.storage);
  }
  async fetch(request) {
    return this.core.handleSocket(request, (p) => this.state.waitUntil(p));
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response('ok', { status: 200, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return Response.json({ error: 'WebSocket upgrade required' }, { status: 426 });
      }
      const roomCode = (url.searchParams.get('room') || 'VESPER-01').trim().toUpperCase();
      if (env && env.VESPER_ROOM) {
        return env.VESPER_ROOM.get(env.VESPER_ROOM.idFromName(roomCode)).fetch(request);
      }
      return getFallbackRoom(roomCode).handleSocket(request, (p) => ctx.waitUntil(p));
    }
    return Response.json(
      { service: 'synq-relay', mode: 'api-only', status: 'online', websocket: `wss://${url.host}/ws` },
      { status: 200, headers: { 'Access-Control-Allow-Origin': '*' } }
    );
  },
};
"""


def find_npx():
    for name in ("npx.cmd", "npx"):
        found = shutil.which(name)
        if found:
            return found
    return None


def safe_print(text: str):
    enc = sys.stdout.encoding or "utf-8"
    print(text.encode(enc, errors="replace").decode(enc, errors="replace"))


def run_cmd(cmd, cwd=None, capture=False):
    if capture:
        return subprocess.run(cmd, cwd=cwd, text=True, encoding="utf-8", errors="replace", stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return subprocess.run(cmd, cwd=cwd)


def main():
    print("=" * 62)
    print("  SYNQ — Headless API Relay Deployer (Avatars + Photos + Gaming)")
    print("=" * 62)

    npx = find_npx()
    if not npx:
        print("[!] Node.js (npx) is required. Download from https://nodejs.org")
        sys.exit(1)

    worker_name = input(f"Worker name [{DEFAULT_WORKER_NAME}]: ").strip() or DEFAULT_WORKER_NAME
    worker_name = re.sub(r"[^a-z0-9-]", "-", worker_name.lower()).strip("-") or DEFAULT_WORKER_NAME

    who = run_cmd([npx, "--yes", "wrangler", "whoami"], capture=True)
    if who.returncode != 0 or "not authenticated" in (who.stdout or "").lower():
        run_cmd([npx, "--yes", "wrangler", "login"])

    with tempfile.TemporaryDirectory(prefix="synq_api_") as tmpdir:
        tmp = Path(tmpdir)
        (tmp / "src").mkdir(parents=True, exist_ok=True)
        (tmp / "src" / "worker.js").write_text(WORKER_JS, encoding="utf-8")

        wrangler_do = f"""name = "{worker_name}"
main = "src/worker.js"
compatibility_date = "2025-01-01"

[[durable_objects.bindings]]
name = "VESPER_ROOM"
class_name = "VesperRoom"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["VesperRoom"]
"""
        (tmp / "wrangler.toml").write_text(wrangler_do, encoding="utf-8")
        res = run_cmd([npx, "--yes", "wrangler", "deploy"], cwd=str(tmp), capture=True)
        safe_print(res.stdout or "")
        if res.returncode != 0:
            wrangler_existing = f"""name = "{worker_name}"
main = "src/worker.js"
compatibility_date = "2025-01-01"

[[durable_objects.bindings]]
name = "VESPER_ROOM"
class_name = "VesperRoom"
"""
            (tmp / "wrangler.toml").write_text(wrangler_existing, encoding="utf-8")
            res = run_cmd([npx, "--yes", "wrangler", "deploy"], cwd=str(tmp), capture=True)
            safe_print(res.stdout or "")


if __name__ == "__main__":
    main()
