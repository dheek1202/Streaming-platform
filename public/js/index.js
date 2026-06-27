// Stars canvas animation
(function () {
  const canvas = document.getElementById('stars');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let stars = [];

  function resize() { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
  function initStars() {
    stars = Array.from({ length: 120 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 1.2 + 0.3,
      a: Math.random(),
      da: (Math.random() - 0.5) * 0.008
    }));
  }
  function drawStars() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    stars.forEach(s => {
      s.a = Math.max(0.05, Math.min(1, s.a + s.da));
      if (s.a <= 0.05 || s.a >= 1) s.da *= -1;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(180,180,255,${s.a})`;
      ctx.fill();
    });
    requestAnimationFrame(drawStars);
  }

  window.addEventListener('resize', () => { resize(); initStars(); });
  resize(); initStars(); drawStars();
})();

// ── Navigate to room page ──────────────────────────────────────
// We navigate to room.html and let room.js handle the socket.
// The landing page just validates input and redirects.

function showError(elId, msg) {
  document.getElementById(elId).textContent = msg;
}

function goToRoom(code, username, isHost) {
  const params = new URLSearchParams({ code, username, host: isHost ? '1' : '0' });
  window.location.href = `/room.html?${params}`;
}

// ── Create Room ────────────────────────────────────────────────
document.getElementById('create-btn').addEventListener('click', () => {
  const username = document.getElementById('create-username').value.trim();
  showError('create-error', '');
  if (!username) { showError('create-error', 'Please enter your display name.'); return; }
  // Pass a placeholder code; room.js will create the room and get the real code
  goToRoom('NEW', username, true);
});

// ── Join Room ──────────────────────────────────────────────────
document.getElementById('join-btn').addEventListener('click', () => {
  const username = document.getElementById('join-username').value.trim();
  const code     = document.getElementById('join-code').value.trim().toUpperCase();
  showError('join-error', '');
  if (!username) { showError('join-error', 'Please enter your display name.'); return; }
  if (code.length < 4) { showError('join-error', 'Enter a valid room code (6 characters).'); return; }
  goToRoom(code, username, false);
});

// ── Enter key shortcuts ────────────────────────────────────────
document.getElementById('create-username').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('create-btn').click();
});
document.getElementById('join-username').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('join-code').focus();
});
document.getElementById('join-code').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('join-btn').click();
});
