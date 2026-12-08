// Plinkermon battle screen: a little pixel scene with attack animations, drawn on a canvas.
// The server decides everything that happens; this file only plays back the events it is sent.
(function () {
  const G = window.PMGfx;
  const W = 192, H = 128, S = 3, FONT = '"Press Start 2P", ui-monospace, monospace';
  const BG = '#e3efc4', GROUND = '#b5cc7a', INK = '#1a1a1a';
  const FLAGS = { g: 'grd', f: 'foc', s: 'slw', w: 'wk', d: 'diz', p: 'psn' };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mon = (n) => G.mon(n);
  const mult = (a, d) => ((G.chart[a] || []).includes(d) ? 1.5 : (G.chart[d] || []).includes(a) ? 0.67 : 1);

  let B = null; // the running battle
  function tween(ms, fn) {
    return new Promise((res) => {
      const t0 = performance.now();
      (function f(t) { const p = Math.min(1, (t - t0) / ms); fn(p); if (p < 1 && B) requestAnimationFrame(f); else res(); })(t0);
    });
  }
  const mk = (f) => ({ sp: f.sp, sh: f.sh, hp: f.hp, max: f.max, dhp: f.hp, ox: 0, oy: 0, alpha: 1, blink: false, tint: null, label: null, fl: f.fl || '' });

  function start(root, msg, api, onExit) {
    stop();
    const you = msg.you;
    B = { root, api, onExit, you, bid: msg.bid, names: msg.names, stake: msg.stake, T: [[], []], act: [0, 0], F: [null, null], parts: [], floats: [], flash: 0, queue: [], playing: false, over: false, picked: false, left: 0, timer: 0, forfeitArm: 0, menu: 'main', dlgText: '', typing: 0 };
    for (let s = 0; s < 2; s++) { B.T[s] = msg.state.sides[s].team.map((f) => ({ ...f })); B.act[s] = msg.state.sides[s].active; B.F[s] = mk(B.T[s][B.act[s]]); B.F[s].alpha = 0; }
    root.textContent = '';
    const cv = el('canvas', 'pmbcv'); cv.width = W * S; cv.height = H * S; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Plinkermon battle scene');
    B.cv = cv; B.g = cv.getContext('2d'); B.g.imageSmoothingEnabled = false;
    B.dlg = el('div', 'pmdlg'); B.dlg.setAttribute('aria-hidden', 'true');
    B.sr = el('div', 'sr'); B.sr.setAttribute('role', 'log'); B.sr.setAttribute('aria-live', 'polite');
    B.info = el('div', 'pmbinfo'); B.menu = el('div', 'pmbmenu');
    root.append(cv, B.dlg, B.sr, B.info, B.menu);
    B.raf = requestAnimationFrame(frame);
    intro(msg);
  }
  function stop() { if (B) { clearInterval(B.timer); cancelAnimationFrame(B.raf); B = null; } }

  // ---------- drawing ----------
  function spriteAt(g, f, x, y, scale, back) {
    if (!f || f.alpha <= 0) return;
    g.save(); g.globalAlpha = f.alpha;
    if (f.blink) g.globalAlpha = 0;
    const src = G.raw(f.sp, f.sh, back), px = 24 * scale;
    if (f.tint) { // draw on a spare canvas so the colour only covers the creature
      const t = document.createElement('canvas'); t.width = t.height = 24; const tg = t.getContext('2d');
      tg.drawImage(src, 0, 0); tg.globalCompositeOperation = 'source-atop'; tg.fillStyle = f.tint; tg.fillRect(0, 0, 24, 24);
      g.drawImage(src, x + f.ox, y + f.oy, px, px); g.drawImage(t, x + f.ox, y + f.oy, px, px);
    } else g.drawImage(src, x + f.ox, y + f.oy, px, px);
    g.restore();
  }
  function box(g, x, y, w, h) { g.fillStyle = INK; g.fillRect(x, y, w, h); g.fillStyle = '#f2f6e4'; g.fillRect(x + 2, y + 2, w - 4, h - 4); }
  function hpBar(g, x, y, f) {
    const pct = Math.max(0, f.dhp) / f.max;
    g.fillStyle = INK; g.fillRect(x, y, 52, 8); g.fillStyle = '#fff'; g.fillRect(x + 2, y + 2, 48, 4);
    g.fillStyle = pct > 0.5 ? '#3a9a3a' : pct > 0.2 ? '#d8a820' : '#c83a3a'; g.fillRect(x + 2, y + 2, Math.round(48 * pct), 4);
  }
  function flagText(f) { return f.fl.split('').map((c) => FLAGS[c]).filter(Boolean).join(' '); }
  function frame() {
    if (!B) return;
    const g = B.g; g.setTransform(S, 0, 0, S, 0, 0); g.imageSmoothingEnabled = false;
    g.fillStyle = B.flash > 0 ? '#fff' : BG; g.fillRect(0, 0, W, H); if (B.flash > 0) B.flash--;
    g.fillStyle = GROUND; g.beginPath(); g.ellipse(152, 66, 36, 6, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(46, 116, 46, 8, 0, 0, 7); g.fill();
    const me = B.you, foe = 1 - B.you;
    spriteAt(g, B.F[foe], 136, 14, 2, false);
    spriteAt(g, B.F[me], 10, 44, 3, true);
    for (const p of B.parts) { p.x += p.vx; p.y += p.vy; p.life--; g.fillStyle = p.c; g.fillRect(Math.round(p.x), Math.round(p.y), p.s, p.s); }
    B.parts = B.parts.filter((p) => p.life > 0);
    g.font = '8px ' + FONT; g.textBaseline = 'top';
    for (const t of B.floats) { t.y -= 0.35; t.life--; g.fillStyle = INK; g.fillText(t.text, t.x + 1, Math.round(t.y) + 1); g.fillStyle = t.c; g.fillText(t.text, t.x, Math.round(t.y)); }
    B.floats = B.floats.filter((t) => t.life > 0);
    for (const s of [foe, me]) { // little labels over a creature when something happens to it
      const f = B.F[s]; if (!f || !f.label) continue;
      const x = s === me ? 30 : 144, y = s === me ? 34 : 6, w = f.label.length * 8 + 6;
      box(g, x, y, w, 14); g.fillStyle = INK; g.fillText(f.label, x + 3, y + 3);
    }
    // name plates
    const ff = B.F[foe], mf = B.F[me];
    if (ff && ff.alpha > 0) { box(g, 2, 3, 100, 34); g.fillStyle = INK; g.fillText(mon(ff.sp).name, 7, 8); g.fillText('hp', 7, 19); hpBar(g, 26, 19, ff); g.font = '8px ' + FONT; g.fillStyle = '#5a5a30'; g.fillText(flagText(ff), 7, 28); }
    if (mf && mf.alpha > 0) { box(g, 88, 76, 100, 48); g.fillStyle = INK; g.fillText(mon(mf.sp).name, 93, 81); g.fillText('hp', 93, 92); hpBar(g, 112, 92, mf); g.fillStyle = INK; g.fillText(Math.max(0, Math.ceil(mf.dhp)) + '/' + mf.max, 93, 102); g.fillStyle = '#5a5a30'; g.fillText(flagText(mf), 93, 112); }
    B.raf = requestAnimationFrame(frame);
  }

  // ---------- helpers for the animations ----------
  const nm = (s) => (s === B.you ? '' : 'foe ') + mon(B.F[s].sp).name;
  async function say(text, hold) {
    if (!B) return;
    const my = ++B.typing; B.dlg.textContent = ''; B.sr.append(el('div', '', text));
    for (let i = 1; i <= text.length && B && B.typing === my; i++) { B.dlg.textContent = text.slice(0, i); await sleep(16); }
    if (B && B.typing === my) { B.dlg.textContent = text; await sleep(hold == null ? 500 : hold); }
  }
  const pos = (s) => (s === B.you ? { x: 46, y: 80 } : { x: 160, y: 38 });
  function burst(s, big) {
    const p = pos(s); const cols = ['#1a1a1a', '#e8b820', '#fff', '#d83a3a'];
    for (let i = 0; i < (big ? 18 : 10); i++) { const a = Math.random() * 6.28, v = 0.6 + Math.random() * (big ? 2 : 1.3); B.parts.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 16 + Math.random() * 10, s: big ? 3 : 2, c: cols[i % 4] }); }
  }
  function floatText(s, text, c) { const p = pos(s); B.floats.push({ x: p.x - text.length * 4, y: p.y - 20, text, c: c || '#c83a3a', life: 50 }); }
  async function lunge(s) {
    const f = B.F[s], d = s === B.you ? 1 : -1;
    await tween(110, (p) => { f.ox = d * 12 * p; f.oy = -d * 5 * p; });
    await tween(150, (p) => { f.ox = d * 12 * (1 - p); f.oy = -d * 5 * (1 - p); });
  }
  async function blink(s, n) { const f = B.F[s]; for (let i = 0; i < n; i++) { f.blink = !f.blink; f.ox = f.blink ? 2 : -2; await sleep(55); } f.blink = false; f.ox = 0; }
  async function hpTo(s, hp) { const f = B.F[s], from = f.dhp; f.hp = hp; await tween(420, (p) => { f.dhp = from + (hp - from) * p; }); f.dhp = hp; }
  async function tint(s, c) { const f = B.F[s]; f.tint = c; await sleep(220); f.tint = null; }
  async function label(s, text) { const f = B.F[s]; f.label = text; await sleep(650); if (B) f.label = null; }
  async function slideIn(s) { const f = B.F[s], d = s === B.you ? -1 : 1; f.alpha = 1; await tween(420, (p) => { f.ox = d * 90 * (1 - p); }); f.ox = 0; }
  async function slideOut(s) { const f = B.F[s], d = s === B.you ? -1 : 1; await tween(300, (p) => { f.ox = d * 90 * p; }); f.alpha = 0; f.ox = 0; }
  async function sinkAway(s) { const f = B.F[s]; await tween(650, (p) => { f.oy = 28 * p; f.alpha = 1 - p; }); f.oy = 0; f.alpha = 0; }
  const BUFF = { guard: ['braced itself!', 'guard'], focus: ['is focused!', 'focus'] };
  const DEBUFF = { slow: ['got slowed down!', 'slow'], weak: ['got weaker!', 'weak'], dizzy: ['got dizzy!', 'dizzy'], poison: ['was poisoned!', 'poison'] };

  async function intro(msg) {
    const me = B.you, foe = 1 - me;
    await say('foe ' + B.names[foe] + ' wants to battle!' + (B.stake ? ' stake: ' + B.stake + ' plinks.' : ''), 600);
    await slideIn(foe); await say('foe ' + mon(B.F[foe].sp).name + ' appeared!', 400);
    await say('go ' + mon(B.F[me].sp).name + '!', 100); await slideIn(me); await sleep(250);
    if (B) { startClock(msg.ms); menu('main'); }
  }

  async function playEvents(ev) {
    for (const e of ev) {
      if (!B) return;
      const s = e.side, f = B.F[s];
      if (e.k === 'use') { await say(nm(s) + ' used ' + e.move + '!', 150); await lunge(s); }
      else if (e.k === 'fail') await say(nm(s) + ' is too dizzy to move!');
      else if (e.k === 'hit') {
        if (e.recoil) { await say(nm(s) + ' hurt itself!', 100); burst(s, false); await blink(s, 4); floatText(s, '-' + e.amt); await hpTo(s, e.hp); continue; }
        burst(s, e.eff === 'strong'); if (e.eff === 'strong') B.flash = 3; floatText(s, '-' + e.amt);
        await blink(s, e.eff === 'strong' ? 8 : 6); await hpTo(s, e.hp); B.T[s][B.act[s]].hp = e.hp;
        if (e.eff === 'strong') await say("it's super effective!", 350); else if (e.eff === 'weak') await say("it's not very effective...", 350);
      }
      else if (e.k === 'heal') { floatText(s, '+' + e.amt, '#2a8a2a'); await tint(s, 'rgba(80,220,80,.55)'); await hpTo(s, e.hp); await say(nm(s) + ' got some hp back!', 250); }
      else if (e.k === 'buff') { label(s, BUFF[e.what][1]); tint(s, 'rgba(255,255,255,.5)'); await say(nm(s) + ' ' + BUFF[e.what][0], 250); }
      else if (e.k === 'debuff') { label(s, DEBUFF[e.what][1]); tint(s, 'rgba(120,60,160,.45)'); await say(nm(s) + ' ' + DEBUFF[e.what][0], 250); }
      else if (e.k === 'poison') { await say(nm(s) + ' is hurt by poison!', 100); await tint(s, 'rgba(120,60,160,.5)'); floatText(s, '-' + e.amt); await hpTo(s, e.hp); B.T[s][B.act[s]].hp = e.hp; }
      else if (e.k === 'faint') { await say(nm(s) + ' fainted!', 200); await sinkAway(s); }
      else if (e.k === 'swap') {
        if (f.alpha > 0) { await say(s === B.you ? 'come back, ' + mon(f.sp).name + '!' : 'foe withdrew ' + mon(f.sp).name + '.', 100); await slideOut(s); }
        B.act[s] = e.idx; const nf = mk(B.T[s][e.idx]); nf.alpha = 0; B.F[s] = nf;
        await say(s === B.you ? 'go ' + mon(nf.sp).name + '!' : 'foe sent out ' + mon(nf.sp).name + '!', 100); await slideIn(s);
      }
    }
  }
  // make the picture match what the server says (in case anything was missed)
  function sync(state) {
    for (let s = 0; s < 2; s++) {
      const sd = state.sides[s]; B.T[s] = sd.team.map((f) => ({ ...f })); B.act[s] = sd.active;
      const f = B.F[s], t = B.T[s][sd.active];
      if (f && f.sp === t.sp && f.sh === t.sh) { f.hp = f.dhp = t.hp; f.fl = t.fl; f.max = t.max; if (t.hp > 0) f.alpha = 1; } else { B.F[s] = mk(t); }
    }
  }

  // ---------- menus ----------
  function teamDots() {
    const wrap = el('div', 'pmdots');
    for (const s of [B.you, 1 - B.you]) {
      const g = el('span', 'pmdotg'); g.append(el('b', '', s === B.you ? 'you' : 'foe'));
      for (const f of B.T[s]) g.append(el('i', f.hp > 0 ? 'on' : 'off'));
      wrap.append(g);
    }
    wrap.setAttribute('aria-label', 'creatures left, you ' + B.T[B.you].filter((f) => f.hp > 0).length + ', foe ' + B.T[1 - B.you].filter((f) => f.hp > 0).length);
    return wrap;
  }
  function timerText() { return B.left > 0 ? 'time left: ' + B.left : ''; }
  function startClock(ms) {
    clearInterval(B.timer); B.left = Math.round(ms / 1000);
    B.timer = setInterval(() => { if (!B) return; B.left = Math.max(0, B.left - 1); const t = B.info.querySelector('.pmtime'); if (t) t.textContent = timerText(); }, 1000);
  }
  function send(o) { B.api.send({ t: 'pm-act', bid: B.bid, ...o }); B.picked = true; menu('wait'); }
  function menu(kind) {
    if (!B) return; B.menu.textContent = ''; B.info.textContent = ''; B.menuKind = kind;
    const me = B.you, mf = B.F[me], foeF = B.F[1 - me], sd = B.T[me], forced = B.forced;
    B.info.append(teamDots(), el('span', 'pmtime', timerText()));
    const b = (label, fn, cls, dis) => { const x = el('button', 'pmbtn ' + (cls || ''), label); x.type = 'button'; x.disabled = !!dis; x.addEventListener('click', fn); B.menu.append(x); return x; };
    if (kind === 'wait') { B.dlg.textContent = 'waiting for ' + B.names[1 - me] + '...'; return; }
    if (kind === 'done') return;
    if (kind === 'swap' || forced) {
      B.dlg.textContent = forced ? 'who comes next?' : 'switch to who?';
      sd.forEach((f, i) => { const x = b(mon(f.sp).name + '  ' + f.hp + '/' + f.max + (i === B.act[me] ? ' (out)' : ''), () => send({ k: 'swap', i }), '', f.hp <= 0 || i === B.act[me]); x.prepend(G.sprite(f.sp, f.sh, false, 1)); });
      if (!forced) b('back', () => menu('main'), 'alt');
      return;
    }
    if (kind === 'fight') {
      B.dlg.textContent = 'which move?';
      const m = mon(mf.sp), foeType = mon(foeF.sp).type;
      m.moves.forEach((mv, i) => {
        const eff = mv.p > 0 ? mult(m.type, foeType) : 1;
        const x = b(mv.n + '  ' + mv.ps + (eff > 1 ? '  strong' : eff < 1 ? '  weak' : ''), () => send({ k: 'move', i }), eff > 1 ? 'good' : eff < 1 ? 'bad' : '');
        x.title = mv.fx ? mv.fx : '';
      });
      b('back', () => menu('main'), 'alt');
      return;
    }
    B.dlg.textContent = 'what will ' + mon(mf.sp).name + ' do?';
    b('fight', () => menu('fight')); b('switch', () => menu('swap'), '', B.T[me].filter((f, i) => f.hp > 0 && i !== B.act[me]).length === 0);
    const fb = b(B.forfeitArm ? 'sure? give up' : 'give up', () => { if (!B.forfeitArm) { B.forfeitArm = 1; fb.textContent = 'sure? give up'; setTimeout(() => { if (B) { B.forfeitArm = 0; fb.textContent = 'give up'; } }, 3000); return; } B.api.send({ t: 'pm-forfeit' }); }, 'alt');
    B.menu.firstChild && B.menu.firstChild.focus();
  }

  // ---------- messages from the server ----------
  async function pump() {
    if (B.playing) return; B.playing = true;
    while (B && B.queue.length) {
      const m = B.queue.shift();
      if (m.t === 'pm-battle-turn') {
        clearInterval(B.timer); B.menu.textContent = ''; B.info.textContent = ''; B.picked = false;
        await playEvents(m.ev); if (!B) return; sync(m.state); B.forced = m.state.sides[B.you].forced; B.over = m.over;
        if (!m.over) {
          const mustWait = m.state.sides[1 - B.you].forced && !B.forced;
          startClock(m.ms);
          if (mustWait) { menu('wait'); B.dlg.textContent = 'foe is choosing who comes next...'; } else menu(B.forced ? 'swap' : 'main');
        }
      } else if (m.t === 'pm-battle-end') await finish(m);
    }
    if (B) B.playing = false;
  }
  async function finish(m) {
    clearInterval(B.timer); B.menu.textContent = ''; B.info.textContent = '';
    const won = m.winner === B.you, draw = m.winner === null;
    let line = draw ? 'it is a draw!' : won ? 'you won the battle!' : 'you lost the battle.';
    if (m.why === 'left') line = won ? 'the other player left. you win!' : line;
    if (m.why === 'afk') line = won ? 'they fell asleep. you win!' : 'you took too long. you lost.';
    await say(line, 300);
    let extra = '';
    if (m.stake) extra = m.delta > 0 ? 'you won ' + m.delta + ' plinks!' : m.delta < 0 ? 'you lost ' + (-m.delta) + ' plinks.' : 'stake returned.';
    else if (m.delta > 0) extra = '+' + m.delta + ' plinks' + (m.note === 'limit-day' ? ' (daily limit reached)' : '');
    else if (m.note === 'limit-pair') extra = 'no plinks: you already played them 3 times today.';
    else if (m.note === 'limit-day') extra = 'no plinks: daily limit reached.';
    if (extra) await say(extra, 200);
    B.dlg.textContent = line + (extra ? ' ' + extra : '');
    const x = el('button', 'pmbtn', 'continue'); x.type = 'button'; x.addEventListener('click', () => { const cb = B && B.onExit; stop(); if (cb) cb(m); }); B.menu.append(x); x.focus();
  }
  function onMsg(m) {
    if (!B || m.bid !== B.bid) return;
    if (m.t === 'pm-battle-picked') { if (m.who === 'opp' && B.menuKind === 'wait') B.dlg.textContent = B.names[1 - B.you] + ' is ready. waiting for you...'; return; }
    if (m.t === 'pm-battle-bad') { if (!B.playing) { B.picked = false; menu('main'); } return; }
    B.queue.push(m); pump();
  }
  window.PMBattle = { start, stop, onMsg, get active() { return !!B; } };
})();
