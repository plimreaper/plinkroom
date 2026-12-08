// Plinkermon pictures: sprites and cards are drawn from the data in pmdata.js (nothing is loaded from the internet).
(function () {
  const D = window.PM_DATA, BY = new Map(D.creatures.map((c) => [c.n, c]));
  const K = '#101018', ART = '#ecece4';
  const TYPES = {
    stink: { frame: '#789632', face: '#c4d878', badge: '#647828', fl: '#46501e' },
    goo: { frame: '#8c64c8', face: '#d6c4f0', badge: '#5a3c96', fl: '#462878' },
    wobble: { frame: '#dcb432', face: '#faeca0', badge: '#966e14', fl: '#6e500a' },
    chomp: { frame: '#d25050', face: '#f8c8c4', badge: '#962828', fl: '#781e1e' },
    spring: { frame: '#32aaaa', face: '#beece8', badge: '#146e6e', fl: '#0a5050' },
    clank: { frame: '#828796', face: '#d6d8e0', badge: '#505464', fl: '#3c4050' },
  };
  const SHINY = { frame: '#3c78dc', face: '#c8e2ff', badge: '#1e50aa', fl: '#1e3c78', tag: '#4696ff' };
  const CH = '0123456789abcdefghijklmnopqrstuvwxyz';
  const cache = new Map();
  // a 24 x 24 picture of the creature. back = seen from behind (no face), shiny = the blue version
  function raw(n, shiny, back) {
    const key = n + (shiny ? 's' : '') + (back ? 'b' : '');
    let c = cache.get(key); if (c) return c;
    const m = BY.get(n); c = document.createElement('canvas'); c.width = c.height = 24;
    const g = c.getContext('2d'), pal = shiny ? m.spal : m.pal, px = back ? m.b : m.f;
    for (let i = 0; i < 576; i++) { const ch = px[i]; if (ch === '.') continue; g.fillStyle = pal[CH.indexOf(ch)]; g.fillRect(i % 24, (i / 24) | 0, 1, 1); }
    cache.set(key, c); return c;
  }
  function sprite(n, shiny, back, scale) {
    const c = document.createElement('canvas'); c.width = c.height = 24 * scale;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(raw(n, shiny, back), 0, 0, 24 * scale, 24 * scale);
    c.className = 'pmsprite'; c.setAttribute('aria-hidden', 'true'); return c;
  }
  const FONT = '"Press Start 2P", ui-monospace, monospace';
  // a whole card, 160 x 222 units drawn at scale s (same look as the card pictures)
  function card(n, shiny, s) {
    const m = BY.get(n), t = shiny ? SHINY : TYPES[m.type];
    const W = 160, H = 222, c = document.createElement('canvas'); c.width = W * s; c.height = H * s;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.scale(s, s); g.textBaseline = 'top';
    const R = (x0, y0, x1, y1, col) => { g.fillStyle = col; g.fillRect(x0, y0, x1 - x0 + 1, y1 - y0 + 1); };
    const T = (txt, x, y, size, col) => { g.font = size + 'px ' + FONT; g.fillStyle = col; g.fillText(txt, x, y); };
    R(0, 0, W - 1, H - 1, K); R(2, 2, W - 3, H - 3, t.frame); R(5, 5, W - 6, H - 6, t.face);
    if (m.name.length <= 8) T(m.name, 10, 9, 16, K); else T(m.name, 10, 11, 12, K);
    const tw = m.type.length * 8;
    R(10, 30, 10 + tw + 8, 43, t.badge); T(m.type, 14, 33, 8, '#fffff0');
    const rn = shiny ? 'shiny' : m.rar, rw = rn.length * 8, x0 = 10 + tw + 8 + 5;
    R(x0, 30, x0 + rw + 8, 43, shiny ? SHINY.tag : K); T(rn, x0 + 4, 33, 8, shiny ? K : '#fffff0');
    R(9, 48, W - 10, 106, K); R(10, 49, W - 11, 105, ART);
    if (shiny) {
      for (let y = 49; y < 105; y += 4) for (let x = 10 + ((y / 4 | 0) % 2) * 2; x < W - 10; x += 8) R(x, y, x, y, '#cde1fa');
      for (const [x, y] of [[24, 62], [132, 94], [32, 94], [128, 74]]) { R(x - 2, y, x + 2, y, '#3c8cff'); R(x, y - 2, x, y + 2, '#3c8cff'); }
    }
    g.imageSmoothingEnabled = false; g.drawImage(raw(n, shiny, false), (W - 48) / 2 - 4, 53, 48, 48);
    const hs = 'hp ' + m.hp; T(hs, W - 11 - hs.length * 8, 53, 8, K);
    let y = 112;
    for (const mv of m.moves) { T(mv.n, 10, y, 8, K); T(mv.ps, W - 10 - mv.ps.length * 8, y, 8, K); R(10, y + 10, W - 11, y + 10, t.frame); y += 14; }
    m.flav.forEach((l, i) => T(l, 10, y + 2 + i * 10, 8, t.fl));
    T('#' + String(n).padStart(2, '0') + '/30', 10, H - 17, 8, K); T('plinkermon', W - 10 - 80, H - 17, 8, K);
    c.className = 'pmcard'; c.setAttribute('role', 'img');
    c.setAttribute('aria-label', (shiny ? 'shiny ' : '') + m.name + ', ' + m.type + ' type, ' + (shiny ? 'shiny' : m.rar) + ', hp ' + m.hp + '. ' + m.moves.map((v) => v.n).join(', ') + '. ' + m.flav.join(' '));
    return c;
  }
  const ready = () => (document.fonts && document.fonts.load ? Promise.all([document.fonts.load('8px "Press Start 2P"'), document.fonts.load('16px "Press Start 2P"')]).catch(() => {}) : Promise.resolve());
  window.PMGfx = { raw, sprite, card, ready, mon: (n) => BY.get(n), all: D.creatures, TYPES, SHINY, chart: D.chart };
})();
