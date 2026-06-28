/**
 * MediaChat — WebRTC video/voice chat using native RTCPeerConnection.
 * Mesh topology: each user connects directly to every other user.
 */
class MediaChat {
  constructor(socket, myId) {
    this.socket = socket;
    this.myId = myId;
    this.localStream = null;
    this.peers = new Map(); // peerId -> { pc, audioEl, videoEl }
    this.muted = false;
    this.cameraOff = false;
    this.active = false;
    
    // Callbacks to notify UI
    this.onLocalStream = null;
    this.onRemoteStream = null;
    this.onPeerClosed = null;

    this._iceConfig = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    };

    this._bindSocketEvents();
  }

  async start() {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      this.active = true;
      if (this.onLocalStream) this.onLocalStream(this.localStream);
      return true;
    } catch (err) {
      console.error('Camera/Microphone access denied:', err);
      return false;
    }
  }

  stop() {
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    this.peers.forEach((peer, id) => this._closePeer(id));
    this.peers.clear();
    this.active = false;
  }

  // Called when a new user joins → we initiate offer to them
  initiateCall(peerId) {
    if (!this.active || this.peers.has(peerId)) return;
    this._createPeer(peerId, true);
  }

  // Called when existing user should connect to a new peer (receiver)
  receiveCall(peerId) {
    if (!this.active || this.peers.has(peerId)) return;
    this._createPeer(peerId, false);
  }

  _createPeer(peerId, isInitiator) {
    const pc = new RTCPeerConnection(this._iceConfig);
    this.peers.set(peerId, { pc, stream: new MediaStream() });

    // Add local tracks
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => pc.addTrack(t, this.localStream));
    }

    // Remote tracks
    pc.ontrack = (e) => {
      const peer = this.peers.get(peerId);
      if (!peer) return;
      e.streams[0].getTracks().forEach(t => {
        if (!peer.stream.getTracks().includes(t)) {
          peer.stream.addTrack(t);
        }
      });
      if (this.onRemoteStream) this.onRemoteStream(peerId, peer.stream);
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.socket.emit('rtc-ice', { to: peerId, type: 'chat', candidate: e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      if (['disconnected','failed','closed'].includes(pc.connectionState)) {
        this._closePeer(peerId);
      }
    };

    if (isInitiator) {
      pc.createOffer().then(offer => {
        pc.setLocalDescription(offer);
        this.socket.emit('rtc-offer', { to: peerId, type: 'chat', offer });
      });
    }
  }

  _closePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.pc.close();
    if (this.onPeerClosed) this.onPeerClosed(peerId);
    this.peers.delete(peerId);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach(t => { t.enabled = !this.muted; });
    }
    return this.muted;
  }

  toggleCamera() {
    this.cameraOff = !this.cameraOff;
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(t => { t.enabled = !this.cameraOff; });
    }
    return this.cameraOff;
  }

  _bindSocketEvents() {
    this.socket.on('rtc-offer', async ({ from, type, offer }) => {
      if (!this.active || type !== 'chat') return;
      if (!this.peers.has(from)) this._createPeer(from, false);
      const peer = this.peers.get(from);
      await peer.pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      this.socket.emit('rtc-answer', { to: from, type: 'chat', answer });
    });

    this.socket.on('rtc-answer', async ({ from, type, answer }) => {
      if (type !== 'chat') return;
      const peer = this.peers.get(from);
      if (peer) await peer.pc.setRemoteDescription(new RTCSessionDescription(answer));
    });

    this.socket.on('rtc-ice', async ({ from, type, candidate }) => {
      if (type !== 'chat') return;
      const peer = this.peers.get(from);
      if (peer && candidate) {
        try { await peer.pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
      }
    });
  }
}
