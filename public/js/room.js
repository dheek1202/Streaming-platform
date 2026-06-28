/**
 * room.js — Main room coordinator.
 * Handles: socket sync, player events, UI, voice chat, local video streaming.
 */

// ── URL params ─────────────────────────────────────────────────
const params = new URLSearchParams(location.search);
const ROOM_CODE = params.get('code') || '';
const USERNAME  = params.get('username') || 'Guest';
const IS_HOST   = params.get('host') === '1';

// ── State ──────────────────────────────────────────────────────
let myId = null;
let hostId = null;
let users = [];
let voiceChat = null;
let videoSenders = new Map(); // peerId -> LocalVideoSender
let videoReceivers = new Map(); // peerId -> LocalVideoReceiver
let peerConnections = new Map(); // peerId -> RTCPeerConnection (for local video data channels)
let currentLocalFile = null;
let isSeeking = false;
let suppressSync = false;

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

// ── DOM refs ───────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const roomCodeDisplay = $('room-code-display');
const hostBadge       = $('host-badge');
const userCountEl     = $('user-count');
const placeholderEl   = $('player-placeholder');
const guestHint       = $('guest-hint');
const loadingOverlay  = $('loading-overlay');
const loadingText     = $('loading-text');
const controlsBar     = $('controls-bar');
const sourceBar       = $('source-bar');
const guestNotice     = $('guest-notice');
const progressFill    = $('progress-fill');
const progressThumb   = $('progress-thumb');
const progressTrack   = $('progress-track');
const currentTimeEl   = $('current-time');
const totalTimeEl     = $('total-time');
const playPauseBtn    = $('play-pause-btn');
const playIcon        = $('play-icon');
const pauseIcon       = $('pause-icon');
const chatMessages    = $('chat-messages');
const chatInput       = $('chat-input');
const peopleList      = $('people-list');
const transferStatus  = $('transfer-status');
const ytContainer     = $('yt-container');
const htmlVideo       = $('html-video');

// ── Player ─────────────────────────────────────────────────────
// YouTube IFrame needs a div with id "yt-player-inner"
ytContainer.innerHTML = '<div id="yt-player-inner" style="width:100%;height:100%;"></div>';

const player = new VideoPlayer({ ytContainer, htmlVideo });

// ── Socket ─────────────────────────────────────────────────────
const socket = io();

socket.on('connect', () => {
  myId = socket.id;
  if (IS_HOST) {
    socket.emit('create-room', { username: USERNAME }, handleRoomJoined);
  } else {
    socket.emit('join-room', { code: ROOM_CODE, username: USERNAME }, handleRoomJoined);
  }
});

function handleRoomJoined(res) {
  if (!res.ok) { alert(res.error || 'Could not join room.'); location.href = '/'; return; }
  hostId = res.host;
  users = res.users || [];
  myId = socket.id;

  roomCodeDisplay.textContent = IS_HOST ? res.code : ROOM_CODE;
  if (IS_HOST) history.replaceState({}, '', `/room.html?code=${res.code}&username=${encodeURIComponent(USERNAME)}&host=1`);

  updateUI();
  renderPeople();

  if (!IS_HOST) {
    socket.emit('request-sync');
    sourceBar.style.display = 'none';
    guestNotice.style.display = 'flex';
    controlsBar.style.display = 'none';
    guestHint.style.display = 'block';
  } else {
    hostBadge.style.display = 'inline-flex';
  }

  // Restore existing video state
  if (res.video && res.video.type) applyVideoState(res.video);
}

// ── Room events ────────────────────────────────────────────────
socket.on('user-joined', (user) => {
  users.push(user);
  updateUI();
  renderPeople();
  addSystemMsg(`${user.username} joined the room`);
  // If in voice, initiate call
  if (voiceChat && voiceChat.active) voiceChat.initiateCall(user.id);
  // If local file loaded as host, set up data channel for new peer
  if (IS_HOST && currentLocalFile) {
    streamLocalToPeer(user.id, currentLocalFile);
  }
});

