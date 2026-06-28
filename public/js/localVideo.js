/**
 * localVideo.js — Local video file streaming via WebRTC DataChannel.
 * Host reads file in chunks → sends to each peer → peer buffers & plays.
 * Supports MP4 and WebM. Other formats are played after full download.
 */

const CHUNK_SIZE = 64 * 1024; // 64KB per chunk

class LocalVideoSender {
  /**
   * @param {File} file
   * @param {RTCPeerConnection[]} peerConnections - array of {id, pc}
   * @param {Function} onProgress - (pct) => void
   */
  constructor(file, peers, onProgress) {
    this.file = file;
    this.peers = peers; // [{id, pc}]
    this.onProgress = onProgress;
    this.channels = new Map();
    
    // Create data channels immediately so they are included in the WebRTC offer
    this.openPromises = this.peers.map(({ id, pc }) => {
      return new Promise((resolve) => {
        const dc = pc.createDataChannel('video-stream-' + id, { ordered: true });
        dc.binaryType = 'arraybuffer';
        dc.onopen = () => { this.channels.set(id, dc); resolve(dc); };
        dc.onerror = (e) => { console.error('DC error', e); resolve(null); };
      });
    });
  }

  async send() {
    const meta = JSON.stringify({ name: this.file.name, size: this.file.size, type: this.file.type });
    const totalChunks = Math.ceil(this.file.size / CHUNK_SIZE);

    // Wait for channels to open
    const channels = (await Promise.all(this.openPromises)).filter(Boolean);
    if (channels.length === 0) return;

    // Send metadata header
    channels.forEach(dc => dc.send(JSON.stringify({ type: 'meta', name: this.file.name, size: this.file.size, mimeType: this.file.type, totalChunks })));

    // Stream chunks
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const slice = this.file.slice(start, start + CHUNK_SIZE);
      const buffer = await slice.arrayBuffer();

      // Wait for buffer headroom
      for (const dc of channels) {
        while (dc.bufferedAmount > 1e6) { // 1MB backpressure
          await new Promise(r => setTimeout(r, 50));
        }
        if (dc.readyState === 'open') dc.send(buffer);
      }

      this.onProgress(Math.round(((i + 1) / totalChunks) * 100));
      
      // Yield to the main thread to prevent lagging video chats
      if (i % 10 === 0) await new Promise(r => setTimeout(r, 0));
    }

    // Done signal
    channels.forEach(dc => dc.send(JSON.stringify({ type: 'done' })));
  }
}

class LocalVideoReceiver {
  /**
   * @param {RTCPeerConnection} pc
   * @param {Function} onReady - (blobUrl) => void
   * @param {Function} onProgress - (pct) => void
   */
  constructor(pc, onReady, onProgress) {
    this.pc = pc;
    this.onReady = onReady;
    this.onProgress = onProgress;
    this.chunks = [];
    this.meta = null;
    this.received = 0;

    pc.ondatachannel = (e) => {
      if (!e.channel.label.startsWith('video-stream')) return;
      this._bind(e.channel);
    };
  }

  _bind(dc) {
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const msg = JSON.parse(e.data);
        if (msg.type === 'meta') { this.meta = msg; this.chunks = []; this.received = 0; }
        if (msg.type === 'done') { this._assemble(); }
      } else {
        this.chunks.push(e.data);
        this.received += e.data.byteLength;
        if (this.meta) {
          this.onProgress(Math.min(99, Math.round((this.received / this.meta.size) * 100)));
        }
      }
    };
  }

  _assemble() {
    const mimeType = this.meta?.mimeType || 'video/mp4';
    const blob = new Blob(this.chunks, { type: mimeType });
    const url = URL.createObjectURL(blob);
    this.onProgress(100);
    this.onReady(url, this.meta?.name || 'video');
  }
}
