// Plinkroom server: one shared room, JSON over WebSocket. Nothing is saved to disk.
const http = require('http');
const { WebSocketServer } = require('ws');
const { startAccounts } = require('./accounts');
const { createPm } = require('./pm');

const PORT = process.env.PORT || 8080;
const HISTORY_MAX = 50;      // text messages replayed to someone who signs in
const RECENT_MAX = 300;      // messages the server remembers (so they can be replied to, edited or deleted)
const STATUSES = ['online', 'away', 'busy'];
const NUDGE_GAP = 4500;      // the app waits 5 s between nudges; 4.5 s here leaves room for network jitter
const EDIT_MS = Number(process.env.EDIT_WINDOW_MS) || 4 * 60 * 1000; // messages can be edited for 4 minutes
const EDIT_GRACE = Number(process.env.EDIT_WINDOW_MS) ? 0 : 10000;
const INVITE_MS = Number(process.env.INVITE_MS) || 45000;
const PIC_RE = /^(?:[0-9a-f.]{1024}|[0-9a-f.]{100})$/; // 32 x 32 pixel picture (older 10 x 10 ones still accepted), one colour code (0-f) per pixel, "." = empty
const GAME_TYPES = ['connect4', 'tictactoe', 'pong', 'battleship', 'tank', 'rps', 'dots', 'plinko'];
const RATE_MAX = Number(process.env.RATE_MAX) || 20; // messages per 5 seconds per connection

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Plinkroom server is running.\n');
});
let accounts = null; // set once the database is ready; null means Plinkermon accounts are off
startAccounts().then((a) => { accounts = a; });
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

const gameBusy = (id) => inGame.has(id) || [...invites.values()].some((i) => i.from === id || i.to === id);
const pmx = createPm({ getAccounts: () => accounts, users, byId, send, gameBusy });
const busy = (id) => gameBusy(id) || pmx.busy(id);
const cleanStake = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? Math.min(n, pmx.C.stakeMax) : 0; };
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
      if (p.s[scorer] >= PONG_WIN) { g.over = true; g.winner = scorer === 0 ? 'R' : 'Y'; status = 'win'; clearInterval(g.timer); g.timer = null; pmx.settle(g); }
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

// ---- battleship: each side's fleet stays on the server until the game is over ----
const BS_N = 10, BS_FLEET = [5, 4, 3, 3, 2];
function bsFleet(ships) { // returns [{cells:[...]}] or null when the layout is not a legal fleet
  if (!Array.isArray(ships) || ships.length !== BS_FLEET.length) return null;
  const lens = ships.map((x) => x && x.len).sort((a, b) => b - a);
  if (lens.join() !== BS_FLEET.join()) return null;
  const used = new Set(), out = [];
  for (const sh of ships) {
    if (![sh.x, sh.y, sh.len, sh.dir].every(Number.isInteger) || (sh.dir !== 0 && sh.dir !== 1)) return null;
    const cells = [];
    for (let k = 0; k < sh.len; k++) {
      const x = sh.x + (sh.dir === 0 ? k : 0), y = sh.y + (sh.dir === 1 ? k : 0);
      if (x < 0 || y < 0 || x >= BS_N || y >= BS_N || used.has(y * BS_N + x)) return null;
      used.add(y * BS_N + x); cells.push(y * BS_N + x);
    }
    out.push({ cells });
  }
  return out;
}