socket.on('user-left', ({ id }) => {
  const user = users.find(u => u.id === id);
  users = users.filter(u => u.id !== id);
  if (user) addSystemMsg(`${user.username} left the room`);
  updateUI();
  renderPeople();
  // Clean up peer connections
  const pc = peerConnections.get(id);
  if (pc) { pc.close(); peerConnections.delete(id); }
  
  // Remove video element if it exists
  const videoEl = $(`video-${id}`);
  if (videoEl) videoEl.parentElement.remove();
});

socket.on('host-changed', ({ newHost, username }) => {
  hostId = newHost;
  if (newHost === myId) {
    hostBadge.style.display = 'inline-flex';
    sourceBar.style.display = 'flex';
    guestNotice.style.display = 'none';
    controlsBar.style.display = 'block';
    addSystemMsg('You are now the host');
  }
  addSystemMsg(`${username} is now the host`);
  renderPeople();
});

socket.on('user-muted', ({ id, muted }) => {
  const u = users.find(u => u.id === id);
  if (u) u.muted = muted;
  renderPeople();
});

// ── Video sync events (guests receive) ────────────────────────
socket.on('video-changed', (video) => {
  applyVideoState(video);
  if (!IS_HOST) addSystemMsg('Host loaded a new video');
});

socket.on('play',  ({ time }) => { suppressSync = true; player.seek(time); player.play();  setTimeout(() => suppressSync = false, 300); updatePlayPauseUI(true);  });
socket.on('pause', ({ time }) => { suppressSync = true; player.seek(time); player.pause(); setTimeout(() => suppressSync = false, 300); updatePlayPauseUI(false); });
socket.on('seek',  ({ time }) => { suppressSync = true; player.seek(time); setTimeout(() => suppressSync = false, 300); });

socket.on('sync-needed', ({ requesterId }) => {
  socket.emit('send-sync', { requesterId, time: player.getCurrentTime(), playing: !htmlVideo.paused });
});

socket.on('sync-state', ({ time, playing, video }) => {
  if (video && video.type) { applyVideoState(video); }
  setTimeout(() => { player.seek(time); if (playing) player.play(); }, 800);
});

// ── Apply video state ──────────────────────────────────────────
function applyVideoState(video) {
  showLoading(true, 'Loading video…');
  placeholderEl.style.display = 'none';

  if (video.type === 'youtube') {
    player.loadYouTube(video.url);
  } else if (video.type === 'url') {
    player.loadURL(video.url);
  } else if (video.type === 'local') {
    if (IS_HOST) {
      // Host already has file loaded locally
    } else {
      // Guest: waiting for DataChannel stream from host
      showLoading(true, 'Receiving video from host… 0%');
    }
    return;
  }

  player.on('ready', () => showLoading(false));
}

// ── Source loading (host) ──────────────────────────────────────
function extractYouTubeId(url) {
  const patterns = [/[?&]v=([^&]+)/, /youtu\.be\/([^?]+)/, /embed\/([^?]+)/];
  for (const p of patterns) { const m = url.match(p); if (m) return m[1]; }
  return null;
}

$('yt-load-btn').addEventListener('click', () => {
  const url = $('yt-input').value.trim();
  const id = extractYouTubeId(url);
  if (!id) { $('source-error').textContent = 'Invalid YouTube URL.'; return; }
  $('source-error').textContent = '';
  socket.emit('set-video', { type: 'youtube', url: id, title: url });
});

$('url-load-btn').addEventListener('click', () => {
  const url = $('url-input').value.trim();
  if (!url) { $('source-error').textContent = 'Enter a URL.'; return; }
  $('source-error').textContent = '';
  socket.emit('set-video', { type: 'url', url, title: url });
});

