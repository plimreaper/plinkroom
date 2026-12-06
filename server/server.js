// Plinkroom server: one shared room, JSON over WebSocket. Nothing is saved to disk.
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const HISTORY_MAX = 50;      // text messages replayed to someone who signs in
const RECENT_MAX = 300;      // messages the server remembers (so they can be replied to, edited or deleted)
const STATUSES = ['online', 'away', 'busy'];
const NUDGE_GAP = 4500;      // the app waits 5 s between nudges; 4.5 s here leaves room for network jitter
const EDIT_MS = Number(process.env.EDIT_WINDOW_MS) || 4 * 60 * 1000; // messages can be edited for 4 minutes
const EDIT_GRACE = Number(process.env.EDIT_WINDOW_MS) ? 0 : 10000;
const INVITE_MS = Number(process.env.INVITE_MS) || 45000;
const PIC_RE = /^(?:[0-9a-f.]{1024}|[0-9a-f.]{100})$/; // 32 x 32 pixel picture (older 10 x 10 ones still accepted), one colour code (0-f) per pixel, "." = empty
const GAME_TYPES = ['connect4', 'tictactoe', 'pong'];
const RATE_MAX = Number(process.env.RATE_MAX) || 20; // messages per 5 seconds per connection

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Plinkroom server is running.\n');
});
const wss = new WebSocketServer({ server, maxPayload: 1.6 * 1024 * 1024 });

let nextId = 1;
let nextMsg = 1;
const users = new Map(); // ws -> {id,name,status,mood,pic,bio,ver}
const recent = [];       // {mid,uid,name,kind,text,at,edited,deleted,reply}
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
const send = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const broadcast = (o, except) => { for (const ws of users.keys()) if (ws !== except) send(ws, o); };
const broadcastAll = (o) => { for (const ws of users.keys()) send(ws, o); };
const list = () => [...users.values()];
const entryOf = (ws) => [...users.entries()].find(([w]) => w === ws);
const byId = (id) => { const e = [...users.entries()].find(([, v]) => v.id === id); return e ? { ws: e[0], u: e[1] } : null; };
const findMsg = (mid) => recent.find((e) => e.mid === mid);
const cleanPic = (v) => (typeof v === 'string' && PIC_RE.test(v) ? v : '');

// ---------------- games ----------------
const COLS = 7, ROWS = 6;
const games = new Map();   // gid -> game
const inGame = new Map();  // user id -> game
const invites = new Map(); // gid -> {gid,from,to,game,timer}
let nextGame = 1;

const busy = (id) => inGame.has(id) || [...invites.values()].some((i) => i.from === id || i.to === id);
const boardStr = (g) => g.board.join('');
const other = (g, id) => (g.ids.R === id ? g.ids.Y : g.ids.R);
const colorOf = (g, id) => (g.ids.R === id ? 'R' : g.ids.Y === id ? 'Y' : null);

function winLine(board, r, c, color) {
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const line = [[r, c]];
    for (const s of [1, -1]) {
      let rr = r + dr * s, cc = c + dc * s;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && board[rr * COLS + cc] === color) { line.push([rr, cc]); rr += dr * s; cc += dc * s; }
    }
    if (line.length >= 4) return line;
  }
  return null;
}

// ---- tic-tac-toe: R plays X, Y plays O ----
const TTT_LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const tttWin = (b, c) => TTT_LINES.find((l) => l.every((i) => b[i] === c)) || null;