// ---- tank duel: arena 400 x 300, walls, bouncing shots, first to 5 ----
const TKW = 400, TKH = 300, TANK_R = 11, TANK_SPD = 95, TANK_ROT = 2.8, BUL_SPD = 230, BUL_R = 3, BUL_LIFE = 4, BUL_MAX = 4, BUL_BOUNCES = 3, TANK_TICK = 33;
const TANK_WIN = Number(process.env.TANK_WIN) || 5;
const TWALLS = [[190, 125, 20, 50], [80, 50, 16, 80], [304, 170, 16, 80], [130, 200, 90, 14], [180, 86, 90, 14]]; // x, y, w, h (the layout is the same turned upside down)
const rectHit = (x, y, r, w) => {
  const cx = clamp(x, w[0], w[0] + w[2]), cy = clamp(y, w[1], w[1] + w[3]), dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy < r * r || (x >= w[0] && x <= w[0] + w[2] && y >= w[1] && y <= w[1] + w[3]);
};
const tankBlocked = (x, y, r) => x < r || y < r || x > TKW - r || y > TKH - r || TWALLS.some((w) => rectHit(x, y, r, w));
function tankRound(g) {
  const t = g.tank;
  t.t = [{ x: 40, y: 150, a: 0, alive: true }, { x: 360, y: 150, a: Math.PI, alive: true }];
  t.b = []; t.phase = 'serve'; t.until = Date.now() + 1800;
}
function tankMsg(g, st, extra) {
  const t = g.tank, o = { t: 'game-state', gid: g.gid, k: 1, T: t.t.map((x) => [Math.round(x.x * 10) / 10, Math.round(x.y * 10) / 10, Math.round(x.a * 100) / 100, x.alive ? 1 : 0]), B: t.b.map((b) => [Math.round(b.x), Math.round(b.y)]), s: t.s.slice(), st };
  return extra ? Object.assign(o, extra) : o;
}
function tankTick(g) {
  const t = g.tank, now = Date.now(), dt = Math.min(0.1, (now - g.last) / 1000); g.last = now;
  const send2 = (o) => { for (const id of [g.ids.R, g.ids.Y]) { const x = byId(id); if (x) send(x.ws, o); } };
  if (t.phase === 'serve') {
    if (now >= t.until) { t.phase = 'play'; send2(tankMsg(g, 'play')); }
    return;
  }
  if (t.phase === 'between') {
    if (now >= t.until) { tankRound(g); send2(tankMsg(g, 'serve', { reset: 1, wait: t.until - now })); }
    return;
  }
  for (let i = 0; i < 2; i++) {
    const k = t.t[i]; if (!k.alive) continue;
    if (now - t.inAt[i] > 800) t.m[i] = 0; // the app stopped sending, so the tank stops
    const m = t.m[i];
    k.a += ((m & 2 ? 1 : 0) - (m & 1 ? 1 : 0)) * TANK_ROT * dt;
    const v = ((m & 4 ? 1 : 0) - (m & 8 ? 1 : 0) * 0.6) * TANK_SPD * dt, o = t.t[1 - i];
    const nx = k.x + Math.cos(k.a) * v, ny = k.y + Math.sin(k.a) * v;
    if (!tankBlocked(nx, k.y, TANK_R) && Math.hypot(nx - o.x, k.y - o.y) >= TANK_R * 2) k.x = nx;
    if (!tankBlocked(k.x, ny, TANK_R) && Math.hypot(k.x - o.x, ny - o.y) >= TANK_R * 2) k.y = ny;
    if (t.n[i] > t.seen[i]) { // a new shot was asked for
      t.seen[i] = t.n[i];
      if (t.b.filter((b) => b.o === i).length < BUL_MAX) t.b.push({ o: i, x: k.x + Math.cos(k.a) * (TANK_R + BUL_R + 1), y: k.y + Math.sin(k.a) * (TANK_R + BUL_R + 1), vx: Math.cos(k.a) * BUL_SPD, vy: Math.sin(k.a) * BUL_SPD, age: 0, bn: 0 });
    }
  }
  const killed = [false, false];
  t.b = t.b.filter((b) => {
    b.age += dt;
    if (b.age > BUL_LIFE) return false;
    const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
    const hx = tankBlocked(nx, b.y, BUL_R), hy = tankBlocked(b.x, ny, BUL_R);
    if (hx || hy || tankBlocked(nx, ny, BUL_R)) {
      if (++b.bn > BUL_BOUNCES) return false;
      if (hx || !hy) b.vx = -b.vx; if (hy || !hx) b.vy = -b.vy;
    } else { b.x = nx; b.y = ny; }
    for (let i = 0; i < 2; i++) {
      const k = t.t[i];
      if (k.alive && (b.o !== i || b.age > 0.25) && Math.hypot(b.x - k.x, b.y - k.y) < TANK_R + BUL_R) { killed[i] = true; return false; }
    }
    return true;
  });
  if (killed[0] || killed[1]) {
    t.t.forEach((k, i) => { if (killed[i]) k.alive = false; });
    if (killed[0] && !killed[1]) t.s[1]++; else if (killed[1] && !killed[0]) t.s[0]++;
    let st = 'round', extra = { x: killed.map((v) => (v ? 1 : 0)) };
    const w = t.s[0] >= TANK_WIN ? 'R' : t.s[1] >= TANK_WIN ? 'Y' : null;
    if (w) { g.over = true; g.winner = w; st = 'win'; extra.by = w; clearInterval(g.timer); g.timer = null; pmx.settle(g); }
    else { t.phase = 'between'; t.until = now + 1800; }
    send2(tankMsg(g, st, extra));
    return;
  }
  send2(tankMsg(g, 'play'));
}
function tankStart(g) {
  clearInterval(g.timer);
  g.tank = { s: [0, 0], m: [0, 0], n: [0, 0], seen: [0, 0], inAt: [0, 0], t: [], b: [], phase: 'serve', until: 0 };
  tankRound(g);
  g.last = Date.now(); g.timer = setInterval(() => tankTick(g), TANK_TICK);
}