$('local-file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  currentLocalFile = file;
  $('file-label').textContent = `📁 ${file.name}`;

  // Host plays locally
  const blobUrl = URL.createObjectURL(file);
  player.loadLocalBlob(blobUrl, file.name);
  placeholderEl.style.display = 'none';
  showLoading(true, 'Loading…');
  player.on('ready', () => showLoading(false));

  // Notify peers about local video (they'll wait for data channel)
  socket.emit('set-video', { type: 'local', url: null, title: file.name });

  // Stream to all existing peers
  const otherUsers = users.filter(u => u.id !== myId);
  for (const u of otherUsers) {
    await streamLocalToPeer(u.id, file);
  }
});

async function streamLocalToPeer(peerId, file) {
  // Create a dedicated peer connection for video data
  const pc = new RTCPeerConnection(ICE_CONFIG);
  peerConnections.set(peerId, pc);

  pc.onicecandidate = (e) => {
    if (e.candidate) socket.emit('rtc-ice', { to: peerId, type: 'file', candidate: e.candidate });
  };

  const sender = new LocalVideoSender(file, [{ id: peerId, pc }], (pct) => {
    transferStatus.textContent = `Sending to ${users.find(u=>u.id===peerId)?.username||'peer'}: ${pct}%`;
    if (pct === 100) setTimeout(() => { transferStatus.textContent = 'Sent!'; }, 2000);
  });
  videoSenders.set(peerId, sender);

  // Offer
  const offer = await pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
  await pc.setLocalDescription(offer);
  socket.emit('rtc-offer', { to: peerId, type: 'file', offer });
}

// Guest receives DataChannel from host
socket.on('rtc-offer', async ({ from, type, offer }) => {
  if (type !== 'file') return;
  // Check if this might be a video stream offer (host sending local video)
  const pc = new RTCPeerConnection(ICE_CONFIG);
  peerConnections.set(from, pc);

  pc.onicecandidate = (e) => {
    if (e.candidate) socket.emit('rtc-ice', { to: from, type: 'file', candidate: e.candidate });
  };

  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('rtc-answer', { to: from, type: 'file', answer });

  // Set up receiver
  const receiver = new LocalVideoReceiver(
    pc,
    (blobUrl, filename) => {
      showLoading(false);
      player.loadLocalBlob(blobUrl, filename);
      placeholderEl.style.display = 'none';
      addSystemMsg(`"${filename}" received – playing!`);
    },
    (pct) => {
      showLoading(true, `Receiving video… ${pct}%`);
    }
  );
  videoReceivers.set(from, receiver);
});

socket.on('rtc-answer', async ({ from, type, answer }) => {
  if (type === 'file') {
    const pc = peerConnections.get(from);
    const sender = videoSenders.get(from);
    if (pc && answer) {
      await pc.setRemoteDescription(new RTCSessionDescription(answer));
      if (sender) sender.send().catch(console.error);
    }
  }
});

socket.on('rtc-ice', async ({ from, type, candidate }) => {
  if (type === 'file') {
    const pc = peerConnections.get(from);
    if (pc && candidate) {
      try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
    }
  }
  // MediaChat handles its own ice candidates in voice.js
});

// ── Playback controls (host) ───────────────────────────────────
player.on('play',  ({ time }) => { if (!suppressSync && IS_HOST) socket.emit('play',  { time }); updatePlayPauseUI(true);  });
player.on('pause', ({ time }) => { if (!suppressSync && IS_HOST) socket.emit('pause', { time }); updatePlayPauseUI(false); });
player.on('seek',  ({ time }) => { if (!suppressSync && IS_HOST) socket.emit('seek',  { time }); });

player.on('timeupdate', ({ time, duration }) => {
  updateProgress(time, duration);
});

playPauseBtn.addEventListener('click', () => {
  if (player.getDuration() === 0) return;
  if (htmlVideo.paused || (player.type === 'youtube' && player.ytPlayer?.getPlayerState() !== YT.PlayerState.PLAYING)) {
    player.play();
  } else {
    player.pause();
  }
});

