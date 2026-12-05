// Plinkroom server: one shared room, JSON over WebSocket. Nothing is saved to disk.
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const HISTORY_MAX = 50;
const STATUSES = ['online', 'away', 'busy'];
const NUDGE_GAP = 4500;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Plinkroom server is running.\n');
});
const wss = new WebSocketServer({ server, maxPayload: 1.6 * 1024 * 1024 });

let nextId = 1;
const users = new Map(); // ws -> {id,name,status,mood}
const history = [];
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const broadcast = (o, except) => { for (const ws of users.keys()) if (ws !== except) send(ws, o); };
const list = () => [...users.values()];

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let stamps = [];

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    const now = Date.now();
    stamps = stamps.filter((s) => now - s < 5000);
    if (stamps.length >= 20) return; // rate limit
    stamps.push(now);

    if (m.t === 'join') {
      if (users.has(ws)) return;
      let name = clean(m.name, 20) || 'Guest' + (100 + Math.floor(Math.random() * 900));
      if (list().some((u) => u.name.toLowerCase() === name.toLowerCase())) name = name.slice(0, 16) + '_' + (nextId % 100);
      const u = { id: nextId++, name, status: STATUSES.includes(m.status) ? m.status : 'online', mood: clean(m.mood, 40) };
      users.set(ws, u);
      send(ws, { t: 'welcome', you: u, users: list(), history });
      broadcast({ t: 'joined', user: u }, ws);
      return;
    }
    const u = users.get(ws);
    if (!u) return;
    if (m.t === 'chat') {
      const text = clean(m.text, 500);
      let media = null;
      if (m.media && typeof m.media.src === 'string' && m.media.src.length <= 1350000 &&
          /^data:(image\/(png|jpeg|gif|webp)|video\/(mp4|webm));base64,[A-Za-z0-9+\/=]+$/.test(m.media.src)) {
        media = { kind: m.media.src.startsWith('data:video') ? 'video' : 'image', src: m.media.src };
      }
      if (!text && !media) return;
      const msg = { t: 'chat', id: u.id, name: u.name, text, at: now };
      if (media) msg.media = media;
      else { history.push(msg); if (history.length > HISTORY_MAX) history.shift(); } // pictures/videos are not kept
      broadcast(msg, ws);
    } else if (m.t === 'nudge') {
      // cooldown: the app waits 5 s between nudges; the server drops any that come too soon (4.5 s leaves room for network jitter)
      if (now - (ws.lastNudge || 0) < NUDGE_GAP) return;
      ws.lastNudge = now;
      broadcast({ t: 'nudge', id: u.id, name: u.name }, ws);
    } else if (m.t === 'profile') {
      // change display name and status message without signing out
      const name = clean(m.name, 20), mood = clean(m.mood, 40);
      if (!name) { send(ws, { t: 'profile-result', ok: false, reason: 'empty' }); return; }
      if (list().some((x) => x !== u && x.name.toLowerCase() === name.toLowerCase())) { send(ws, { t: 'profile-result', ok: false, reason: 'taken' }); return; }
      const oldName = u.name;
      u.name = name; u.mood = mood;
      send(ws, { t: 'profile-result', ok: true, you: u });
      broadcast({ t: 'update', user: u, oldName }, ws);
    } else if (m.t === 'typing') {
      broadcast({ t: 'typing', id: u.id, name: u.name, on: !!m.on }, ws);
    } else if (m.t === 'status') {
      if (STATUSES.includes(m.status)) u.status = m.status;
      if (typeof m.mood === 'string') u.mood = clean(m.mood, 40);
      broadcast({ t: 'update', user: u }, ws);
    } else if (m.t === 'call-offer' || m.t === 'call-answer' || m.t === 'call-decline' || m.t === 'call-end') {
      // calls: the server only passes the small setup messages along; the audio goes straight between the two apps
      const target = [...users.entries()].find(([, v]) => v.id === m.to);
      if (!target) { if (m.t === 'call-offer') send(ws, { t: 'call-decline', from: m.to, reason: 'offline' }); return; }
      const out = { t: m.t, from: u.id, name: u.name };
      if (m.t === 'call-offer' || m.t === 'call-answer') {
        if (typeof m.sdp !== 'string' || m.sdp.length > 30000) return;
        out.sdp = m.sdp;
      }
      if (m.t === 'call-decline' && typeof m.reason === 'string') out.reason = m.reason.slice(0, 20);
      send(target[0], out);
    }
  });

  ws.on('close', () => {
    const u = users.get(ws);
    if (u) { users.delete(ws); broadcast({ t: 'left', id: u.id, name: u.name }); }
  });
  ws.on('error', () => {});
});

// drop dead connections (also keeps free hosts' proxies from idling us out)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 25000);

server.listen(PORT, () => console.log('Plinkroom server listening on ' + PORT));