// ---- dots and boxes: 4x4 boxes. edges 0-19 are horizontal (row*4+col), 20-43 vertical (row*5+col). board = 44 edge owners then 16 box owners ----
const DB_EDGES = 44;
function dbBoxEdges(b) { const r = Math.floor(b / 4), c = b % 4; return [r * 4 + c, (r + 1) * 4 + c, 20 + r * 5 + c, 20 + r * 5 + c + 1]; }
function dbAdjBoxes(e) {
  if (e < 20) { const r = Math.floor(e / 4), c = e % 4, out = []; if (r > 0) out.push((r - 1) * 4 + c); if (r < 4) out.push(r * 4 + c); return out; }
  const j = e - 20, r = Math.floor(j / 5), c = j % 5, out = []; if (c > 0) out.push(r * 4 + c - 1); if (c < 4) out.push(r * 4 + c); return out;
}
// ---- plinko: both players pick a drop spot, the server drops both discs and keeps the score. 5 rounds, ties play on ----
const PK_N = 7, PK_ROWS = 8, PK_VAL = [50, 20, 10, 20, 10, 20, 50], PK_ROUNDS = 5;
function plinkoWalk(c) { // half-steps down the pegs; the pegs push toward the middle 70% of the time
  let u = c + 0.5; const path = [u];
  for (let i = 0; i < PK_ROWS; i++) {
    let d;
    if (u === 3.5) d = Math.random() < 0.5 ? -0.5 : 0.5;
    else { const t = u > 3.5 ? -0.5 : 0.5; d = Math.random() < 0.7 ? t : -t; }
    let n = u + d; if (n < 0 || n > PK_N) n = u - d;
    u = n; path.push(u);
  }
  return path;
}
const RPS_WIN = 2; // first to 2 round wins
const rpsBeats = (a, b) => (a - b + 3) % 3 === 1; // 0 rock, 1 paper, 2 scissors: paper beats rock, scissors beat paper, rock beats scissors

function startGame(g, rematch) {
  g.over = false; g.winner = null; g.rematch = new Set(); g.paid = false;
  g.turn = g.starter;
  if (g.type === 'connect4') g.board = Array(ROWS * COLS).fill('.');
  else if (g.type === 'tictactoe') g.board = Array(9).fill('.');
  else if (g.type === 'battleship') { g.board = []; g.turn = null; g.bs = { phase: 'place', fleet: { R: null, Y: null }, shots: { R: new Set(), Y: new Set() } }; }
  else if (g.type === 'tank') { g.board = []; g.turn = null; tankStart(g); }
  else if (g.type === 'dots') g.board = Array(DB_EDGES + 16).fill('.');
  else if (g.type === 'rps') { g.board = []; g.turn = null; g.rps = { s: { R: 0, Y: 0 }, pick: { R: null, Y: null } }; }
  else if (g.type === 'plinko') { g.board = []; g.turn = null; g.pk = { round: 1, tot: { R: 0, Y: 0 }, pick: { R: null, Y: null } }; }
  else { g.board = []; g.turn = null; pongStart(g); }
  for (const color of ['R', 'Y']) {
    const me = byId(g.ids[color]), opp = byId(g.ids[color === 'R' ? 'Y' : 'R']);
    if (!me || !opp) continue;
    const out = { t: 'game-start', gid: g.gid, game: g.type, you: color, opp: { id: opp.u.id, name: opp.u.name, pic: opp.u.pic }, turn: g.turn, board: boardStr(g), rematch: !!rematch, stake: g.stake || 0 };
    if (g.type === 'pong') out.state = pongState(g);
    if (g.type === 'tank') out.state = tankMsg(g, 'serve', { wait: g.tank.until - Date.now() });
    if (g.type === 'battleship') out.fleet = BS_FLEET;
    send(me.ws, out);
  }
}

