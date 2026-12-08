// Plinkermon tab: a TV with channels (team, packs, vending machine, battle, trade, collection).
// Everything that matters (cards, plinks, battles, trades) is decided by the server; this file draws the TV.
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const G = window.PMGfx;
  let api = null, state = 'idle', account = null, notice = '', busyOp = '', typedName = '';
  let view = 'home', st = null, online = [], chal = null, trade = null, opening = null, pick = [], bookSel = null, stakeIdx = 0, sellArm = '', toast = '', toastTimer = 0, tradePick = [], lastBattle = null;
  const STAKES = [0, 10, 25, 50, 100];
  const MSG = {
    badname: 'name needs 3 to 16 letters, numbers, _ or -',
    badpass: 'password needs 6 to 72 characters',
    taken: 'that name is already taken',
    wrong: 'wrong name or password',
    busy: 'too many tries. wait a few minutes',
    unavailable: 'plinkermon is asleep right now. try again soon',
  };
  const REASONS = {
    used: 'you already opened that one today', limit: 'you bought your 2 packs for today', poor: 'not enough plinks', last: 'you only have one of those, so you cannot sell it',
    nocard: 'that card is gone', bad: 'pick 3 different cards', login: 'log in first', gone: 'account not found',
    offline: 'that player is not here', busy: 'they are busy right now', selfbusy: 'finish what you are doing first', noteam: 'pick your team first', selfpoor: 'you do not have enough plinks for that stake', theirpoor: 'they do not have enough plinks for that stake',
    expired: 'no answer. the request ran out of time', declined: 'they said no', cancelled: 'it was cancelled', 'noteam-them': 'they have not picked a team yet', 'noteam-you': 'you have not picked a team yet', idle: 'nobody did anything for a while', error: 'something went wrong',
  };

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(label, fn, cls, dis) { const b = el('button', 'pmbtn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; if (dis) b.disabled = true; if (fn) b.addEventListener('click', fn); return b; }
  const nameOf = (sp) => G.mon(sp).name;
  const price = (c) => (c.sh ? st.cfg.sell.shiny : st.cfg.sell[G.mon(c.sp).rar]);
  const send = (o) => api.send(o);
  const go = (v) => { view = v; notice = ''; sellArm = ''; if (v === 'team') pick = st ? st.team.slice() : []; if (v === 'book') bookSel = null; render(); };
  function say(t) { toast = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast = ''; if (view !== 'battle' || !window.PMBattle.active) render(); }, 4000); }

  // little pictures
  function packPic(hunter) {
    const c = el('canvas', 'pmpackpic'); c.width = 24; c.height = 32; const g = c.getContext('2d');
    const body = hunter ? '#3c78dc' : '#e8b820', dark = hunter ? '#1e50aa' : '#a87810', K = '#101018';
    g.fillStyle = K; g.fillRect(2, 1, 20, 30); g.fillStyle = body; g.fillRect(3, 3, 18, 26); g.fillStyle = dark; g.fillRect(3, 1, 18, 2); g.fillRect(3, 29, 18, 1);
    for (let i = 0; i < 4; i++) { g.fillStyle = dark; g.fillRect(3 + i * 5, 1, 2, 2); }
    g.fillStyle = K; g.fillRect(8, 11, 8, 8); g.fillStyle = hunter ? '#c8e2ff' : '#fff6c0'; g.fillRect(9, 12, 6, 6);
    g.fillStyle = K; g.fillRect(11, 13, 2, 2); if (hunter) { g.fillRect(11, 8, 2, 2); g.fillRect(11, 21, 2, 2); }
    c.setAttribute('aria-hidden', 'true'); return c;
  }
  function thumb(c, fn, extra) { // a creature button: picture and name
    const b = el('button', 'pmthumb' + (c.sh ? ' sh' : '') + (extra ? ' ' + extra : '')); b.type = 'button';
    b.append(G.sprite(c.sp, c.sh, false, 2)); b.append(el('span', null, nameOf(c.sp) + (c.sh ? ' *' : '')));
    b.setAttribute('aria-label', (c.sh ? 'shiny ' : '') + nameOf(c.sp));
    if (fn) b.addEventListener('click', fn);
    return b;
  }
  // how many of each (species + shiny) you own, and which are spare
  function groups() {
    const m = new Map();
    for (const c of st.cards) { const k = String(c.sp) + (c.sh ? 's' : ''); if (!m.has(k)) m.set(k, { sp: c.sp, sh: c.sh, ids: [] }); m.get(k).ids.push(c.id); }
    return m;
  }

  // ---------- screens ----------
  function render() {
    const scr = $('#pmscr'); if (!scr) return;
    if (view === 'battle' && window.PMBattle.active) return;
    scr.textContent = '';
    const head = el('div', 'pmhead'); head.append(el('span', null, 'plinkermon'), el('span', null, account ? account.name + (st ? '  ' + st.plinks + 'p' : '') : 'ch 03'));
    scr.append(head);
    const body = el('div', 'pmbody'); scr.append(body);
    if (state === 'idle' || state === 'checking') body.append(el('p', 'pmbig', 'tuning in...'));
    else if (state === 'off') body.append(el('p', 'pmbig', 'no signal'), el('p', null, MSG.unavailable));
    else if (state === 'out') loginScreen(body);
    else if (state === 'busy') body.append(el('p', 'pmbig', busyOp === 'register' ? 'making account...' : 'logging in...'));
    else if (state === 'in') {
      if (!st) body.append(el('p', 'pmbig', 'loading...'));
      else { popups(body); ({ home, team: teamView, packs: packsView, open: openView, shop: shopView, battle: battleView, trade: tradeView, book: bookView, card: cardView }[view] || home)(body); }
    }
    if (toast) { const t = el('p', 'pmtoast', toast); t.setAttribute('role', 'status'); body.prepend(t); }
    if (notice) { const m = el('p', 'pmerr', notice); m.setAttribute('role', 'alert'); body.append(m); }
  }
  function loginScreen(body) {
    body.append(el('p', 'pmbig', 'log in'));
    const f = el('form', 'pmform'); f.autocomplete = 'on';
    const n = el('input'); n.id = 'pmname'; n.type = 'text'; n.maxLength = 16; n.placeholder = 'name'; n.autocomplete = 'username'; n.setAttribute('aria-label', 'Plinkermon account name'); n.spellcheck = false; n.value = typedName; n.addEventListener('input', () => { typedName = n.value; });
    const p = el('input'); p.id = 'pmpass'; p.type = 'password'; p.maxLength = 72; p.placeholder = 'password'; p.autocomplete = 'current-password'; p.setAttribute('aria-label', 'Plinkermon password');
    const row = el('div', 'pmrow'), li = btn('log in', null); li.type = 'submit'; const mk = btn('make account', null, 'alt');
    row.append(li, mk); f.append(n, p, row);
    const goOp = (op) => {
      const name = n.value.trim(), pass = p.value;
      if (!name || !pass) { notice = 'type a name and a password'; render(); return; }
      notice = ''; state = 'busy'; busyOp = op; render(); api.send({ t: 'acct-' + op, name, pass });
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); goOp('login'); });
    mk.addEventListener('click', () => goOp('register'));
    body.append(f, el('p', 'pmnote', 'accounts keep your cards safe. use a password you do not use anywhere else.'));
    setTimeout(() => { (n.value ? p : n).focus(); }, 0);
  }
  function backBtn(label) { return btn(label || 'back', () => go('home'), 'alt'); }
  function popups(body) { // someone wants to battle or trade
    if (chal && chal.dir === 'in') {
      const p = el('div', 'pmpop'); p.setAttribute('role', 'alert');
      p.append(el('p', null, chal.name + ' wants to battle!' + (chal.stake ? ' stake: ' + chal.stake + ' plinks each.' : '')));
      const r = el('div', 'pmrow'); r.append(btn('accept', () => send({ t: 'pm-challenge-reply', cid: chal.cid, accept: true })), btn('no', () => { send({ t: 'pm-challenge-reply', cid: chal.cid, accept: false }); chal = null; render(); }, 'alt')); p.append(r); body.append(p);
    }
    if (trade && trade.stage === 'invite') {
      const p = el('div', 'pmpop'); p.setAttribute('role', 'alert');
      p.append(el('p', null, trade.name + ' wants to trade cards!'));
      const r = el('div', 'pmrow'); r.append(btn('accept', () => { send({ t: 'pm-trade-reply', tid: trade.tid, accept: true }); }), btn('no', () => { send({ t: 'pm-trade-reply', tid: trade.tid, accept: false }); trade = null; render(); }, 'alt')); p.append(r); body.append(p);
    }
  }

  function home(body) {
    body.classList.add('top');
    body.append(el('p', 'pmbig', 'hello ' + account.name), el('p', null, st.plinks + ' plinks'));
    const free = !st.starter ? 'welcome pack!' : st.freeReady ? 'free pack ready!' : '';
    const list = el('div', 'pmchan');
    const items = [['team', 'your team', st.team.length === 3 ? '' : 'pick 3'], ['packs', 'open packs', free], ['shop', 'vending machine', ''], ['battle', 'battle', ''], ['trade', 'trade', ''], ['book', 'collection', st.cards.length + ' cards']];
    for (const [k, label, tag] of items) { const b = btn(label, () => go(k)); if (tag) b.append(el('small', null, tag)); list.append(b); }
    body.append(list, el('p', 'pmnote', 'plinks today: ' + st.earned + '/' + st.cfg.cap + ' from games. win a game with a friend: ' + st.cfg.win + ', lose: ' + st.cfg.loss + '.'));
    const lo = btn('log out', () => { const t = api.store.get('pm_token', ''); api.store.set('pm_token', ''); api.send({ t: 'acct-logout', token: t }); account = null; st = null; chal = null; trade = null; state = 'out'; view = 'home'; notice = ''; render(); }, 'alt');
    body.append(lo);
  }

  // ----- team -----
  function teamView(body) {
    body.classList.add('top');
    body.append(el('p', 'pmbig', 'your team'), el('p', 'pmnote', 'pick 3 cards for battles'));
    const slots = el('div', 'pmslots');
    for (let i = 0; i < 3; i++) { const id = pick[i], c = id && st.cards.find((x) => x.id === id); slots.append(c ? thumb(c, () => { pick = pick.filter((x) => x !== id); render(); }, 'pick') : el('div', 'pmslot', String(i + 1))); }
    body.append(slots);
    const same = pick.length === st.team.length && pick.every((x, i) => x === st.team[i]);
    const row = el('div', 'pmrow'); row.append(btn(same ? 'saved' : 'save team', () => send({ t: 'pm-team', ids: pick }), '', pick.length !== 3 || same), backBtn()); body.append(row);
    if (!st.cards.length) { body.append(el('p', 'pmnote', 'you have no cards yet. open a pack first!')); return; }
    const grid = el('div', 'pmgrid');
    for (const c of st.cards.slice().sort((a, b) => a.sp - b.sp || b.sh - a.sh || a.id - b.id)) {
      const on = pick.includes(c.id);
      grid.append(thumb(c, () => { if (on) pick = pick.filter((x) => x !== c.id); else if (pick.length < 3) pick = pick.concat(c.id); render(); }, on ? 'on' : ''));
    }
    body.append(grid);
  }

  // ----- packs -----
  function packsView(body) {
    body.append(el('p', 'pmbig', 'open packs'));
    const list = el('div', 'pmchan');
    if (!st.starter) { const b = btn('welcome pack (' + st.cfg.welcomeSize + ' cards)', () => send({ t: 'pm-pack', kind: 'welcome' })); b.prepend(packPic(false)); list.append(b); }
    if (st.freeReady) { const b = btn('daily free pack (' + st.cfg.packSize + ' cards)', () => send({ t: 'pm-pack', kind: 'free' })); b.prepend(packPic(false)); list.append(b); }
    if (!list.children.length) body.append(el('p', null, 'no free packs left today. come back tomorrow!'), el('p', 'pmnote', 'you can buy more at the vending machine.'));
    else body.append(list);
    const row = el('div', 'pmrow'); row.append(btn('vending machine', () => go('shop'), 'alt'), backBtn()); body.append(row);
  }
  let openTimer = 0;
  function startOpening(m) {
    opening = { kind: m.kind, cards: m.cards, i: 0, stage: 'shake' }; view = 'open'; notice = ''; render();
    clearTimeout(openTimer); openTimer = setTimeout(() => { if (!opening) return; opening.stage = 'show'; cardSound(); render(); }, window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 300 : 1100);
  }
  function cardSound() { const c = opening.cards[opening.i]; if (!c || !api.tone) return; const r = G.mon(c.sp).rar; api.tone(c.sh ? [660, 880, 1175, 1568] : r === 'rare' ? [660, 880, 1175] : [523, 659], 'square', 0.09, false); }
  function openView(body) {
    if (!opening) { go('packs'); return; }
    body.classList.add('top');
    if (opening.stage === 'shake') { body.append(el('p', 'pmbig', 'opening...')); const p = packPic(opening.kind === 'hunter'); p.classList.add('shake'); body.append(p); return; }
    const c = opening.cards[opening.i], last = opening.i === opening.cards.length - 1;
    const tags = (c.sh ? 'shiny! ' : '') + (c.isNew ? 'new!' : '');
    body.append(el('p', 'pmnote', 'card ' + (opening.i + 1) + ' of ' + opening.cards.length + (tags ? '  -  ' + tags : '')));
    const cv = G.card(c.sp, c.sh, 2); cv.classList.add('flip'); if (c.sh) cv.classList.add('glow'); body.append(cv);
    const row = el('div', 'pmrow');
    if (!last) row.append(btn('next card', () => { opening.i++; cardSound(); render(); }));
    else row.append(btn('done', () => { const k = opening.kind; opening = null; go(k === 'buy' || k === 'hunter' ? 'shop' : 'packs'); }));
    body.append(row);
  }

  // ----- vending machine -----
  function shopView(body) {
    body.classList.add('top');
    const left = st.cfg.buyMax - st.bought;
    body.append(el('p', 'pmbig', 'vending machine'), el('p', null, st.plinks + ' plinks  -  ' + left + ' of ' + st.cfg.buyMax + ' packs left today'));
    const list = el('div', 'pmchan');
    const a = btn('pack  ' + st.cfg.price + 'p', () => send({ t: 'pm-pack', kind: 'buy' }), '', left < 1 || st.plinks < st.cfg.price); a.prepend(packPic(false)); a.append(el('small', null, st.cfg.packSize + ' cards'));
    const b = btn('shiny hunter pack  ' + st.cfg.hunterPrice + 'p', () => send({ t: 'pm-pack', kind: 'hunter' }), '', left < 1 || st.plinks < st.cfg.hunterPrice); b.prepend(packPic(true)); b.append(el('small', null, '15% shiny per card'));
    list.append(a, b); body.append(list);
    const spares = []; for (const g of groups().values()) if (g.ids.length > 1) spares.push(g);
    body.append(el('p', 'pmbig', 'sell spares'));
    if (!spares.length) body.append(el('p', 'pmnote', 'you have no spare cards. duplicates show up here.'));
    else {
      const grid = el('div', 'pmgrid');
      for (const g of spares) {
        const key = g.sp + (g.sh ? 's' : ''), armed = sellArm === key, p = price(g);
        const b2 = thumb(g, () => {
          if (!armed) { sellArm = key; render(); return; }
          sellArm = ''; const spare = g.ids.filter((id) => !st.team.includes(id)); send({ t: 'pm-sell', card: spare.length ? spare[spare.length - 1] : g.ids[g.ids.length - 1] });
        }, armed ? 'arm' : '');
        b2.append(el('small', null, armed ? 'sure? +' + p + 'p' : 'sell +' + p + 'p  x' + (g.ids.length - 1))); grid.append(b2);
      }
      body.append(grid);
    }
    body.append(backBtn());
  }

  // ----- collection -----
  function bookView(body) {
    body.classList.add('top');
    const gs = groups(), have = new Set(st.cards.map((c) => c.sp));
    body.append(el('p', 'pmbig', 'collection'), el('p', 'pmnote', have.size + ' of 30 found  -  ' + st.cards.length + ' cards'));
    const grid = el('div', 'pmbook');
    for (const m of G.all) {
      const n = (gs.get(String(m.n)) || { ids: [] }).ids.length, ns = (gs.get(m.n + 's') || { ids: [] }).ids.length;
      const b = el('button', 'pmslotbtn' + (n + ns ? '' : ' none')); b.type = 'button';
      const sp = G.sprite(m.n, ns > 0 && n === 0, false, 2); if (!(n + ns)) sp.classList.add('sil'); b.append(sp);
      b.append(el('span', null, n + ns ? m.name : '#' + String(m.n).padStart(2, '0')));
      if (n + ns) b.append(el('small', null, 'x' + (n + ns) + (ns ? ' *' : '')));
      b.setAttribute('aria-label', n + ns ? m.name + ', you have ' + (n + ns) + (ns ? ', including ' + ns + ' shiny' : '') : 'not found yet, number ' + m.n);
      b.disabled = !(n + ns); b.addEventListener('click', () => { bookSel = { sp: m.n, sh: n === 0 && ns > 0 }; view = 'card'; render(); });
      grid.append(b);
    }
    body.append(grid, backBtn());
  }
  function cardView(body) {
    body.classList.add('top');
    if (!bookSel) { go('book'); return; }
    const gs = groups(), n = (gs.get(String(bookSel.sp)) || { ids: [] }).ids.length, ns = (gs.get(bookSel.sp + 's') || { ids: [] }).ids.length;
    body.append(G.card(bookSel.sp, bookSel.sh, 2));
    const row = el('div', 'pmrow');
    if (n && ns) row.append(btn(bookSel.sh ? 'show normal' : 'show shiny', () => { bookSel.sh = !bookSel.sh; render(); }, 'alt'));
    row.append(btn('back', () => { view = 'book'; render(); }, 'alt')); body.append(row);
    body.append(el('p', 'pmnote', 'you have ' + (bookSel.sh ? ns : n) + (bookSel.sh ? ' shiny' : '') + '. sell spares at the vending machine.'));
  }

  // ----- battle lobby (the fight itself is in pmbattle.js) -----
  function playersList(body, label, fn) {
    const others = online.filter((p) => p.name !== account.name);
    if (!others.length) { body.append(el('p', 'pmnote', 'nobody else is on plinkermon right now. ask a friend to log in!')); return; }
    const list = el('div', 'pmplayers');
    for (const p of others) { const r = el('div', 'pmprow'); r.append(el('b', null, p.name + (p.busy ? ' (busy)' : '')), btn(label, () => fn(p), '', p.busy)); list.append(r); }
    body.append(list);
  }
  function battleView(body) {
    body.classList.add('top');
    body.append(el('p', 'pmbig', 'battle'));
    if (lastBattle) { body.append(el('p', 'pmnote', lastBattle)); }
    if (st.team.length !== 3) { body.append(el('p', null, 'pick your team of 3 first.'), btn('your team', () => go('team'))); body.append(backBtn()); return; }
    const t = el('div', 'pmslots'); for (const id of st.team) { const c = st.cards.find((x) => x.id === id); if (c) t.append(thumb(c)); } body.append(t);
    if (chal && chal.dir === 'out') { body.append(el('p', null, 'waiting for ' + chal.name + '...'), btn('cancel', () => { send({ t: 'pm-challenge-cancel' }); chal = null; render(); }, 'alt')); return; }
    const stakeBtn = btn('stake: ' + (STAKES[stakeIdx] ? STAKES[stakeIdx] + ' plinks each' : 'none (just for fun)'), () => { stakeIdx = (stakeIdx + 1) % STAKES.length; render(); }, 'alt');
    body.append(stakeBtn, el('p', 'pmnote', STAKES[stakeIdx] ? 'the winner takes both stakes. no win plinks on top.' : 'winning gives you ' + st.cfg.win + ' plinks, losing ' + st.cfg.loss + '. max 3 paid games per friend a day.'));
    playersList(body, 'challenge', (p) => { notice = ''; send({ t: 'pm-challenge', to: p.id, stake: STAKES[stakeIdx] }); });
    body.append(backBtn());
  }

  // ----- trading -----
  function tradeView(body) {
    body.classList.add('top');
    body.append(el('p', 'pmbig', 'trade'));
    if (trade && trade.stage === 'done') {
      body.append(el('p', null, 'trade done!'));
      body.append(el('p', 'pmnote', 'you got:')); const g1 = el('div', 'pmslots'); for (const c of trade.got) g1.append(thumb(c)); body.append(g1);
      if (trade.gave.length) { body.append(el('p', 'pmnote', 'you gave:')); const g2 = el('div', 'pmslots'); for (const c of trade.gave) g2.append(thumb(c)); body.append(g2); }
      body.append(btn('ok', () => { trade = null; render(); })); return;
    }
    if (trade && trade.stage === 'wait') { body.append(el('p', null, 'waiting for ' + trade.name + '...'), btn('cancel', () => { send({ t: 'pm-trade-cancel' }); trade = null; render(); }, 'alt')); return; }
    if (trade && trade.stage === 'open') { tradeOpen(body); return; }
    if (trade && trade.stage === 'invite') { body.append(el('p', 'pmnote', 'answer the request above.')); return; }
    body.append(el('p', 'pmnote', 'swap cards with a friend. you both pick up to 3 cards and both must lock in.'));
    playersList(body, 'trade', (p) => { notice = ''; send({ t: 'pm-trade-offer', to: p.id }); });
    body.append(backBtn());
  }
  function tradeOpen(body) {
    body.append(el('p', null, 'trading with ' + trade.peer));
    const cols = el('div', 'pmtcols');
    const side = (title, cards, ok) => { const c = el('div', 'pmtcol'); c.append(el('p', 'pmnote', title + (ok ? '  (locked in)' : ''))); const g = el('div', 'pmslots'); if (!cards.length) g.append(el('div', 'pmslot', '-')); for (const x of cards) g.append(thumb(x)); c.append(g); return c; };
    cols.append(side('you offer', trade.mine, trade.okMine), side(trade.peer + ' offers', trade.theirs, trade.okTheirs)); body.append(cols);
    const row = el('div', 'pmrow'), empty = !trade.mine.length && !trade.theirs.length;
    row.append(btn(trade.okMine ? 'unlock' : 'lock in', () => send({ t: 'pm-trade-ok', tid: trade.tid, on: !trade.okMine }), '', empty), btn('cancel trade', () => { send({ t: 'pm-trade-cancel' }); trade = null; render(); }, 'alt')); body.append(row);
    body.append(el('p', 'pmnote', 'tap your cards to offer them (max 3). changing anything unlocks both sides.'));
    const grid = el('div', 'pmgrid');
    for (const c of st.cards.slice().sort((a, b) => a.sp - b.sp || b.sh - a.sh || a.id - b.id)) {
      const on = tradePick.includes(c.id);
      grid.append(thumb(c, () => { const ids = on ? tradePick.filter((x) => x !== c.id) : tradePick.length < 3 ? tradePick.concat(c.id) : tradePick; if (ids === tradePick) return; tradePick = ids; send({ t: 'pm-trade-set', tid: trade.tid, ids }); render(); }, on ? 'on' : ''));
    }
    body.append(grid);
  }

  // ---------- messages ----------
  function onMsg(m) {
    if (m.t === 'pm-state') { st = m; if (account) account.plinks = m.plinks; if (view === 'team' && pick.length === 0) pick = m.team.slice(); }
    else if (m.t === 'pm-online') online = m.list;
    else if (m.t === 'pm-result') {
      if (!m.ok) notice = REASONS[m.reason] || 'that did not work';
      else if (m.op === 'sell') say('sold! +' + m.price + ' plinks');
      else if (m.op === 'team') say('team saved!');
    }
    else if (m.t === 'pm-pack-result') { startOpening(m); return; }
    else if (m.t === 'pm-plinks') { const sign = m.delta > 0 ? '+' : ''; say(m.why === 'limit-pair' ? 'no plinks: already played them 3 times today' : m.why === 'limit-day' && !m.delta ? 'daily plink limit reached' : sign + m.delta + ' plinks'); if (st) st.plinks = m.plinks; }
    else if (m.t === 'pm-challenge') { chal = { dir: 'in', cid: m.cid, name: m.name, stake: m.stake }; api.notify(m.name + ' wants to battle on Plinkermon!'); }
    else if (m.t === 'pm-challenge-sent') chal = { dir: 'out', cid: m.cid, name: m.name, stake: m.stake };
    else if (m.t === 'pm-challenge-end') { if (chal || m.cid === 0) notice = (m.who ? m.who + ': ' : '') + (REASONS[m.reason] || 'challenge over'); chal = null; }
    else if (m.t === 'pm-battle-start') { chal = null; view = 'battle'; lastBattle = ''; startBattle(m); api.notify('Plinkermon battle started!'); return; }
    else if (m.t.startsWith('pm-battle-')) { window.PMBattle.onMsg(m); return; }
    else if (m.t === 'pm-trade-invite') { trade = { stage: 'invite', tid: m.tid, name: m.name }; view = view === 'battle' && window.PMBattle.active ? view : view; api.notify(m.name + ' wants to trade Plinkermon cards!'); }
    else if (m.t === 'pm-trade-sent') trade = { stage: 'wait', tid: m.tid, name: m.name };
    else if (m.t === 'pm-trade-open') { tradePick = []; trade = { stage: 'open', tid: m.tid, peer: m.peer, mine: [], theirs: [], okMine: false, okTheirs: false }; view = 'trade'; }
    else if (m.t === 'pm-trade-update' && trade && trade.tid === m.tid) { trade.mine = m.mine; trade.theirs = m.theirs; trade.okMine = m.okMine; trade.okTheirs = m.okTheirs; tradePick = m.mine.map((c) => c.id); }
    else if (m.t === 'pm-trade-bad') notice = 'the cards changed, so the trade was reset';
    else if (m.t === 'pm-trade-done') { trade = { stage: 'done', gave: m.gave, got: m.got }; view = 'trade'; if (api.tone) api.tone([660, 880], 'square', 0.1, false); }
    else if (m.t === 'pm-trade-end') { if (!(trade && trade.stage === 'done')) { if (m.reason !== 'done') notice = (m.who ? m.who + ': ' : '') + (REASONS[m.reason] || 'trade over'); trade = null; } }
    render();
  }
  function startBattle(m) {
    const scr = $('#pmscr'); scr.textContent = '';
    const head = el('div', 'pmhead'); head.append(el('span', null, 'battle'), el('span', null, m.names[0] + ' vs ' + m.names[1])); scr.append(head);
    const body = el('div', 'pmbody battle'); scr.append(body);
    window.PMBattle.start(body, m, { send, tone: api.tone }, (end) => {
      view = 'battle'; if (end) lastBattle = end.winner === null ? 'last battle: a draw' : 'last battle: you ' + (end.winner === m.you ? 'won' : 'lost'); send({ t: 'pm-state' }); render();
    });
  }

  window.PlinkMon = {
    init(a) { api = a; G.ready().then(() => render()); render(); },
    // the app signed in to the chat server: try the remembered login
    onJoined() {
      const t = api.store.get('pm_token', '');
      if (t) { state = 'checking'; api.send({ t: 'acct-resume', token: t }); } else state = 'out';
      render();
    },
    onLeft() { window.PMBattle.stop(); account = null; st = null; chal = null; trade = null; opening = null; state = 'idle'; view = 'home'; render(); },
    onResult(m) {
      if (m.op === 'logout') return;
      if (m.ok) {
        typedName = ''; account = m.account; if (m.token) api.store.set('pm_token', m.token); state = 'in'; notice = ''; view = 'home';
        api.send({ t: 'pm-state' }); api.send({ t: 'pm-online' });
      }
      else if (m.op === 'resume') { api.store.set('pm_token', ''); state = m.reason === 'unavailable' ? 'off' : 'out'; notice = ''; }
      else if (m.reason === 'unavailable') { state = 'off'; }
      else { state = 'out'; notice = MSG[m.reason] || 'something went wrong'; }
      render();
    },
    onMsg,
    isLoggedIn: () => state === 'in',
  };
})();