// ---- pong: the server runs the ball and both paddles, the apps only send up / down / stop ----
const PW = 400, PH = 300, PAD_H = 64, PAD_W = 8, PAD_X = 14, BALL = 6, PSPEED = 280, B0 = 230, BMAX = 520, PONG_WIN = Number(process.env.PONG_WIN) || 7, PONG_TICK = 33;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function pongServe(g, towards) {
  const p = g.pong, ang = Math.random() * 0.8 - 0.4;
  p.bx = PW / 2; p.by = PH / 2; p.speed = B0; p.vx = Math.cos(ang) * B0 * towards; p.vy = Math.sin(ang) * B0; p.serveAt = Date.now() + 1800;
}
function pongState(g, st) {
  const p = g.pong, serving = Date.now() < p.serveAt;
  const o = { t: 'game-state', gid: g.gid, b: [Math.round(p.bx), Math.round(p.by), serving ? 0 : Math.round(p.vx), serving ? 0 : Math.round(p.vy)], p: [Math.round(p.p[0]), Math.round(p.p[1])], s: p.s.slice(), st: st || (serving ? 'serve' : 'play') };
  if (serving) o.wait = p.serveAt - Date.now();
  return o;
}
function pongSend(g, o) { for (const id of [g.ids.R, g.ids.Y]) { const x = byId(id); if (x) send(x.ws, o); } }
function pongTick(g) {
  const p = g.pong, now = Date.now(), dt = Math.min(0.1, (now - g.last) / 1000); g.last = now;
  for (let i = 0; i < 2; i++) {
    if (now - p.inAt[i] > 800) p.dir[i] = 0; // the app stopped sending, so stop the paddle
    p.p[i] = clamp(p.p[i] + p.dir[i] * PSPEED * dt, PAD_H / 2, PH - PAD_H / 2);
  }
  let status = null;
  if (now >= p.serveAt) {
    p.bx += p.vx * dt; p.by += p.vy * dt;
    if (p.by < BALL) { p.by = BALL; p.vy = Math.abs(p.vy); }
    if (p.by > PH - BALL) { p.by = PH - BALL; p.vy = -Math.abs(p.vy); }
    const hit = (i, dir) => {
      const rel = clamp((p.by - p.p[i]) / (PAD_H / 2), -1, 1), ang = rel * 0.95;
      p.speed = Math.min(BMAX, p.speed * 1.06);
      p.vx = Math.cos(ang) * p.speed * dir; p.vy = Math.sin(ang) * p.speed;
    };
    const lf = PAD_X + PAD_W, rf = PW - PAD_X - PAD_W;
    if (p.vx < 0 && p.bx - BALL <= lf && p.bx > PAD_X && Math.abs(p.by - p.p[0]) <= PAD_H / 2 + BALL) { p.bx = lf + BALL; hit(0, 1); }
    else if (p.vx > 0 && p.bx + BALL >= rf && p.bx < PW - PAD_X && Math.abs(p.by - p.p[1]) <= PAD_H / 2 + BALL) { p.bx = rf - BALL; hit(1, -1); }
    let scorer = -1;
    if (p.bx < -BALL * 2) scorer = 1; else if (p.bx > PW + BALL * 2) scorer = 0;
    if (scorer >= 0) {
      p.s[scorer]++;
      if (p.s[scorer] >= PONG_WIN) { g.over = true; g.winner = scorer === 0 ? 'R' : 'Y'; status = 'win'; clearInterval(g.timer); g.timer = null; }
      else pongServe(g, scorer === 0 ? 1 : -1); // the ball goes to the side that has just lost the point
    }
  }
  const o = pongState(g, status);
  if (status) o.by = g.winner;
  pongSend(g, o);
}
function pongStart(g) {
  clearInterval(g.timer);
  g.pong = { p: [PH / 2, PH / 2], dir: [0, 0], inAt: [0, 0], s: [0, 0], bx: PW / 2, by: PH / 2, vx: 0, vy: 0, speed: B0, serveAt: 0 };
  pongServe(g, Math.random() < 0.5 ? 1 : -1);
  g.last = Date.now(); g.timer = setInterval(() => pongTick(g), PONG_TICK);
}

function startGame(g, rematch) {
  g.over = false; g.winner = null; g.rematch = new Set();
  g.turn = g.starter;
  if (g.type === 'connect4') g.board = Array(ROWS * COLS).fill('.');
  else if (g.type === 'tictactoe') g.board = Array(9).fill('.');
  else { g.board = []; g.turn = null; pongStart(g); }
  for (const color of ['R', 'Y']) {
    const me = byId(g.ids[color]), opp = byId(g.ids[color === 'R' ? 'Y' : 'R']);
    if (!me || !opp) continue;
    const out = { t: 'game-start', gid: g.gid, game: g.type, you: color, opp: { id: opp.u.id, name: opp.u.name, pic: opp.u.pic }, turn: g.turn, board: boardStr(g), rematch: !!rematch };
    if (g.type === 'pong') out.state = pongState(g);
    send(me.ws, out);
  }
}

function endGame(g, leaverId, why) {
  clearInterval(g.timer); g.timer = null;
  games.delete(g.gid);
  inGame.delete(g.ids.R); inGame.delete(g.ids.Y);
  const leaver = byId(leaverId);
  const oppId = other(g, leaverId);
  const opp = byId(oppId);
  if (opp) send(opp.ws, { t: 'game-ended', gid: g.gid, reason: why || 'left', name: leaver ? leaver.u.name : '' });
}