function updatePlayPauseUI(playing) {
  playIcon.style.display  = playing ? 'none'  : 'block';
  pauseIcon.style.display = playing ? 'block' : 'none';
}

// Progress bar seeking (host only)
progressTrack.addEventListener('click', (e) => {
  if (!IS_HOST) return;
  const rect = progressTrack.getBoundingClientRect();
  const pct = (e.clientX - rect.left) / rect.width;
  const time = pct * player.getDuration();
  player.seek(time);
  socket.emit('seek', { time });
});

function updateProgress(time, duration) {
  if (!duration) return;
  const pct = (time / duration) * 100;
  progressFill.style.width = pct + '%';
  progressThumb.style.left = pct + '%';
  currentTimeEl.textContent = formatTime(time);
  totalTimeEl.textContent   = formatTime(duration);
}

// Volume
$('volume-slider').addEventListener('input', (e) => {
  player.setVolume(parseFloat(e.target.value));
});

$('mute-btn').addEventListener('click', () => {
  if (player.isMuted()) player.unmute(); else player.mute();
});

// Fullscreen
$('fullscreen-btn').addEventListener('click', () => {
  const wrap = $('player-wrap');
  if (document.fullscreenElement) document.exitFullscreen();
  else wrap.requestFullscreen().catch(() => {});
});

// ── Source tabs ────────────────────────────────────────────────
document.querySelectorAll('.src-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.src-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const t = tab.dataset.tab;
    ['yt','url','local'].forEach(name => {
      $(`panel-${name}`).style.display = name === t ? 'flex' : 'none';
    });
  });
});

// ── Sidebar tabs ───────────────────────────────────────────────
document.querySelectorAll('.stab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.stab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const t = tab.dataset.stab;
    $('panel-chat').style.display   = t === 'chat'   ? 'flex' : 'none';
    $('panel-people').style.display = t === 'people' ? 'flex' : 'none';
  });
});

// ── Chat ───────────────────────────────────────────────────────
socket.on('chat', ({ id, username, message, ts }) => {
  addChatMsg(id, username, message, ts);
});

function addChatMsg(id, username, message, ts) {
  const isMine = id === myId;
  const div = document.createElement('div');
  div.className = `chat-msg${isMine ? ' mine' : ''}`;
  div.innerHTML = `
    <div class="chat-msg-header">
      <span class="chat-msg-name${isMine ? ' mine' : ''}">${escHtml(username)}</span>
      <span class="chat-msg-time">${formatTime12(ts)}</span>
    </div>
    <div class="chat-msg-text">${escHtml(message)}</div>
  `;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function addSystemMsg(text) {
  const div = document.createElement('div');
  div.className = 'chat-system';
  div.textContent = text;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

$('chat-send-btn').addEventListener('click', sendChat);
chatInput.addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });
function sendChat() {
  const msg = chatInput.value.trim();
  if (!msg) return;
  socket.emit('chat', { message: msg });
  chatInput.value = '';
}

// ── People list ────────────────────────────────────────────────
function renderPeople() {
  peopleList.innerHTML = '';
  users.forEach(u => {
    const isMe = u.id === myId;
    const isH  = u.id === hostId;
    const div  = document.createElement('div');
    div.className = 'person-item';
    div.innerHTML = `
      <div class="person-avatar">${u.username[0]}</div>
      <div class="person-info">
        <div class="person-name">${escHtml(u.username)}${isMe ? ' (you)' : ''}</div>
        <div class="person-role">${isH ? '👑 Host' : 'Viewer'}</div>
      </div>
      <div class="person-mic${u.muted ? ' muted' : ''}" title="${u.muted ? 'Muted' : 'Unmuted'}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          ${u.muted
            ? '<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6"/>'
            : '<path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z"/><path d="M19 10v2a7 7 0 01-14 0v-2"/>'}
        </svg>
      </div>
    `;
    peopleList.appendChild(div);
  });
}

function updateUI() {
  const count = users.length;
  userCountEl.textContent = `${count} viewer${count !== 1 ? 's' : ''}`;
}

