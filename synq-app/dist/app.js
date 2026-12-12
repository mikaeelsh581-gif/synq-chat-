(() => {
  'use strict';

  // Only route via Tauri Rust backend when BOTH invoke AND event listener are active (prevents silent disconnects)
  const hasTauriBridge = Boolean(
    window.__TAURI__ &&
      window.__TAURI__.core &&
      typeof window.__TAURI__.core.invoke === 'function' &&
      window.__TAURI__.event &&
      typeof window.__TAURI__.event.listen === 'function'
  );

  const STORAGE_KEY = 'synq_profile_v2';
  const DEFAULT_SERVER_URL = 'wss://ali.aligholimj1.workers.dev/ws';

  function loadProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && saved.userId && saved.roomCode) return saved;
    } catch (_) {}
    return {
      userId: 'u_' + Math.random().toString(36).slice(2, 10),
      displayName: '',
      roomCode: 'VESPER-01',
      wsUrl: DEFAULT_SERVER_URL,
      avatarData: null,
      idleMinutes: 5,
    };
  }

  function saveProfile(p) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  }

  const state = {
    profile: loadProfile(),
    connection: 'disconnected',
    myStatus: 'online',
    myLocation: 'At Desk',
    myNote: '',
    myReturnAt: null,
    preGameStatus: 'online',
    preGameLocation: 'At Desk',
    preGameNote: '',
    activeGame: null,
    pendingImageData: null,
    peers: new Map(),
    messages: [],
    schedules: [],
    firedScheduleAlerts: new Set(),
    autoIdleTriggered: false,
    lastActivityMs: Date.now(),
    typingTimer: null,
    isTypingSent: false,
    ws: null,
    reconnectTimer: null,
    voiceRecordingMode: null,
    recognition: null,
    voiceTranscript: '',
  };

  const el = {
    connDot: document.getElementById('connDot'),
    connLabel: document.getElementById('connLabel'),
    roomCodeBadge: document.getElementById('roomCodeBadge'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    settingsModal: document.getElementById('settingsModal'),
    settingsForm: document.getElementById('settingsForm'),
    displayNameInput: document.getElementById('displayNameInput'),
    roomCodeInput: document.getElementById('roomCodeInput'),
    serverUrlInput: document.getElementById('serverUrlInput'),
    testServerBtn: document.getElementById('testServerBtn'),
    serverTestResult: document.getElementById('serverTestResult'),
    idleMinutesInput: document.getElementById('idleMinutesInput'),

    myAvatarUploadBtn: document.getElementById('myAvatarUploadBtn'),
    myAvatarBox: document.getElementById('myAvatarBox'),
    avatarFileInput: document.getElementById('avatarFileInput'),
    modalAvatarPreview: document.getElementById('modalAvatarPreview'),
    modalPickAvatarBtn: document.getElementById('modalPickAvatarBtn'),
    modalClearAvatarBtn: document.getElementById('modalClearAvatarBtn'),
    myDisplayNameLabel: document.getElementById('myDisplayNameLabel'),
    autoGameBadge: document.getElementById('autoGameBadge'),

    friendAvatar: document.getElementById('friendAvatar'),
    friendStatusDot: document.getElementById('friendStatusDot'),
    friendName: document.getElementById('friendName'),
    friendStatusBadge: document.getElementById('friendStatusBadge'),
    friendLocation: document.getElementById('friendLocation'),
    friendNote: document.getElementById('friendNote'),
    friendVoiceTag: document.getElementById('friendVoiceTag'),
    friendReturnTimer: document.getElementById('friendReturnTimer'),
    friendLastSeen: document.getElementById('friendLastSeen'),
    nudgeFriendBtn: document.getElementById('nudgeFriendBtn'),
    nudgeBanner: document.getElementById('nudgeBanner'),
    nudgeBannerText: document.getElementById('nudgeBannerText'),

    speechLangSelect: document.getElementById('speechLangSelect'),
    voiceStatusBtn: document.getElementById('voiceStatusBtn'),
    voiceBtnTitle: document.getElementById('voiceBtnTitle'),
    voiceBtnSub: document.getElementById('voiceBtnSub'),
    voicePreviewBox: document.getElementById('voicePreviewBox'),
    voicePreviewText: document.getElementById('voicePreviewText'),

    statusChips: Array.from(document.querySelectorAll('.status-chip')),
    locationChips: Array.from(document.querySelectorAll('.loc-chip')),
    customStatusForm: document.getElementById('customStatusForm'),
    customNoteInput: document.getElementById('customNoteInput'),
    returnPills: Array.from(document.querySelectorAll('[data-return]')),

    chatHeaderAvatar: document.getElementById('chatHeaderAvatar'),
    chatHeaderTitle: document.getElementById('chatHeaderTitle'),
    typingIndicator: document.getElementById('typingIndicator'),
    messageList: document.getElementById('messageList'),
    chatEmptyState: document.getElementById('chatEmptyState'),
    pendingImageBar: document.getElementById('pendingImageBar'),
    pendingImageThumb: document.getElementById('pendingImageThumb'),
    clearPendingImageBtn: document.getElementById('clearPendingImageBtn'),
    attachImageBtn: document.getElementById('attachImageBtn'),
    chatImageInput: document.getElementById('chatImageInput'),
    chatComposer: document.getElementById('chatComposer'),
    chatInput: document.getElementById('chatInput'),
    voiceChatBtn: document.getElementById('voiceChatBtn'),

    plansRail: document.getElementById('plansRail'),
    togglePlansDrawerBtn: document.getElementById('togglePlansDrawerBtn'),
    toggleNewPlanBtn: document.getElementById('toggleNewPlanBtn'),
    cancelPlanFormBtn: document.getElementById('cancelPlanFormBtn'),
    newPlanForm: document.getElementById('newPlanForm'),
    planTitleInput: document.getElementById('planTitleInput'),
    planTimeInput: document.getElementById('planTimeInput'),
    planNoteInput: document.getElementById('planNoteInput'),
    quickTimeButtons: Array.from(document.querySelectorAll('[data-offset-min]')),
    scheduleList: document.getElementById('scheduleList'),
    plansEmptyState: document.getElementById('plansEmptyState'),
    toastStack: document.getElementById('toastStack'),
  };

  function buildEndpointUrl(rawUrl, roomCode) {
    let input = (rawUrl || DEFAULT_SERVER_URL).trim();
    if (!/^[a-zA-Z]+:\/\//.test(input)) {
      input = input.startsWith('localhost') || input.startsWith('127.0.0.1') ? 'ws://' + input : 'wss://' + input;
    }
    input = input.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    const url = new URL(input);
    if (url.pathname === '' || url.pathname === '/') {
      url.pathname = '/ws';
    }
    url.searchParams.set('room', (roomCode || 'VESPER-01').trim().toUpperCase());
    return url.toString();
  }

  // ---------- Image Compression Utility ----------
  function compressImageFile(file, maxDim, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function applyAvatarToBox(node, name, avatarData) {
    if (!node) return;
    const initials = (name || 'SY')
      .split(/\s+/)
      .map((w) => w[0] || '')
      .join('')
      .slice(0, 2)
      .toUpperCase();

    if (avatarData) {
      node.style.backgroundImage = `url(${avatarData})`;
      node.classList.add('has-photo');
      node.textContent = '';
    } else {
      node.style.backgroundImage = '';
      node.classList.remove('has-photo');
      node.textContent = initials || '--';
    }
  }

  // ---------- Transport (Tauri Rust Bridge OR Direct WebSocket) ----------
  async function initTransport() {
    if (hasTauriBridge) {
      await window.__TAURI__.event.listen('synq:connection', (e) => {
        setConnectionState(String(e.payload));
      });
      await window.__TAURI__.event.listen('synq:packet', (e) => {
        handleServerPacket(e.payload);
      });
      await window.__TAURI__.event.listen('synq:game_detected', (e) => {
        handleAutoGameEvent(e.payload);
      });

      // Check immediately if a game is already open on launch
      try {
        const initialGame = await window.__TAURI__.core.invoke('check_running_game');
        if (initialGame && initialGame.playing) {
          handleAutoGameEvent(initialGame);
        }
      } catch (_) {}
    } else {
      el.autoGameBadge.textContent = 'Auto-Game: Desktop App';
    }
  }

  function handleAutoGameEvent(evt) {
    if (!evt) return;
    if (evt.playing && evt.game_name) {
      if (!state.activeGame) {
        state.preGameStatus = state.myStatus;
        state.preGameLocation = state.myLocation;
        state.preGameNote = state.myNote;
      }
      state.activeGame = evt.game_name;
      state.myStatus = 'gaming';
      state.myLocation = 'Gaming';
      state.myNote = `Playing ${evt.game_name}`;
      el.autoGameBadge.textContent = `Auto-Game: ${evt.game_name}`;
      el.autoGameBadge.classList.add('is-gaming');
      syncMyControlsUI();
      publishPresence(false);
      showToast(`Auto-switched to Gaming (${evt.game_name})`);
    } else if (state.activeGame) {
      state.activeGame = null;
      state.myStatus = state.preGameStatus || 'online';
      state.myLocation = state.preGameLocation || 'At Desk';
      state.myNote = state.preGameNote || '';
      el.autoGameBadge.textContent = 'Auto-Game: Watching';
      el.autoGameBadge.classList.remove('is-gaming');
      syncMyControlsUI();
      publishPresence(false);
    }
  }

  async function connectToServer() {
    const { wsUrl, roomCode, userId, displayName, avatarData } = state.profile;
    const resolvedWsUrl = buildEndpointUrl(wsUrl, roomCode);
    el.roomCodeBadge.textContent = roomCode.toUpperCase();
    el.myDisplayNameLabel.textContent = displayName || 'You';
    applyAvatarToBox(el.myAvatarBox, displayName || 'You', avatarData);

    if (hasTauriBridge) {
      setConnectionState('connecting');
      try {
        await window.__TAURI__.core.invoke('connect_server', {
          wsUrl: resolvedWsUrl,
          roomCode,
          userId,
          displayName: displayName || 'User',
          avatarData: avatarData || null,
        });
        return;
      } catch (err) {
        console.warn('Tauri WS failed, falling back to browser WebSocket:', err);
      }
    }

    if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
    if (state.ws) {
      try { state.ws.close(); } catch (_) {}
    }

    setConnectionState('connecting');
    try {
      const ws = new WebSocket(resolvedWsUrl);
      state.ws = ws;

      ws.onopen = () => {
        setConnectionState('connected');
        wsSend({
          type: 'join',
          room_code: roomCode,
          user_id: userId,
          display_name: displayName || 'User',
          avatar_data: avatarData || null,
        });
      };

      ws.onmessage = (evt) => {
        try {
          handleServerPacket(JSON.parse(evt.data));
        } catch (_) {}
      };

      ws.onclose = () => {
        setConnectionState('reconnecting');
        state.reconnectTimer = setTimeout(connectToServer, 3000);
      };

      ws.onerror = () => {
        setConnectionState('reconnecting');
      };
    } catch (_) {
      setConnectionState('reconnecting');
      state.reconnectTimer = setTimeout(connectToServer, 3000);
    }
  }

  function wsSend(packet) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(packet));
    }
  }

  async function sendChat(body, imageData = null) {
    if (!body.trim() && !imageData) return;
    if (hasTauriBridge) {
      await window.__TAURI__.core.invoke('send_chat', { body, imageData });
      return;
    }
    wsSend({ type: 'send_message', body, image_data: imageData });
  }

  async function sendTyping(isTyping) {
    if (hasTauriBridge) {
      window.__TAURI__.core.invoke('set_typing', { isTyping }).catch(() => {});
      return;
    }
    wsSend({ type: 'typing', is_typing: isTyping });
  }

  async function publishPresence(updatedViaVoice = false) {
    const payload = {
      status: state.myStatus,
      location: state.myLocation,
      customNote: state.myNote,
      avatarData: state.profile.avatarData || null,
      returnAt: state.myReturnAt ? state.myReturnAt.toISOString() : null,
      updatedViaVoice,
    };

    if (hasTauriBridge) {
      await window.__TAURI__.core.invoke('update_presence', payload).catch(() => {});
      return;
    }

    wsSend({
      type: 'update_presence',
      status: payload.status,
      location: payload.location,
      custom_note: payload.customNote,
      avatar_data: payload.avatarData,
      return_at: payload.returnAt,
      updated_via_voice: payload.updatedViaVoice,
    });
  }

  function parseVoiceLocalJs(raw) {
    const cleaned = raw.trim().replace(/^(set my status to|update my status to|my status is|hey|um|uh)\s+/i, '');
    const lower = cleaned.toLowerCase();

    let status = 'online';
    if (/(gaming|playing|ranked|valorant|minecraft|cs2|gta|fortnite|dota|apex)/i.test(lower)) status = 'gaming';
    else if (/(afk|away from keyboard|brb|be right back|stepped away|dinner|lunch|food|shower)/i.test(lower)) status = 'afk';
    else if (/(heading to|going to|going out|heading out|outside|commuting|driving|gym|cafe|coffee|store|mall|work|class)/i.test(lower)) status = 'out';
    else if (/(busy|meeting|call|studying|focusing|dnd|do not disturb|coding|sleeping|bed)/i.test(lower)) status = 'busy';
    else if (/(idle|chilling|relaxing|watching)/i.test(lower)) status = 'idle';

    let location = status === 'gaming' ? 'Gaming' : status === 'out' ? 'Outside' : status === 'afk' ? 'Away' : 'At Desk';
    if (/(gym|workout)/i.test(lower)) location = 'At Gym';
    else if (/(cafe|coffee)/i.test(lower)) location = 'Grabbing Coffee';
    else if (/(car|driving|bus|train|commuting)/i.test(lower)) location = 'Commuting';
    else if (/(study|studying|library|class)/i.test(lower)) location = 'Studying';
    else if (/(sleep|sleeping|bed)/i.test(lower)) location = 'Sleeping';

    let durationMinutes = null;
    const match = lower.match(/(\d+)\s*(min|minute|minutes|m|hour|hours|hr|hrs|h)\b/);
    if (match) {
      const n = parseInt(match[1], 10);
      durationMinutes = match[2].startsWith('h') ? n * 60 : n;
    } else if (/half an? hour/i.test(lower)) durationMinutes = 30;
    else if (/an hour|one hour/i.test(lower)) durationMinutes = 60;

    return {
      status,
      location,
      customNote: cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : 'Updated via voice',
      returnAt: durationMinutes ? new Date(Date.now() + durationMinutes * 60000) : null,
    };
  }

  async function publishVoiceTranscript(transcript) {
    if (!transcript.trim()) return;
    if (hasTauriBridge) {
      try {
        const parsed = await window.__TAURI__.core.invoke('parse_and_publish_voice_status', {
          transcript,
          avatarData: state.profile.avatarData || null,
        });
        state.myStatus = parsed.status;
        state.myLocation = parsed.location;
        state.myNote = parsed.custom_note;
        state.myReturnAt = parsed.return_at ? new Date(parsed.return_at) : null;
        syncMyControlsUI();
        showToast(`Status updated: ${parsed.status.toUpperCase()}`);
        return;
      } catch (_) {}
    }

    const parsed = parseVoiceLocalJs(transcript);
    state.myStatus = parsed.status;
    state.myLocation = parsed.location;
    state.myNote = parsed.customNote;
    state.myReturnAt = parsed.returnAt;
    syncMyControlsUI();
    await publishPresence(true);
    showToast(`Status updated: ${parsed.status.toUpperCase()}`);
  }

  // ---------- Packet Handling ----------
  function handleServerPacket(pkt) {
    if (!pkt || !pkt.type) return;

    switch (pkt.type) {
      case 'room_snapshot':
        state.peers.clear();
        (pkt.peers || []).forEach((p) => state.peers.set(p.user_id, p));
        state.messages = pkt.messages || [];
        state.schedules = pkt.schedules || [];
        renderFriendCard();
        renderMessages();
        renderSchedules();
        markUnreadMessages();
        break;

      case 'presence_changed':
        if (pkt.presence) {
          state.peers.set(pkt.presence.user_id, pkt.presence);
          renderFriendCard();
          renderMessages();
        }
        break;

      case 'message_received':
        if (pkt.message) {
          state.messages.push(pkt.message);
          renderMessages();
          if (pkt.message.sender_id !== state.profile.userId) {
            playTone(640, 0.08);
            markUnreadMessages();
          }
        }
        break;

      case 'messages_read':
        for (const msg of state.messages) {
          if ((pkt.message_ids || []).includes(msg.id) && !msg.read_by.includes(pkt.reader_id)) {
            msg.read_by.push(pkt.reader_id);
          }
        }
        renderMessages();
        break;

      case 'peer_typing':
        if (pkt.user_id !== state.profile.userId) {
          el.typingIndicator.textContent = pkt.is_typing
            ? `${pkt.display_name} is typing...`
            : 'Live Cloudflare relay active';
        }
        break;

      case 'schedule_upserted':
        if (pkt.schedule) {
          const idx = state.schedules.findIndex((s) => s.id === pkt.schedule.id);
          if (idx >= 0) state.schedules[idx] = pkt.schedule;
          else state.schedules.push(pkt.schedule);
          renderSchedules();
          if (pkt.schedule.created_by !== state.profile.userId) {
            playTone(760, 0.12);
            showToast(`New synced plan: ${pkt.schedule.title}`);
          }
        }
        break;

      case 'schedule_removed':
        state.schedules = state.schedules.filter((s) => s.id !== pkt.schedule_id);
        renderSchedules();
        break;

      case 'nudge_received':
        if (pkt.from_user_id !== state.profile.userId) {
          playTone(880, 0.14);
          el.nudgeBannerText.textContent = `${pkt.from_name} pinged you`;
          el.nudgeBanner.classList.remove('hidden');
          setTimeout(() => el.nudgeBanner.classList.add('hidden'), 6000);
        }
        break;
    }
  }

  function markUnreadMessages() {
    const unread = state.messages
      .filter((m) => m.sender_id !== state.profile.userId && !(m.read_by || []).includes(state.profile.userId))
      .map((m) => m.id);
    if (!unread.length) return;
    if (hasTauriBridge) {
      window.__TAURI__.core.invoke('mark_read', { messageIds: unread }).catch(() => {});
    } else {
      wsSend({ type: 'mark_read', message_ids: unread });
    }
  }

  // ---------- Voice Recognition ----------
  function startOrStopVoice(mode) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Speech recognition requires Chrome or supported WebView.');
      return;
    }
    if (state.voiceRecordingMode) {
      try { state.recognition.stop(); } catch (_) {}
      return;
    }

    const rec = new SpeechRec();
    rec.lang = el.speechLangSelect.value || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    state.recognition = rec;
    state.voiceRecordingMode = mode;
    state.voiceTranscript = '';

    if (mode === 'status') {
      el.voiceStatusBtn.classList.add('is-recording');
      el.voiceBtnTitle.textContent = 'Listening... Tap to Publish';
      el.voiceBtnSub.textContent = 'Speak your status update clearly';
      el.voicePreviewBox.classList.remove('hidden');
      el.voicePreviewText.textContent = 'Listening...';
    } else {
      el.voiceChatBtn.classList.add('is-recording');
    }

    rec.onresult = (event) => {
      let full = '';
      for (let i = 0; i < event.results.length; i++) full += event.results[i][0].transcript;
      state.voiceTranscript = full.trim();
      if (mode === 'status') el.voicePreviewText.textContent = state.voiceTranscript || 'Listening...';
      else el.chatInput.value = state.voiceTranscript;
    };

    rec.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        showToast(`Microphone error: ${event.error}`);
      }
      cleanupVoiceUI();
    };

    rec.onend = () => {
      const captured = state.voiceTranscript;
      const prevMode = state.voiceRecordingMode;
      cleanupVoiceUI();
      if (prevMode === 'status' && captured) publishVoiceTranscript(captured);
    };

    try { rec.start(); } catch (_) { cleanupVoiceUI(); }
  }

  function cleanupVoiceUI() {
    state.voiceRecordingMode = null;
    state.recognition = null;
    el.voiceStatusBtn.classList.remove('is-recording');
    el.voiceChatBtn.classList.remove('is-recording');
    el.voiceBtnTitle.textContent = 'Speak Status Update';
    el.voiceBtnSub.textContent = 'Tap to speak, tap again to publish';
    el.voicePreviewBox.classList.add('hidden');
  }

  // ---------- Rendering ----------
  function setConnectionState(status) {
    state.connection = status;
    el.connDot.className = 'conn-dot';
    if (status === 'connected') {
      el.connDot.classList.add('is-online');
      el.connLabel.textContent = 'Connected';
    } else if (status === 'connecting' || status === 'reconnecting') {
      el.connDot.classList.add('is-connecting');
      el.connLabel.textContent = status === 'connecting' ? 'Connecting' : 'Reconnecting';
    } else {
      el.connLabel.textContent = 'Offline';
    }
  }

  function getFriendPeer() {
    for (const [id, peer] of state.peers.entries()) {
      if (id !== state.profile.userId) return peer;
    }
    return null;
  }

  function renderFriendCard() {
    const friend = getFriendPeer();
    if (!friend) {
      applyAvatarToBox(el.friendAvatar, '--', null);
      applyAvatarToBox(el.chatHeaderAvatar, '--', null);
      el.friendName.textContent = 'Waiting for friend';
      el.chatHeaderTitle.textContent = 'Direct Channel';
      el.friendStatusDot.className = 'status-dot status-offline';
      el.friendStatusBadge.textContent = 'Offline';
      el.friendStatusBadge.classList.remove('is-gaming');
      el.friendLocation.textContent = 'Not connected yet';
      el.friendNote.textContent = `Share room code ${state.profile.roomCode.toUpperCase()} to sync live.`;
      el.friendVoiceTag.classList.add('hidden');
      el.friendReturnTimer.classList.add('hidden');
      el.friendLastSeen.textContent = 'Last seen --';
      return;
    }

    applyAvatarToBox(el.friendAvatar, friend.display_name, friend.avatar_data);
    applyAvatarToBox(el.chatHeaderAvatar, friend.display_name, friend.avatar_data);
    el.friendName.textContent = friend.display_name;
    el.chatHeaderTitle.textContent = friend.display_name;
    el.friendStatusDot.className = `status-dot status-${friend.status}`;
    el.friendStatusBadge.textContent = friend.status.toUpperCase();
    el.friendStatusBadge.classList.toggle('is-gaming', friend.status === 'gaming');
    el.friendLocation.textContent = friend.location || 'At Desk';
    el.friendNote.textContent = friend.custom_note || 'No active note.';
    el.friendVoiceTag.classList.toggle('hidden', !friend.updated_via_voice);
    el.friendLastSeen.textContent =
      friend.status === 'offline'
        ? `Last seen ${formatTimeShort(friend.last_seen)}`
        : `Updated ${formatTimeShort(friend.last_seen)}`;

    updateFriendReturnCountdown();
  }

  function updateFriendReturnCountdown() {
    const friend = getFriendPeer();
    if (!friend || !friend.return_at) {
      el.friendReturnTimer.classList.add('hidden');
      return;
    }
    const diffMs = new Date(friend.return_at).getTime() - Date.now();
    if (diffMs <= 0) {
      el.friendReturnTimer.classList.add('hidden');
      return;
    }
    el.friendReturnTimer.textContent = `Back in ${formatCountdown(diffMs)}`;
    el.friendReturnTimer.classList.remove('hidden');
  }

  function renderMessages() {
    el.chatEmptyState.classList.toggle('hidden', state.messages.length > 0);
    el.messageList.querySelectorAll('.msg-wrap').forEach((n) => n.remove());

    for (const msg of state.messages) {
      const isMe = msg.sender_id === state.profile.userId;
      const peer = state.peers.get(msg.sender_id);
      const avatar = isMe ? state.profile.avatarData : peer?.avatar_data;

      const wrap = document.createElement('div');
      wrap.className = `msg-wrap ${isMe ? 'is-me' : 'is-peer'}`;

      const av = document.createElement('div');
      av.className = 'avatar-box avatar-msg';
      applyAvatarToBox(av, msg.sender_name, avatar);

      const col = document.createElement('div');
      col.className = 'msg-col';

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';

      if (msg.image_data) {
        const img = document.createElement('img');
        img.className = 'msg-photo';
        img.src = msg.image_data;
        img.alt = 'Shared photo';
        bubble.appendChild(img);
      }

      if (msg.body) {
        const textNode = document.createElement('span');
        textNode.textContent = msg.body;
        bubble.appendChild(textNode);
      }

      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const timeStr = formatTimeShort(msg.timestamp);
      const readByOther = (msg.read_by || []).some((id) => id !== msg.sender_id);
      meta.textContent = isMe ? `${timeStr} · ${readByOther ? 'Read' : 'Sent'}` : `${msg.sender_name} · ${timeStr}`;

      col.appendChild(bubble);
      col.appendChild(meta);
      wrap.appendChild(av);
      wrap.appendChild(col);
      el.messageList.appendChild(wrap);
    }

    el.messageList.scrollTop = el.messageList.scrollHeight;
  }

  function renderSchedules() {
    const sorted = [...state.schedules].sort(
      (a, b) => new Date(a.scheduled_for).getTime() - new Date(b.scheduled_for).getTime()
    );
    el.plansEmptyState.classList.toggle('hidden', sorted.length > 0);
    el.scheduleList.querySelectorAll('.plan-card').forEach((n) => n.remove());

    for (const sched of sorted) {
      const card = document.createElement('article');
      card.className = 'plan-card';
      const diffMs = new Date(sched.scheduled_for).getTime() - Date.now();
      if (diffMs <= 0 && sched.status !== 'declined') card.classList.add('is-due');

      const top = document.createElement('div');
      top.className = 'plan-top';
      const title = document.createElement('h3');
      title.className = 'plan-title';
      title.textContent = sched.title;
      const badge = document.createElement('span');
      badge.className = `plan-status-tag ${sched.status === 'accepted' ? 'is-accepted' : ''}`;
      badge.textContent = sched.status;
      top.appendChild(title);
      top.appendChild(badge);

      const countdown = document.createElement('div');
      countdown.className = 'plan-countdown';
      countdown.dataset.countdownFor = sched.id;
      countdown.textContent = diffMs > 0 ? formatCountdown(diffMs) : 'TIME REACHED';

      const sub = document.createElement('div');
      sub.className = 'plan-sub';
      sub.textContent = `${formatDateTimeShort(sched.scheduled_for)} · by ${sched.created_by_name}${sched.note ? ` — ${sched.note}` : ''}`;

      const actions = document.createElement('div');
      actions.className = 'plan-actions';
      const isMine = sched.created_by === state.profile.userId;
      if (!isMine && sched.status !== 'accepted') {
        actions.appendChild(makeActionBtn('Accept', 'btn-white-sm', () => respondSchedule(sched.id, 'accepted', null)));
      }
      actions.appendChild(makeActionBtn('+10m', 'mini-pill', () => respondSchedule(sched.id, 'snoozed', 10)));
      if (!isMine && sched.status !== 'declined') {
        actions.appendChild(makeActionBtn('Decline', 'mini-pill', () => respondSchedule(sched.id, 'declined', null)));
      }
      actions.appendChild(makeActionBtn('Remove', 'mini-pill', () => cancelSchedule(sched.id)));

      card.appendChild(top);
      card.appendChild(countdown);
      card.appendChild(sub);
      card.appendChild(actions);
      el.scheduleList.appendChild(card);
    }
  }

  function makeActionBtn(label, cls, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  async function createSchedule(title, note, scheduledDate) {
    const iso = scheduledDate.toISOString();
    if (hasTauriBridge) {
      await window.__TAURI__.core.invoke('create_schedule', { title, note, scheduledFor: iso });
      return;
    }
    wsSend({ type: 'create_schedule', title, note, scheduled_for: iso });
  }

  async function respondSchedule(scheduleId, status, snoozeMinutes) {
    if (hasTauriBridge) {
      await window.__TAURI__.core.invoke('respond_schedule', { scheduleId, status, snoozeMinutes });
      return;
    }
    wsSend({ type: 'respond_schedule', schedule_id: scheduleId, status, snooze_minutes: snoozeMinutes });
  }

  async function cancelSchedule(scheduleId) {
    if (hasTauriBridge) {
      await window.__TAURI__.core.invoke('cancel_schedule', { scheduleId });
      return;
    }
    wsSend({ type: 'cancel_schedule', schedule_id: scheduleId });
  }

  async function sendNudge() {
    if (hasTauriBridge) {
      await window.__TAURI__.core.invoke('send_nudge', { reason: 'Checking in' });
    } else {
      wsSend({ type: 'nudge', reason: 'Checking in' });
    }
    showToast('Ping sent to your friend');
  }

  function syncMyControlsUI() {
    el.statusChips.forEach((b) => b.classList.toggle('is-active', b.dataset.status === state.myStatus));
    el.locationChips.forEach((b) => b.classList.toggle('is-active', b.dataset.loc === state.myLocation));
    el.customNoteInput.value = state.myNote;
  }

  function tickCountdowns() {
    updateFriendReturnCountdown();
    for (const sched of state.schedules) {
      const node = document.querySelector(`[data-countdown-for="${sched.id}"]`);
      const diffMs = new Date(sched.scheduled_for).getTime() - Date.now();
      if (node) node.textContent = diffMs > 0 ? formatCountdown(diffMs) : 'TIME REACHED';
      if (diffMs <= 0 && diffMs > -60000 && sched.status !== 'declined' && !state.firedScheduleAlerts.has(sched.id)) {
        state.firedScheduleAlerts.add(sched.id);
        playTone(820, 0.22);
        showToast(`Scheduled plan reached: ${sched.title}`);
        renderSchedules();
      }
    }

    const idleLimitMs = Math.max(1, Number(state.profile.idleMinutes || 5)) * 60000;
    if (state.myStatus === 'online' && !state.activeGame && Date.now() - state.lastActivityMs > idleLimitMs) {
      state.myStatus = 'idle';
      state.autoIdleTriggered = true;
      syncMyControlsUI();
      publishPresence(false);
    }
  }

  function recordUserActivity() {
    state.lastActivityMs = Date.now();
    if (state.autoIdleTriggered && state.myStatus === 'idle') {
      state.autoIdleTriggered = false;
      state.myStatus = 'online';
      syncMyControlsUI();
      publishPresence(false);
    }
  }

  function formatCountdown(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatTimeShort(iso) {
    return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--';
  }

  function formatDateTimeShort(iso) {
    return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function toLocalInputValue(date) {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  function playTone(freq, duration) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch (_) {}
  }

  function showToast(text) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    el.toastStack.appendChild(t);
    setTimeout(() => t.remove(), 3400);
  }

  // ---------- Avatar & Photo Handlers ----------
  async function handleAvatarFile(file) {
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file, 160, 0.84);
      state.profile.avatarData = dataUrl;
      saveProfile(state.profile);
      applyAvatarToBox(el.myAvatarBox, state.profile.displayName || 'You', dataUrl);
      applyAvatarToBox(el.modalAvatarPreview, state.profile.displayName || 'You', dataUrl);
      renderMessages();
      await publishPresence(false);
      showToast('Profile picture updated everywhere');
    } catch (_) {
      showToast('Could not load image file');
    }
  }

  el.myAvatarUploadBtn.addEventListener('click', () => el.avatarFileInput.click());
  el.modalPickAvatarBtn.addEventListener('click', () => el.avatarFileInput.click());
  el.avatarFileInput.addEventListener('change', (e) => {
    handleAvatarFile(e.target.files?.[0]);
    e.target.value = '';
  });

  el.modalClearAvatarBtn.addEventListener('click', async () => {
    state.profile.avatarData = null;
    saveProfile(state.profile);
    applyAvatarToBox(el.myAvatarBox, state.profile.displayName || 'You', null);
    applyAvatarToBox(el.modalAvatarPreview, state.profile.displayName || 'You', null);
    renderMessages();
    await publishPresence(false);
  });

  el.attachImageBtn.addEventListener('click', () => el.chatImageInput.click());
  el.chatImageInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 720, 0.80);
      state.pendingImageData = compressed;
      el.pendingImageThumb.src = compressed;
      el.pendingImageBar.classList.remove('hidden');
    } catch (_) {
      showToast('Could not attach photo');
    }
  });

  el.clearPendingImageBtn.addEventListener('click', () => {
    state.pendingImageData = null;
    el.pendingImageBar.classList.add('hidden');
  });

  // ---------- Controls & Events ----------
  el.statusChips.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.autoIdleTriggered = false;
      state.myStatus = btn.dataset.status;
      if (state.myStatus === 'gaming') state.myLocation = 'Gaming';
      syncMyControlsUI();
      publishPresence(false);
    });
  });

  el.locationChips.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.myLocation = btn.dataset.loc;
      if (state.myLocation === 'Gaming') state.myStatus = 'gaming';
      syncMyControlsUI();
      publishPresence(false);
    });
  });

  el.returnPills.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mins = Number(btn.dataset.return);
      state.myReturnAt = mins > 0 ? new Date(Date.now() + mins * 60000) : null;
      el.returnPills.forEach((p) => p.classList.toggle('is-active', p === btn && mins > 0));
      publishPresence(false);
    });
  });

  el.customStatusForm.addEventListener('submit', (e) => {
    e.preventDefault();
    state.myNote = el.customNoteInput.value.trim();
    publishPresence(false);
    showToast('Status updated');
  });

  el.voiceStatusBtn.addEventListener('click', () => startOrStopVoice('status'));
  el.voiceChatBtn.addEventListener('click', () => startOrStopVoice('chat'));
  el.nudgeFriendBtn.addEventListener('click', sendNudge);

  el.chatComposer.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = el.chatInput.value.trim();
    const img = state.pendingImageData;
    if (!text && !img) return;
    el.chatInput.value = '';
    state.pendingImageData = null;
    el.pendingImageBar.classList.add('hidden');
    sendChat(text, img);
    if (state.isTypingSent) {
      state.isTypingSent = false;
      sendTyping(false);
    }
  });

  el.chatInput.addEventListener('input', () => {
    if (!state.isTypingSent) {
      state.isTypingSent = true;
      sendTyping(true);
    }
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      state.isTypingSent = false;
      sendTyping(false);
    }, 1800);
  });

  el.togglePlansDrawerBtn.addEventListener('click', () => el.plansRail.classList.toggle('is-open'));
  el.toggleNewPlanBtn.addEventListener('click', () => {
    el.newPlanForm.classList.toggle('hidden');
    if (!el.newPlanForm.classList.contains('hidden')) {
      el.planTimeInput.value = toLocalInputValue(new Date(Date.now() + 30 * 60000));
      el.planTitleInput.focus();
    }
  });
  el.cancelPlanFormBtn.addEventListener('click', () => el.newPlanForm.classList.add('hidden'));

  el.quickTimeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      el.planTimeInput.value = toLocalInputValue(new Date(Date.now() + Number(btn.dataset.offsetMin) * 60000));
    });
  });

  el.newPlanForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = el.planTitleInput.value.trim();
    const timeVal = el.planTimeInput.value;
    const note = el.planNoteInput.value.trim();
    if (!title || !timeVal) return;
    await createSchedule(title, note, new Date(timeVal));
    el.planTitleInput.value = '';
    el.planNoteInput.value = '';
    el.newPlanForm.classList.add('hidden');
    showToast('Plan synced to your friend');
  });

  // Settings Modal
  function openSettings() {
    el.displayNameInput.value = state.profile.displayName || '';
    el.roomCodeInput.value = state.profile.roomCode || 'VESPER-01';
    el.serverUrlInput.value = state.profile.wsUrl || DEFAULT_SERVER_URL;
    el.idleMinutesInput.value = state.profile.idleMinutes || 5;
    applyAvatarToBox(el.modalAvatarPreview, state.profile.displayName || 'You', state.profile.avatarData);
    el.serverTestResult.classList.add('hidden');
    el.settingsModal.classList.remove('hidden');
  }

  el.openSettingsBtn.addEventListener('click', openSettings);
  el.closeSettingsBtn.addEventListener('click', () => el.settingsModal.classList.add('hidden'));

  el.testServerBtn.addEventListener('click', async () => {
    const rawUrl = el.serverUrlInput.value.trim();
    const room = (el.roomCodeInput.value.trim() || 'VESPER-01').toUpperCase();
    el.serverTestResult.textContent = 'Testing connection...';
    el.serverTestResult.classList.remove('hidden', 'is-ok', 'is-err');
    try {
      const wsEndpoint = buildEndpointUrl(rawUrl, room);
      const t0 = performance.now();
      await new Promise((resolve, reject) => {
        const probe = new WebSocket(wsEndpoint);
        const timer = setTimeout(() => { try { probe.close(); } catch (_) {} reject(new Error('Timed out (5s)')); }, 5000);
        probe.onopen = () => { clearTimeout(timer); probe.close(); resolve(); };
        probe.onerror = () => { clearTimeout(timer); reject(new Error('Unreachable')); };
      });
      el.serverTestResult.textContent = `Connected OK (${Math.round(performance.now() - t0)}ms)`;
      el.serverTestResult.classList.add('is-ok');
    } catch (err) {
      el.serverTestResult.textContent = err.message || 'Connection failed';
      el.serverTestResult.classList.add('is-err');
    }
  });

  el.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    state.profile.displayName = el.displayNameInput.value.trim() || 'User';
    state.profile.roomCode = (el.roomCodeInput.value.trim() || 'VESPER-01').toUpperCase();
    state.profile.wsUrl = el.serverUrlInput.value.trim() || DEFAULT_SERVER_URL;
    state.profile.idleMinutes = Math.max(1, Number(el.idleMinutesInput.value || 5));
    saveProfile(state.profile);
    el.settingsModal.classList.add('hidden');
    connectToServer();
    showToast('Connected to room ' + state.profile.roomCode);
  });

  ['mousemove', 'keydown', 'mousedown', 'touchstart'].forEach((ev) => {
    window.addEventListener(ev, recordUserActivity, { passive: true });
  });

  (async () => {
    await initTransport();
    syncMyControlsUI();
    setInterval(tickCountdowns, 1000);
    if (!state.profile.displayName) {
      openSettings();
    } else {
      connectToServer();
    }
  })();
})();
