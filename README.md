# 🎬 CineSync — Watch Together

Watch movies with friends in real-time — synchronized playback, voice chat, and local video sharing.

## Features

| Feature | Description |
|---|---|
| 🏠 **Rooms** | Create a room, get a 6-char code, share with friends |
| ▶️ **YouTube Sync** | Paste any YouTube URL — playback synced across all viewers |
| 🔗 **Direct URL** | Stream any `.mp4` / `.webm` link together |
| 📁 **Local Video** | Host selects a downloaded file → streamed P2P via WebRTC to all peers |
| 🎙️ **Voice Chat** | Browser-native WebRTC audio with mute/unmute |
| 💬 **Chat** | Real-time text chat in the room |
| 👑 **Host Controls** | Host controls play/pause/seek; guests follow in sync |

---

## Run Locally

```bash
# 1. Install dependencies
npm install

# 2. Start the server
npm start

# 3. Open in browser
open http://localhost:3000
```

---

## Deploy to Railway (Free, Internet-accessible)

1. **Push to GitHub**
   ```bash
   git init
   git add .
   git commit -m "Initial CineSync"
   git remote add origin https://github.com/YOUR_USERNAME/cinesync.git
   git push -u origin main
   ```

2. **Deploy on Railway**
   - Go to [railway.app](https://railway.app) → New Project → Deploy from GitHub
   - Select your `cinesync` repo
   - Railway auto-detects Node.js and deploys using `railway.toml`
   - Your app gets a public URL like `https://cinesync-production.up.railway.app`

3. **Share the URL** with your friends — they can join rooms from anywhere!

---

## Deploy to Render (Alternative)

1. Go to [render.com](https://render.com) → New Web Service
2. Connect your GitHub repo
3. Set:
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
4. Deploy — free tier available

---

## Project Structure

```
cinesync/
├── server.js              # Express + Socket.IO backend
├── package.json
├── Dockerfile             # Container deploy
├── railway.toml           # Railway config
└── public/
    ├── index.html         # Landing page
    ├── room.html          # Watch room
    ├── css/
    │   ├── index.css      # Landing styles
    │   └── room.css       # Room styles
    └── js/
        ├── index.js       # Landing page logic
        ├── player.js      # YouTube + HTML5 video controller
        ├── voice.js       # WebRTC voice chat
        ├── localVideo.js  # Local file P2P streaming
        └── room.js        # Main room coordinator
```

---

## Notes

- **Local video sharing**: Files are sent peer-to-peer via WebRTC DataChannel — nothing is uploaded to the server. All peers must be connected during the transfer.
- **YouTube**: Videos with embedding disabled by the uploader cannot be played.
- **Voice chat**: Requires microphone permission in the browser.
- **Rooms**: Stored in-memory — rooms reset when the server restarts.