function endGame(g, leaverId, why) {
  clearInterval(g.timer); g.timer = null;
  if (!g.over && !g.paid && leaverId) pmx.settle(g, leaverId);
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
    const stake = cleanStake(m.stake);
    const make = () => {
      const inv = { gid: nextGame++, from: u.id, to: target.u.id, game: m.game, stake, timer: null };
      inv.timer = setTimeout(() => {
        if (!invites.has(inv.gid)) return;
        invites.delete(inv.gid);
        const a = byId(inv.from), b = byId(inv.to);
        if (a) send(a.ws, { t: 'game-decline', gid: inv.gid, from: inv.to, name: b ? b.u.name : '', reason: 'noanswer' });
        if (b) send(b.ws, { t: 'game-invite-cancel', gid: inv.gid, name: a ? a.u.name : '', reason: 'expired' });
      }, INVITE_MS);
      invites.set(inv.gid, inv);
      send(ws, { t: 'game-invite-sent', gid: inv.gid, to: target.u.id, name: target.u.name, game: inv.game, stake });
      send(target.ws, { t: 'game-invite', gid: inv.gid, from: u.id, name: u.name, game: inv.game, stake });
    };
    if (!stake) return make();
    if (!ws.acct || !target.ws.acct || ws.acct.id === target.ws.acct.id) return decline('noacct'); // a wager needs two Plinkermon accounts
    pmx.canStake(ws.acct.id, target.ws.acct.id, stake).then((r) => {
      if (r !== 'ok') return decline(r);
      if (busy(u.id) || busy(target.u.id)) return decline('busy');
      make();
    });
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
    const aa = a.ws.acct, ba = ws.acct, both = aa && ba && aa.id !== ba.id; // plinks only move between two different accounts
    const g = { gid: inv.gid, type: inv.game, ids: { R: a.u.id, Y: u.id }, board: [], over: false, winner: null, turn: 'R', starter: Math.random() < 0.5 ? 'R' : 'Y', rematch: new Set(), stake: both ? inv.stake : 0, acct: { R: both ? aa.id : null, Y: both ? ba.id : null }, paid: false };
    const launch = () => {
      if (inGame.has(a.u.id) || inGame.has(u.id)) return;
      games.set(g.gid, g); inGame.set(a.u.id, g); inGame.set(u.id, g);
      startGame(g, false);
    };
    if (!g.stake) return launch();
    pmx.escrow(g).then((ok) => {
      if (!ok) { send(a.ws, { t: 'game-decline', gid: inv.gid, from: u.id, name: u.name, reason: 'poor' }); send(ws, { t: 'game-invite-cancel', gid: inv.gid, name: a.u.name, reason: 'poor' }); return; }
      launch();
    });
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
    } else if (m.t === 'game-place' && g.type === 'battleship') {
      const color = colorOf(g, u.id);
      if (g.over || g.bs.phase !== 'place' || g.bs.fleet[color]) return;
      const fleet = bsFleet(m.ships);
      if (!fleet) { send(ws, { t: 'game-place-fail', gid: g.gid }); return; }
      g.bs.fleet[color] = fleet;
      send(ws, { t: 'game-placed', gid: g.gid, who: 'you' });
      const opp = byId(other(g, u.id)); if (opp) send(opp.ws, { t: 'game-placed', gid: g.gid, who: 'opp' });
      if (g.bs.fleet.R && g.bs.fleet.Y) {
        g.bs.phase = 'battle'; g.turn = g.starter;
        for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, { t: 'game-battle', gid: g.gid, turn: g.turn }); }
      }
    } else if (m.t === 'game-move' && g.type === 'dots') {
      const color = colorOf(g, u.id);
      if (g.over || color !== g.turn || !Number.isInteger(m.edge) || m.edge < 0 || m.edge >= DB_EDGES || g.board[m.edge] !== '.') return;
      g.board[m.edge] = color;
      let got = 0;
      for (const b of dbAdjBoxes(m.edge)) if (g.board[DB_EDGES + b] === '.' && dbBoxEdges(b).every((e) => g.board[e] !== '.')) { g.board[DB_EDGES + b] = color; got++; }
      const mine = { R: 0, Y: 0 }; for (let b = 0; b < 16; b++) { const o = g.board[DB_EDGES + b]; if (o !== '.') mine[o]++; }
      let status = 'play', by = color;
      if (mine.R + mine.Y === 16) { g.over = true; if (mine.R === mine.Y) status = 'draw'; else { status = 'win'; g.winner = mine.R > mine.Y ? 'R' : 'Y'; by = g.winner; } }
      else if (!got) g.turn = color === 'R' ? 'Y' : 'R';
      const out = { t: 'game-update', gid: g.gid, board: boardStr(g), last: { i: m.edge }, by, turn: g.turn, status };
      for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, out); }
    } else if (m.t === 'game-move' && g.type === 'rps') {
      const color = colorOf(g, u.id);
      if (g.over || ![0, 1, 2].includes(m.pick) || g.rps.pick[color] !== null) return;
      g.rps.pick[color] = m.pick;
      send(ws, { t: 'game-rps', gid: g.gid, ev: 'picked', who: 'you' });
      const opp = byId(other(g, u.id)); if (opp) send(opp.ws, { t: 'game-rps', gid: g.gid, ev: 'picked', who: 'opp' });
      const pk = g.rps.pick;
      if (pk.R !== null && pk.Y !== null) {
        const w = pk.R === pk.Y ? null : rpsBeats(pk.R, pk.Y) ? 'R' : 'Y';
        if (w) g.rps.s[w]++;
        let status = 'play';
        if (w && g.rps.s[w] >= RPS_WIN) { status = 'win'; g.over = true; g.winner = w; }
        const out = { t: 'game-rps', gid: g.gid, ev: 'reveal', picks: { R: pk.R, Y: pk.Y }, w, s: { R: g.rps.s.R, Y: g.rps.s.Y }, status };
        g.rps.pick = { R: null, Y: null };
        for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, out); }
      }
    } else if (m.t === 'game-move' && g.type === 'plinko') {
      const color = colorOf(g, u.id), pk = g.pk;
      if (g.over || !Number.isInteger(m.spot) || m.spot < 0 || m.spot >= PK_N || pk.pick[color] !== null) return;
      pk.pick[color] = m.spot;
      send(ws, { t: 'game-plinko', gid: g.gid, ev: 'picked', who: 'you' });
      const opp = byId(other(g, u.id)); if (opp) send(opp.ws, { t: 'game-plinko', gid: g.gid, ev: 'picked', who: 'opp' });
      if (pk.pick.R !== null && pk.pick.Y !== null) {
        const paths = { R: plinkoWalk(pk.pick.R), Y: plinkoWalk(pk.pick.Y) };
        const slots = { R: Math.floor(paths.R[PK_ROWS]), Y: Math.floor(paths.Y[PK_ROWS]) };
        pk.tot.R += PK_VAL[slots.R]; pk.tot.Y += PK_VAL[slots.Y];
        let status = 'play';
        if (pk.round >= PK_ROUNDS && pk.tot.R !== pk.tot.Y) { status = 'win'; g.over = true; g.winner = pk.tot.R > pk.tot.Y ? 'R' : 'Y'; }
        const out = { t: 'game-plinko', gid: g.gid, ev: 'reveal', round: pk.round, picks: { R: pk.pick.R, Y: pk.pick.Y }, paths, slots, tot: { R: pk.tot.R, Y: pk.tot.Y }, status, w: g.winner };
        pk.round++; pk.pick = { R: null, Y: null };
        for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, out); }
      }
    } else if (m.t === 'game-move' && g.type === 'battleship') {
      const color = colorOf(g, u.id), foe = color === 'R' ? 'Y' : 'R';
      if (g.over || g.bs.phase !== 'battle' || color !== g.turn || !Number.isInteger(m.cell) || m.cell < 0 || m.cell >= BS_N * BS_N || g.bs.shots[color].has(m.cell)) return;
      g.bs.shots[color].add(m.cell);
      const ship = g.bs.fleet[foe].find((x) => x.cells.includes(m.cell));
      let res = ship ? 'hit' : 'miss', sunk = null;
      if (ship && ship.cells.every((c) => g.bs.shots[color].has(c))) { res = 'sunk'; sunk = ship.cells; }
      let status = 'play';
      if (g.bs.fleet[foe].every((x) => x.cells.every((c) => g.bs.shots[color].has(c)))) { status = 'win'; g.over = true; g.winner = color; }
      else g.turn = foe;
      const out = { t: 'game-update', gid: g.gid, by: color, cell: m.cell, res, turn: g.turn, status };
      if (sunk) out.ship = sunk;
      if (status === 'win') out.fleets = { R: g.bs.fleet.R.map((x) => x.cells), Y: g.bs.fleet.Y.map((x) => x.cells) }; // now the layouts can be shown
      for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, out); }
    } else if (m.t === 'game-input' && g.type === 'tank') {
      if (g.over || !g.tank) return;
      const i = colorOf(g, u.id) === 'R' ? 0 : 1, tk = g.tank;
      tk.m[i] = (m.m | 0) & 15; tk.inAt[i] = Date.now();
      if (Number.isInteger(m.n) && m.n > tk.n[i] && m.n - tk.n[i] < 20) tk.n[i] = m.n;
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
        if (g.stake > 0) { // the same wager again, if both can still pay it
          pmx.escrow(g).then((ok) => {
            if (!games.has(g.gid)) return;
            if (!ok) { g.stake = 0; for (const id of [g.ids.R, g.ids.Y]) { const p = byId(id); if (p) send(p.ws, { t: 'game-chat', gid: g.gid, name: 'Plinkermon', text: 'Not enough plinks for the wager again, so this rematch is just for fun.' }); } }
            startGame(g, true);
          });
        } else startGame(g, true);
      }
    } else if (m.t === 'game-chat') {
      const text = clean(m.text, 200);
      const opp = byId(other(g, u.id));
      if (text && opp) send(opp.ws, { t: 'game-chat', gid: g.gid, name: u.name, text });
    } else if (m.t === 'game-leave') {
      endGame(g, u.id, 'left');
    }
    if (g.over && !g.paid && m.t !== 'game-leave') pmx.settle(g); // a finished game pays out exactly once
  }
}