function dropInvite(inv) { clearTimeout(inv.timer); invites.delete(inv.gid); }

function handleGame(ws, u, m, now) {
  if (m.t === 'game-invite') {
    const target = byId(m.to);
    const decline = (reason) => send(ws, { t: 'game-decline', from: m.to, name: target ? target.u.name : '', reason });
    if (!GAME_TYPES.includes(m.game) || !target || target.u.id === u.id) return decline('offline');
    if (!u.ver || !target.u.ver || u.ver !== target.u.ver) return decline('version');
    if (busy(u.id)) return decline('selfbusy');
    if (busy(target.u.id)) return decline('busy');
    const inv = { gid: nextGame++, from: u.id, to: target.u.id, game: m.game, timer: null };
    inv.timer = setTimeout(() => {
      if (!invites.has(inv.gid)) return;
      invites.delete(inv.gid);
      const a = byId(inv.from), b = byId(inv.to);
      if (a) send(a.ws, { t: 'game-decline', gid: inv.gid, from: inv.to, name: b ? b.u.name : '', reason: 'noanswer' });
      if (b) send(b.ws, { t: 'game-invite-cancel', gid: inv.gid, name: a ? a.u.name : '', reason: 'expired' });
    }, INVITE_MS);
    invites.set(inv.gid, inv);
    send(ws, { t: 'game-invite-sent', gid: inv.gid, to: target.u.id, name: target.u.name, game: inv.game });
    send(target.ws, { t: 'game-invite', gid: inv.gid, from: u.id, name: u.name, game: inv.game });
  } else if (m.t === 'game-cancel') {
    const inv = invites.get(m.gid);
    if (!inv || inv.from !== u.id) return;
    dropInvite(inv);
    const b = byId(inv.to);
    if (b) send(b.ws, { t: 'game-invite-cancel', gid: inv.gid, name: u.name, reason: 'cancelled' });
  } else if (m.t === 'game-decline') {
    const inv = invites.get(m.gid);
    if (!inv || inv.to !== u.id) return;
    dropInvite(inv);
    const a = byId(inv.from);
    if (a) send(a.ws, { t: 'game-decline', gid: inv.gid, from: u.id, name: u.name, reason: 'declined' });
  } else if (m.t === 'game-accept') {
    const inv = invites.get(m.gid);
    if (!inv || inv.to !== u.id) return;
    dropInvite(inv);
    const a = byId(inv.from);
    if (!a) { send(ws, { t: 'game-invite-cancel', gid: inv.gid, name: '', reason: 'cancelled' }); return; }
    if (inGame.has(a.u.id) || inGame.has(u.id)) return;
    const g = { gid: inv.gid, type: inv.game, ids: { R: a.u.id, Y: u.id }, board: [], over: false, winner: null, turn: 'R', starter: Math.random() < 0.5 ? 'R' : 'Y', rematch: new Set() };
    games.set(g.gid, g); inGame.set(a.u.id, g); inGame.set(u.id, g);
    startGame(g, false);
  } else {
    const g = inGame.get(u.id);
    if (!g || g.gid !== m.gid) return;
    if (m.t === 'game-move' && g.type === 'connect4') {
      const color = colorOf(g, u.id);
      if (g.over || color !== g.turn || !Number.isInteger(m.col) || m.col < 0 || m.col >= COLS) return;
      let row = -1;
      for (let r = ROWS - 1; r >= 0; r--) if (g.board[r * COLS + m.col] === '.') { row = r; break; }
      if (row < 0) return; // column full
      g.board[row * COLS + m.col] = color;
      const line = winLine(g.board, row, m.col, color);
      const full = g.board.slice(0, COLS).every((x) => x !== '.');
      let status = 'play';
      if (line) { status = 'win'; g.over = true; g.winner = color; }
      else if (full) { status = 'draw'; g.over = true; }
      else g.turn = color === 'R' ? 'Y' : 'R';
      const out = { t: 'game-update', gid: g.gid, board: boardStr(g), last: { r: row, c: m.col }, by: color, turn: g.turn, status };
      if (line) out.line = line;
      for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, out); }
    } else if (m.t === 'game-move' && g.type === 'tictactoe') {
      const color = colorOf(g, u.id);
      if (g.over || color !== g.turn || !Number.isInteger(m.cell) || m.cell < 0 || m.cell > 8 || g.board[m.cell] !== '.') return;
      g.board[m.cell] = color;
      const line = tttWin(g.board, color);
      let status = 'play';
      if (line) { status = 'win'; g.over = true; g.winner = color; }
      else if (g.board.every((x) => x !== '.')) { status = 'draw'; g.over = true; }
      else g.turn = color === 'R' ? 'Y' : 'R';
      const out = { t: 'game-update', gid: g.gid, board: boardStr(g), last: { i: m.cell }, by: color, turn: g.turn, status };
      if (line) out.line = line;
      for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, out); }
    } else if (m.t === 'game-input' && g.type === 'pong') {
      if (g.over || !g.pong) return;
      const i = colorOf(g, u.id) === 'R' ? 0 : 1;
      g.pong.dir[i] = m.dir > 0 ? 1 : m.dir < 0 ? -1 : 0; g.pong.inAt[i] = Date.now();
    } else if (m.t === 'game-rematch') {
      if (!g.over) return;
      g.rematch.add(u.id);
      const opp = byId(other(g, u.id));
      if (opp) send(opp.ws, { t: 'game-rematch', gid: g.gid, from: u.id });
      if (g.rematch.has(g.ids.R) && g.rematch.has(g.ids.Y)) {
        g.starter = g.winner ? (g.winner === 'R' ? 'Y' : 'R') : (g.starter === 'R' ? 'Y' : 'R'); // the loser starts; after a draw it alternates
        startGame(g, true);
      }
    } else if (m.t === 'game-chat') {
      const text = clean(m.text, 200);
      const opp = byId(other(g, u.id));
      if (text && opp) send(opp.ws, { t: 'game-chat', gid: g.gid, name: u.name, text });
    } else if (m.t === 'game-leave') {
      endGame(g, u.id, 'left');
    }
  }
}

