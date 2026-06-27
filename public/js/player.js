/**
 * player.js — Unified video player controller.
 * Wraps YouTube IFrame API and HTML5 <video> behind one interface.
 */
class VideoPlayer {
  constructor({ ytContainer, htmlVideo }) {
    this.ytContainer = ytContainer;
    this.htmlVideo = htmlVideo;
    this.type = null;
    this.ytPlayer = null;
    this._listeners = {};
    this._ytReady = false;
    this._duration = 0;
  }

  on(event, fn) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(fn);
  }

  _emit(event, data) {
    (this._listeners[event] || []).forEach(fn => fn(data));
  }

  // ── Load sources ────────────────────────────────────────────

  loadYouTube(videoId) {
    this.type = 'youtube';
    this.ytContainer.style.display = 'block';
    this.htmlVideo.style.display = 'none';

    if (this.ytPlayer) {
      this.ytPlayer.loadVideoById(videoId);
      return;
    }

    this.ytPlayer = new YT.Player('yt-player-inner', {
      videoId,
      playerVars: { autoplay: 0, controls: 0, rel: 0, modestbranding: 1, iv_load_policy: 3 },
      events: {
        onReady: (e) => { this._ytReady = true; this._emit('ready', e); },
        onStateChange: (e) => { this._onYTStateChange(e); },
        onError: (e) => { this._emit('error', e); }
      }
    });
  }

  loadURL(url) {
    this.type = 'url';
    this.ytContainer.style.display = 'none';
    this.htmlVideo.style.display = 'block';
    this.htmlVideo.src = url;
    this.htmlVideo.load();

    this.htmlVideo.onloadedmetadata = () => {
      this._duration = this.htmlVideo.duration;
      this._emit('ready', {});
    };
    this._bindHTMLEvents();
  }

  loadLocalBlob(blobUrl, filename) {
    this.type = 'local';
    this.ytContainer.style.display = 'none';
    this.htmlVideo.style.display = 'block';
    this.htmlVideo.src = blobUrl;
    this.htmlVideo.load();

    this.htmlVideo.onloadedmetadata = () => {
      this._duration = this.htmlVideo.duration;
      this._emit('ready', {});
    };
    this._bindHTMLEvents();
  }

  _bindHTMLEvents() {
    this.htmlVideo.onplay  = () => this._emit('play', { time: this.htmlVideo.currentTime });
    this.htmlVideo.onpause = () => this._emit('pause', { time: this.htmlVideo.currentTime });
    this.htmlVideo.onseeked = () => this._emit('seek', { time: this.htmlVideo.currentTime });
    this.htmlVideo.ontimeupdate = () => this._emit('timeupdate', { time: this.htmlVideo.currentTime, duration: this.htmlVideo.duration || 0 });
  }

  _onYTStateChange(e) {
    const S = YT.PlayerState;
    if (e.data === S.PLAYING) this._emit('play', { time: this.ytPlayer.getCurrentTime() });
    if (e.data === S.PAUSED)  this._emit('pause', { time: this.ytPlayer.getCurrentTime() });
    if (e.data === S.ENDED)   this._emit('ended', {});
    this._startYTProgress();
  }

  _startYTProgress() {
    clearInterval(this._ytTick);
    this._ytTick = setInterval(() => {
      if (!this.ytPlayer || typeof this.ytPlayer.getCurrentTime !== 'function') return;
      const state = this.ytPlayer.getPlayerState();
      if (state === YT.PlayerState.PLAYING) {
        this._emit('timeupdate', { time: this.ytPlayer.getCurrentTime(), duration: this.ytPlayer.getDuration() });
      }
    }, 500);
  }

  // ── Controls ─────────────────────────────────────────────────

  play() {
    if (this.type === 'youtube' && this.ytPlayer) this.ytPlayer.playVideo();
    else if (this.htmlVideo.src) this.htmlVideo.play().catch(() => {});
  }

  pause() {
    if (this.type === 'youtube' && this.ytPlayer) this.ytPlayer.pauseVideo();
    else if (this.htmlVideo.src) this.htmlVideo.pause();
  }

  seek(time) {
    if (this.type === 'youtube' && this.ytPlayer) this.ytPlayer.seekTo(time, true);
    else if (this.htmlVideo.src) this.htmlVideo.currentTime = time;
  }

  getCurrentTime() {
    if (this.type === 'youtube' && this.ytPlayer && typeof this.ytPlayer.getCurrentTime === 'function')
      return this.ytPlayer.getCurrentTime();
    return this.htmlVideo.currentTime || 0;
  }

  getDuration() {
    if (this.type === 'youtube' && this.ytPlayer && typeof this.ytPlayer.getDuration === 'function')
      return this.ytPlayer.getDuration();
    return this.htmlVideo.duration || 0;
  }

  setVolume(v) {
    if (this.type === 'youtube' && this.ytPlayer) this.ytPlayer.setVolume(v * 100);
    this.htmlVideo.volume = v;
  }

  mute()   { if (this.type === 'youtube' && this.ytPlayer) this.ytPlayer.mute();   else this.htmlVideo.muted = true; }
  unmute() { if (this.type === 'youtube' && this.ytPlayer) this.ytPlayer.unMute(); else this.htmlVideo.muted = false; }

  isMuted() {
    if (this.type === 'youtube' && this.ytPlayer) return this.ytPlayer.isMuted();
    return this.htmlVideo.muted;
  }
}
