// Singleplayer games (Snake and Tetris). They run entirely on this computer, no server involved.
(function () {
  'use strict';
  const css = (n, d) => { try { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; } catch { return d; } };
  const best = {
    get(k) { try { return Number(localStorage.getItem('plinkroom-best-' + k)) || 0; } catch { return 0; } },
    set(k, v) { try { localStorage.setItem('plinkroom-best-' + k, String(v)); } catch {} },
  };
  const isTyping = (e) => { const t = e.target && e.target.tagName; return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT'; };

  let cur = null; // the running game: { stop(), restart(), pause() }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function board(ctx, w, h) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); }
  function overlay(ctx, w, h, title, sub) {
    ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = 'bold ' + Math.round(w / 12) + 'px monospace'; ctx.fillText(title, w / 2, h / 2 - 6);
    ctx.font = Math.round(w / 26) + 'px monospace'; ctx.fillText(sub, w / 2, h / 2 + w / 12);
  }

  // ---------------- Snake ----------------
  function snake(cv, ui) {
    const N = 20, S = cv.width / N, ctx = cv.getContext('2d');
    let body, dir, queue, food, score, dead, paused, started, timer, stopped = false;
    const bestKey = 'snake';
    function spawn() {
      for (let i = 0; i < 500; i++) { const f = { x: Math.floor(Math.random() * N), y: Math.floor(Math.random() * N) }; if (!body.some((b) => b.x === f.x && b.y === f.y)) return f; }
      return null;
    }
    function reset() {
      body = [{ x: 10, y: 10 }, { x: 9, y: 10 }, { x: 8, y: 10 }]; dir = { x: 1, y: 0 }; queue = []; score = 0; dead = false; paused = false; started = false; food = spawn();
      schedule(); ui.score('Score 0   Best ' + best.get(bestKey)); draw();
    }
    function schedule() { clearInterval(timer); timer = setInterval(step, Math.max(55, 130 - score * 3)); }
    function step() {
      if (stopped) return;
      if (cv.offsetParent === null) { paused = true; }
      if (dead || paused || !started) return;
      if (queue.length) { const d = queue.shift(); if (d.x !== -dir.x || d.y !== -dir.y) dir = d; }
      const h = { x: body[0].x + dir.x, y: body[0].y + dir.y };
      if (h.x < 0 || h.y < 0 || h.x >= N || h.y >= N || body.some((b, i) => i < body.length - 1 && b.x === h.x && b.y === h.y)) {
        dead = true; if (score > best.get(bestKey)) best.set(bestKey, score); ui.score('Game over. Score ' + score + '   Best ' + best.get(bestKey)); draw(); return;
      }
      body.unshift(h);
      if (food && h.x === food.x && h.y === food.y) { score++; food = spawn(); schedule(); ui.score('Score ' + score + '   Best ' + Math.max(score, best.get(bestKey))); } else body.pop();
      draw();
    }
    function draw() {
      board(ctx, cv.width, cv.height);
      if (food) { ctx.fillStyle = '#f00'; ctx.fillRect(food.x * S + 1, food.y * S + 1, S - 2, S - 2); }
      ctx.fillStyle = '#0c0';
      body.forEach((b) => ctx.fillRect(b.x * S + 1, b.y * S + 1, S - 2, S - 2));
      if (!started && !dead) overlay(ctx, cv.width, cv.height, 'SNAKE', 'Press an arrow key');
      else if (paused && !dead) overlay(ctx, cv.width, cv.height, 'PAUSED', 'Press P to carry on');
      else if (dead) overlay(ctx, cv.width, cv.height, 'GAME OVER', 'Press Enter or Restart');
    }
    function key(e) {
      if (stopped || isTyping(e) || cv.offsetParent === null) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const map = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] };
      if (map[k]) {
        e.preventDefault(); if (dead) return;
        const d = { x: map[k][0], y: map[k][1] }; const last = queue.length ? queue[queue.length - 1] : dir;
        if (d.x === -last.x && d.y === -last.y) return;
        if (d.x === last.x && d.y === last.y) { if (!started) { started = true; paused = false; draw(); } return; }
        if (queue.length < 3) queue.push(d);
        if (!started) { started = true; paused = false; draw(); }
      } else if (k === 'p' || k === ' ') { e.preventDefault(); if (started && !dead) { paused = !paused; draw(); } }
      else if (k === 'Enter' && dead) { e.preventDefault(); reset(); }
    }
    document.addEventListener('keydown', key);
    reset();
    return {
      stop() { stopped = true; clearInterval(timer); document.removeEventListener('keydown', key); },
      restart: reset,
      pause() { if (started && !dead && !paused) { paused = true; draw(); } },
    };
  }

  // ---------------- Tetris ----------------
  const SHAPES = {
    I: [[0, 1], [1, 1], [2, 1], [3, 1]], O: [[1, 0], [2, 0], [1, 1], [2, 1]], T: [[1, 0], [0, 1], [1, 1], [2, 1]],
    S: [[1, 0], [2, 0], [0, 1], [1, 1]], Z: [[0, 0], [1, 0], [1, 1], [2, 1]], J: [[0, 0], [0, 1], [1, 1], [2, 1]], L: [[2, 0], [0, 1], [1, 1], [2, 1]],
  };
  const COLORS = { I: '#0ff', O: '#ff0', T: '#a0f', S: '#0c0', Z: '#f00', J: '#00f', L: '#f80' };
  const SIZE = { I: 4, O: 4, T: 3, S: 3, Z: 3, J: 3, L: 3 };
  function tetris(cv, ui) {
    const W = 10, H = 20, ctx = cv.getContext('2d'), S = cv.height / H, sideW = cv.width - W * S;
    let grid, piece, next, bag, score, lines, level, dead, paused, started, timer, stopped = false;
    const bestKey = 'tetris';
    const refill = () => { const k = Object.keys(SHAPES); for (let i = k.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [k[i], k[j]] = [k[j], k[i]]; } bag = bag.concat(k); };
    const take = () => { if (bag.length < 2) refill(); return bag.shift(); };
    function mk(type) { return { type, cells: SHAPES[type].map((c) => c.slice()), x: Math.floor((W - SIZE[type]) / 2), y: type === 'I' ? -1 : 0 }; }
    const rot = (p) => { const n = SIZE[p.type] - 1; return p.cells.map(([x, y]) => [n - y, x]); };
    function fits(cells, px, py) { return cells.every(([x, y]) => { const gx = px + x, gy = py + y; return gx >= 0 && gx < W && gy < H && (gy < 0 || !grid[gy][gx]); }); }
    function reset() {
      grid = Array.from({ length: H }, () => Array(W).fill(null)); bag = []; score = 0; lines = 0; level = 1; dead = false; paused = false; started = false;
      next = take(); spawn(); sched(); status(); draw();
    }
    function spawn() { piece = mk(next); next = take(); if (!fits(piece.cells, piece.x, piece.y)) { dead = true; if (score > best.get(bestKey)) best.set(bestKey, score); status(); } }
    function sched() { clearInterval(timer); timer = setInterval(tick, Math.max(90, 800 - (level - 1) * 70)); }
    function status() { ui.score((dead ? 'Game over. ' : '') + 'Score ' + score + '   Lines ' + lines + '   Level ' + level + '   Best ' + Math.max(score, best.get(bestKey))); }
    function lock() {
      piece.cells.forEach(([x, y]) => { const gy = piece.y + y; if (gy >= 0) grid[gy][piece.x + x] = piece.type; });
      let n = 0;
      for (let y = H - 1; y >= 0; y--) if (grid[y].every(Boolean)) { grid.splice(y, 1); grid.unshift(Array(W).fill(null)); n++; y++; }
      if (n) { score += [0, 100, 300, 500, 800][n] * level; lines += n; const lv = 1 + Math.floor(lines / 10); if (lv !== level) { level = lv; sched(); } }
      spawn(); status();
    }
    function tick() {
      if (stopped) return;
      if (cv.offsetParent === null) paused = true;
      if (dead || paused || !started) return;
      if (fits(piece.cells, piece.x, piece.y + 1)) piece.y++; else lock();
      draw();
    }
    function block(x, y, s, col) { ctx.fillStyle = col; ctx.fillRect(x + 1, y + 1, s - 2, s - 2); }
    function draw() {
      board(ctx, cv.width, cv.height);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, W * S, cv.height - 1);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[y][x]) block(x * S, y * S, S, COLORS[grid[y][x]]);
      if (!dead) piece.cells.forEach(([x, y]) => { if (piece.y + y >= 0) block((piece.x + x) * S, (piece.y + y) * S, S, COLORS[piece.type]); });
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.font = '14px monospace'; ctx.fillText('NEXT', W * S + 14, 24);
      const ps = S * 0.8; SHAPES[next].forEach(([x, y]) => block(W * S + 14 + x * ps, 36 + y * ps, ps, COLORS[next]));
      ctx.font = '12px monospace'; ctx.fillStyle = '#fff';
      ['arrows: move', 'up: turn', 'space: drop', 'p: pause'].forEach((t, i) => ctx.fillText(t, W * S + 14, 150 + i * 18));
      if (!started && !dead) overlay2('TETRIS', 'Press an arrow key');
      else if (paused && !dead) overlay2('PAUSED', 'Press P to carry on');
      else if (dead) overlay2('GAME OVER', 'Press Enter or Restart');
    }
    function overlay2(t, s) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W * S, cv.height); ctx.clip(); overlay(ctx, W * S, cv.height, t, s); ctx.restore(); }
    function key(e) {
      if (stopped || isTyping(e) || cv.offsetParent === null) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'Enter' && dead) { e.preventDefault(); reset(); return; }
      if (k === 'p') { e.preventDefault(); if (started && !dead) { paused = !paused; draw(); } return; }
      if (dead) return;
      const used = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'a', 'd', 'w', 's'];
      if (!used.includes(k)) return;
      e.preventDefault();
      if (!started) { started = true; paused = false; }
      else if (paused) return;
      if (k === 'ArrowLeft' || k === 'a') { if (fits(piece.cells, piece.x - 1, piece.y)) piece.x--; }
      else if (k === 'ArrowRight' || k === 'd') { if (fits(piece.cells, piece.x + 1, piece.y)) piece.x++; }
      else if (k === 'ArrowUp' || k === 'w') { const c = rot(piece); for (const dx of [0, -1, 1, -2, 2]) if (fits(c, piece.x + dx, piece.y)) { piece.cells = c; piece.x += dx; break; } }
      else if (k === 'ArrowDown' || k === 's') { if (fits(piece.cells, piece.x, piece.y + 1)) { piece.y++; score += 1; status(); } else lock(); }
      else if (k === ' ') { let n = 0; while (fits(piece.cells, piece.x, piece.y + 1)) { piece.y++; n++; } score += n * 2; lock(); }
      draw();
    }
    document.addEventListener('keydown', key);
    reset();
    return {
      stop() { stopped = true; clearInterval(timer); document.removeEventListener('keydown', key); },
      restart: reset,
      pause() { if (started && !dead && !paused) { paused = true; draw(); } },
    };
  }

  window.PlinkSolo = {
    start(kind, cv, ui) {
      this.stop();
      cv.width = kind === 'tetris' ? 400 : 440; cv.height = kind === 'tetris' ? 480 : 440;
      cur = kind === 'tetris' ? tetris(cv, ui) : snake(cv, ui);
    },
    stop() { if (cur) { cur.stop(); cur = null; } },
    restart() { if (cur) cur.restart(); },
    pause() { if (cur) cur.pause(); },
    active() { return !!cur; },
  };
})();