// ---------------- connections ----------------
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let stamps = [];

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    const now = Date.now();
    if (m.t === 'game-input') { // paddle input is tiny and frequent, so it has its own light limit
      if (now - (ws.lastInput || 0) < 15) return;
      ws.lastInput = now;
      const iu = users.get(ws); if (iu && Number.isInteger(m.gid)) handleGame(ws, iu, m, now);
      return;
    }
    stamps = stamps.filter((s) => now - s < 5000);
    if (stamps.length >= RATE_MAX) return; // rate limit
    stamps.push(now);

    if (m.t === 'join') {
      if (users.has(ws)) return;
      let name = clean(m.name, 20) || 'Guest' + (100 + Math.floor(Math.random() * 900));
      if (list().some((u) => u.name.toLowerCase() === name.toLowerCase())) name = name.slice(0, 16) + '_' + (nextId % 100);
      const u = { id: nextId++, name, status: STATUSES.includes(m.status) ? m.status : 'online', mood: clean(m.mood, 40), pic: cleanPic(m.pic), bio: clean(m.bio, 200), ver: clean(m.ver, 20) };
      users.set(ws, u);
      const history = recent.filter((e) => e.kind === 'text' && !e.deleted).slice(-HISTORY_MAX)
        .map((e) => { const h = { id: e.uid, mid: e.mid, name: e.name, text: e.text, at: e.at }; if (e.edited) h.edited = true; if (e.reply) h.reply = e.reply; return h; });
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
      let reply = null;
      if (Number.isInteger(m.replyTo)) { // the server writes the quote itself, so it cannot be faked
        const o = findMsg(m.replyTo);
        if (o) reply = { mid: o.mid, name: o.name, snippet: o.deleted ? 'message deleted' : o.kind === 'text' ? o.text.slice(0, 80) : o.kind === 'video' ? 'Video' : 'Picture' };
      }
      const mid = nextMsg++;
      recent.push({ mid, uid: u.id, name: u.name, kind: media ? media.kind : 'text', text, at: now, edited: false, deleted: false, reply });
      if (recent.length > RECENT_MAX) recent.shift();
      const msg = { t: 'chat', id: u.id, mid, name: u.name, text, at: now };
      if (media) msg.media = media;
      if (reply) msg.reply = reply;
      broadcast(msg, ws);
      send(ws, { t: 'sent', tmp: typeof m.tmp === 'string' ? m.tmp.slice(0, 24) : '', mid, at: now });
    } else if (m.t === 'edit') {
      const e = findMsg(m.mid);
      const fail = (reason) => send(ws, { t: 'edit-fail', mid: m.mid, reason });
      if (!e || e.deleted) return fail('gone');
      if (e.uid !== u.id) return fail('notyours');
      if (e.kind !== 'text') return fail('media');
      if (now - e.at > EDIT_MS + EDIT_GRACE) return fail('late');
      const text = clean(m.text, 500);
      if (!text) return fail('empty');
      e.text = text; e.edited = true;
      broadcastAll({ t: 'edited', mid: e.mid, text });
    } else if (m.t === 'delete') {
      const e = findMsg(m.mid);
      if (!e || e.deleted || e.uid !== u.id) return;
      e.deleted = true; e.text = '';
      for (const o of recent) if (o.reply && o.reply.mid === e.mid) o.reply = { ...o.reply, snippet: 'message deleted' };
      broadcastAll({ t: 'deleted', mid: e.mid });
    } else if (m.t === 'nudge') {
      if (now - (ws.lastNudge || 0) < NUDGE_GAP) return;
      ws.lastNudge = now;
      broadcast({ t: 'nudge', id: u.id, name: u.name }, ws);
    } else if (m.t === 'profile') {
      // change display name, status message, picture and bio without signing out
      const name = clean(m.name, 20), mood = clean(m.mood, 40);
      if (!name) { send(ws, { t: 'profile-result', ok: false, reason: 'empty' }); return; }
      if (list().some((x) => x !== u && x.name.toLowerCase() === name.toLowerCase())) { send(ws, { t: 'profile-result', ok: false, reason: 'taken' }); return; }
      const oldName = u.name;
      u.name = name; u.mood = mood;
      if (typeof m.pic === 'string') u.pic = cleanPic(m.pic);
      if (typeof m.bio === 'string') u.bio = clean(m.bio, 200);
      send(ws, { t: 'profile-result', ok: true, you: u });
      broadcast({ t: 'update', user: u, oldName }, ws);
    } else if (m.t === 'np') {
      // now playing: just the track name, shown next to the name in everyone's list
      const track = clean(m.track, 60);
      if (track === (u.np || '')) return;
      u.np = track;
      broadcast({ t: 'update', user: u }, ws);
    } else if (m.t === 'typing') {
      broadcast({ t: 'typing', id: u.id, name: u.name, on: !!m.on }, ws);
    } else if (m.t === 'status') {
      if (STATUSES.includes(m.status)) u.status = m.status;
      if (typeof m.mood === 'string') u.mood = clean(m.mood, 40);
      broadcast({ t: 'update', user: u }, ws);
    } else if (m.t === 'call-offer' || m.t === 'call-answer' || m.t === 'call-decline' || m.t === 'call-end') {
      // calls: the server only passes the small setup messages along; the audio goes straight between the two apps
      const target = byId(m.to);
      if (!target) { if (m.t === 'call-offer') send(ws, { t: 'call-decline', from: m.to, reason: 'offline' }); return; }
      const out = { t: m.t, from: u.id, name: u.name };
      if (m.t === 'call-offer' || m.t === 'call-answer') {
        if (typeof m.sdp !== 'string' || m.sdp.length > 30000) return;
        out.sdp = m.sdp;
      }
      if (m.t === 'call-decline' && typeof m.reason === 'string') out.reason = m.reason.slice(0, 20);
      send(target.ws, out);
    } else if (m.t.startsWith('game-')) {
      handleGame(ws, u, m, now);
    }
  });

  ws.on('close', () => {
    const u = users.get(ws);
    if (!u) return;
    // tidy up any invite or game this person was in
    for (const inv of [...invites.values()]) {
      if (inv.from === u.id) { dropInvite(inv); const b = byId(inv.to); if (b) send(b.ws, { t: 'game-invite-cancel', gid: inv.gid, name: u.name, reason: 'cancelled' }); }
      else if (inv.to === u.id) { dropInvite(inv); const a = byId(inv.from); if (a) send(a.ws, { t: 'game-decline', gid: inv.gid, from: u.id, name: u.name, reason: 'offline' }); }
    }
    const g = inGame.get(u.id);
    if (g) endGame(g, u.id, 'left');
    users.delete(ws);
    broadcast({ t: 'left', id: u.id, name: u.name });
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