// ── Video / Voice Chat ─────────────────────────────────────────
$('voice-join-btn').addEventListener('click', async () => {
  voiceChat = new MediaChat(socket, myId);
  
  voiceChat.onLocalStream = (stream) => {
    addVideoToGrid(myId, 'You', stream, true);
  };
  
  voiceChat.onRemoteStream = (peerId, stream) => {
    const user = users.find(u => u.id === peerId);
    if (user) addVideoToGrid(peerId, user.username, stream, false);
  };
  
  voiceChat.onPeerClosed = (peerId) => {
    const videoEl = $(`video-${peerId}`);
    if (videoEl) videoEl.parentElement.remove();
  };

  const ok = await voiceChat.start();
  if (!ok) { alert('Camera/Microphone access denied. Please allow access in your browser.'); return; }
  $('voice-join-btn').style.display = 'none';
  $('voice-controls').style.display = 'flex';
  // Initiate calls to all current users
  users.filter(u => u.id !== myId).forEach(u => voiceChat.initiateCall(u.id));
  addSystemMsg('You joined voice chat');
});

$('mic-btn').addEventListener('click', () => {
  if (!voiceChat) return;
  const muted = voiceChat.toggleMute();
  const micBtn = $('mic-btn');
  micBtn.classList.toggle('muted', muted);
  $('mic-on').style.display  = muted ? 'none'  : 'block';
  $('mic-off').style.display = muted ? 'block' : 'none';
  $('mic-label').textContent = muted ? 'Unmute' : 'Mute';
  socket.emit('mute-toggle', { muted });
  const me = users.find(u => u.id === myId);
  if (me) me.muted = muted;
  renderPeople();
});

$('cam-btn').addEventListener('click', () => {
  if (!voiceChat) return;
  const cameraOff = voiceChat.toggleCamera();
  const camBtn = $('cam-btn');
  camBtn.classList.toggle('cam-off', cameraOff);
  $('cam-on').style.display  = cameraOff ? 'none'  : 'block';
  $('cam-off').style.display = cameraOff ? 'block' : 'none';
  $('cam-label').textContent = cameraOff ? 'Cam On' : 'Cam Off';
});

$('voice-leave-btn').addEventListener('click', () => {
  if (voiceChat) { voiceChat.stop(); voiceChat = null; }
  $('voice-join-btn').style.display = 'block';
  $('voice-controls').style.display = 'none';
  $('video-grid').innerHTML = ''; // clear videos
  addSystemMsg('You left the video chat');
});

function addVideoToGrid(id, name, stream, isLocal) {
  let cell = $(`video-cell-${id}`);
  if (!cell) {
    cell = document.createElement('div');
    cell.id = `video-cell-${id}`;
    cell.className = 'video-cell';
    cell.innerHTML = `
      <video id="video-${id}" autoplay playsinline ${isLocal ? 'muted' : ''}></video>
      <div class="video-label">${escHtml(name)}</div>
    `;
    $('video-grid').appendChild(cell);
  }
  const videoEl = $(`video-${id}`);
  if (videoEl.srcObject !== stream) {
    videoEl.srcObject = stream;
  }
}

// ── Copy room code ─────────────────────────────────────────────
$('copy-code-btn').addEventListener('click', () => {
  const code = roomCodeDisplay.textContent;
  navigator.clipboard.writeText(code).then(() => {
    const toast = $('copied-toast');
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2000);
  });
});

// ── Leave room ─────────────────────────────────────────────────
$('leave-btn').addEventListener('click', () => { location.href = '/'; });

// ── Helpers ────────────────────────────────────────────────────
function showLoading(show, text = 'Loading…') {
  loadingOverlay.style.display = show ? 'flex' : 'none';
  loadingText.textContent = text;
}

function formatTime(s) {
  s = Math.floor(s || 0);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

function formatTime12(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// YouTube API ready callback (global required by YouTube)
window.onYouTubeIframeAPIReady = () => {};
