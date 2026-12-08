// Plinkermon tab: a TV. For now it only has the log in / make account screen and a home screen with
// the channels that are coming. All the real work (accounts, passwords) happens on the server.
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  let api = null, state = 'idle', account = null, notice = '', busyOp = '', typedName = '';
  const MSG = {
    badname: 'name needs 3 to 16 letters, numbers, _ or -',
    badpass: 'password needs 6 to 72 characters',
    taken: 'that name is already taken',
    wrong: 'wrong name or password',
    busy: 'too many tries. wait a few minutes',
    unavailable: 'plinkermon is asleep right now. try again soon',
  };
  const CHANNELS = [['team', 'your team'], ['packs', 'open packs'], ['shop', 'vending machine'], ['battle', 'battle'], ['book', 'collection']];

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function render() {
    const scr = $('#pmscr'); if (!scr) return;
    scr.textContent = '';
    const head = el('div', 'pmhead'); head.append(el('span', null, 'plinkermon'), el('span', null, account ? account.name : 'ch 03'));
    scr.append(head);
    const body = el('div', 'pmbody'); scr.append(body);
    if (state === 'idle' || state === 'checking') { body.append(el('p', 'pmbig', 'tuning in...')); }
    else if (state === 'off') { body.append(el('p', 'pmbig', 'no signal'), el('p', null, MSG.unavailable)); }
    else if (state === 'out') {
      body.append(el('p', 'pmbig', 'log in'));
      const f = el('form', 'pmform'); f.autocomplete = 'on';
      const n = el('input'); n.id = 'pmname'; n.type = 'text'; n.maxLength = 16; n.placeholder = 'name'; n.autocomplete = 'username'; n.setAttribute('aria-label', 'Plinkermon account name'); n.spellcheck = false; n.value = typedName; n.addEventListener('input', () => { typedName = n.value; });
      const p = el('input'); p.id = 'pmpass'; p.type = 'password'; p.maxLength = 72; p.placeholder = 'password'; p.autocomplete = 'current-password'; p.setAttribute('aria-label', 'Plinkermon password');
      const row = el('div', 'pmrow');
      const li = el('button', 'pmbtn', 'log in'); li.type = 'submit';
      const mk = el('button', 'pmbtn alt', 'make account'); mk.type = 'button';
      row.append(li, mk); f.append(n, p, row);
      const go = (op) => {
        const name = n.value.trim(), pass = p.value;
        if (!name || !pass) { notice = 'type a name and a password'; render(); return; }
        notice = ''; state = 'busy'; busyOp = op; render();
        api.send({ t: 'acct-' + op, name, pass });
      };
      f.addEventListener('submit', (e) => { e.preventDefault(); go('login'); });
      mk.addEventListener('click', () => go('register'));
      body.append(f, el('p', 'pmnote', 'accounts keep your cards safe. use a password you do not use anywhere else.'));
      setTimeout(() => { (n.value ? p : n).focus(); }, 0);
    }
    else if (state === 'busy') { body.append(el('p', 'pmbig', busyOp === 'register' ? 'making account...' : 'logging in...')); }
    else if (state === 'in') {
      body.append(el('p', 'pmbig', 'hello ' + account.name), el('p', null, account.plinks + ' plinks'));
      const list = el('div', 'pmchan');
      for (const [k, label] of CHANNELS) { const b = el('button', 'pmbtn off', label); b.type = 'button'; b.disabled = true; b.title = 'coming soon'; list.append(b); }
      body.append(list, el('p', 'pmnote', 'more channels are coming soon'));
      const lo = el('button', 'pmbtn alt', 'log out'); lo.type = 'button';
      lo.addEventListener('click', () => { const t = api.store.get('pm_token', ''); api.store.set('pm_token', ''); api.send({ t: 'acct-logout', token: t }); account = null; state = 'out'; notice = ''; render(); });
      body.append(lo);
    }
    if (notice) { const m = el('p', 'pmerr', notice); m.setAttribute('role', 'alert'); body.append(m); }
  }

  window.PlinkMon = {
    init(a) { api = a; render(); },
    // the app signed in to the chat server: try the remembered login
    onJoined() {
      const t = api.store.get('pm_token', '');
      if (t) { state = 'checking'; api.send({ t: 'acct-resume', token: t }); } else state = 'out';
      render();
    },
    onLeft() { account = null; state = 'idle'; render(); },
    onResult(m) {
      if (m.op === 'logout') return;
      if (m.ok) { typedName = ''; account = m.account; if (m.token) api.store.set('pm_token', m.token); state = 'in'; notice = ''; }
      else if (m.op === 'resume') { api.store.set('pm_token', ''); state = m.reason === 'unavailable' ? 'off' : 'out'; notice = ''; }
      else if (m.reason === 'unavailable') { state = 'off'; }
      else { state = 'out'; notice = MSG[m.reason] || 'something went wrong'; }
      render();
    },
  };
})();
