const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 5e7 // 50MB buffer for signaling
});

app.use(express.static(path.join(__dirname, 'public')));

// Health check
app.get('/health', (_, res) => res.json({ status: 'ok' }));

// In-memory room store
const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

io.on('connection', (socket) => {
  let roomCode = null;
  let myUser = null;

  // ── Room ──────────────────────────────────────────────────────
  socket.on('create-room', ({ username }, cb) => {
    let code;
    do { code = makeRoomCode(); } while (rooms.has(code));

    const room = {
      code,
      host: socket.id,
      users: [{ id: socket.id, username, muted: false }],
      video: { type: null, url: null, title: null, playing: false, time: 0, ts: Date.now() }
    };
    rooms.set(code, room);
    socket.join(code);
    roomCode = code;
    myUser = { id: socket.id, username };
    cb({ ok: true, code, host: socket.id, users: room.users, video: room.video });
  });

  socket.on('join-room', ({ code, username }, cb) => {
    const room = rooms.get(code.toUpperCase());
    if (!room) return cb({ ok: false, error: 'Room not found — check the code.' });

    const user = { id: socket.id, username, muted: false };
    room.users.push(user);
    socket.join(code.toUpperCase());
    roomCode = code.toUpperCase();
    myUser = { id: socket.id, username };

    socket.to(roomCode).emit('user-joined', user);
    cb({ ok: true, host: room.host, users: room.users, video: room.video });
  });

  // ── Video sync (host only) ────────────────────────────────────
  function isHost() {
    const room = rooms.get(roomCode);
    return room && room.host === socket.id;
  }

  socket.on('set-video', ({ type, url, title }) => {
    if (!isHost()) return;
    const room = rooms.get(roomCode);
    room.video = { type, url, title, playing: false, time: 0, ts: Date.now() };
    io.to(roomCode).emit('video-changed', room.video);
  });

  socket.on('play', ({ time }) => {
    if (!isHost()) return;
    const v = rooms.get(roomCode).video;
    v.playing = true; v.time = time; v.ts = Date.now();
    socket.to(roomCode).emit('play', { time });
  });

  socket.on('pause', ({ time }) => {
    if (!isHost()) return;
    const v = rooms.get(roomCode).video;
    v.playing = false; v.time = time; v.ts = Date.now();
    socket.to(roomCode).emit('pause', { time });
  });

  socket.on('seek', ({ time }) => {
    if (!isHost()) return;
    const v = rooms.get(roomCode).video;
    v.time = time; v.ts = Date.now();
    socket.to(roomCode).emit('seek', { time });
  });

  // Late-join sync: ask host for current state
  socket.on('request-sync', () => {
    const room = rooms.get(roomCode);
    if (!room) return;
    io.to(room.host).emit('sync-needed', { requesterId: socket.id });
  });

  socket.on('send-sync', ({ requesterId, time, playing }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    io.to(requesterId).emit('sync-state', { time, playing, video: room.video });
  });

  // ── Chat ──────────────────────────────────────────────────────
  socket.on('chat', ({ message }) => {
    if (!roomCode || !myUser) return;
    const msg = (message || '').trim().substring(0, 500);
    if (!msg) return;
    io.to(roomCode).emit('chat', { id: socket.id, username: myUser.username, message: msg, ts: Date.now() });
  });

  // ── WebRTC Signaling (voice + data) ──────────────────────────
  socket.on('rtc-offer',  ({ to, type, offer })     => io.to(to).emit('rtc-offer',  { from: socket.id, type, fromUser: myUser?.username, offer }));
  socket.on('rtc-answer', ({ to, type, answer })    => io.to(to).emit('rtc-answer', { from: socket.id, type, answer }));
  socket.on('rtc-ice',    ({ to, type, candidate }) => io.to(to).emit('rtc-ice',    { from: socket.id, type, candidate }));

  // ── Mute toggle ───────────────────────────────────────────────
  socket.on('mute-toggle', ({ muted }) => {
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    const u = room.users.find(u => u.id === socket.id);
    if (u) u.muted = muted;
    socket.to(roomCode).emit('user-muted', { id: socket.id, muted });
  });

  // ── Disconnect ────────────────────────────────────────────────
  socket.on('disconnect', () => {
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    room.users = room.users.filter(u => u.id !== socket.id);
    socket.to(roomCode).emit('user-left', { id: socket.id });
    if (room.users.length === 0) {
      rooms.delete(roomCode);
    } else if (room.host === socket.id) {
      room.host = room.users[0].id;
      io.to(roomCode).emit('host-changed', { newHost: room.host, username: room.users[0].username });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🎬 CineSync running → http://localhost:${PORT}`));