// ---------------- connections ----------------

// ---------------- Plinkermon accounts ----------------
// acct-register / acct-login {name, pass}, acct-resume {token}, acct-logout {}. Every answer is one acct-result.
// The password and token only travel over the connection and are never stored or logged as plain text.
async function handleAcct(ws, m) {
  const reply = (o) => send(ws, { t: 'acct-result', op: m.t.slice(5), ...o });
  if (!accounts) return reply({ ok: false, reason: 'unavailable' });
  if (ws.acctBusy) return reply({ ok: false, reason: 'busy' }); // one account request at a time per connection
  ws.acctBusy = true;
  try {
    let r;
    if (m.t === 'acct-register') r = await accounts.register(m.name, m.pass);
    else if (m.t === 'acct-login') r = await accounts.login(m.name, m.pass);
    else if (m.t === 'acct-resume') r = await accounts.resume(m.token);
    else if (m.t === 'acct-logout') { await accounts.logout(m.token); const u0 = users.get(ws); if (u0) pmx.onLeave(u0); ws.acct = null; pmx.pushOnline(); return reply({ ok: true, out: true }); }
    else return;
    if (r.ok) { ws.acct = r.account; reply({ ok: true, account: r.account, token: r.token }); pmx.pushOnline(); return; }
    ws.acct = null; pmx.pushOnline();
    reply({ ok: false, reason: r.reason });
  } catch (e) {
    console.log('account error: ' + e.message);
    reply({ ok: false, reason: 'unavailable' });
  } finally { ws.acctBusy = false; }
}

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
    } else if (m.t.startsWith('acct-')) {
      handleAcct(ws, m);
    } else if (m.t.startsWith('pm-')) {
      pmx.handle(ws, u, m);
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
    pmx.onLeave(u);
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
