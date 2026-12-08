(function () {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const store = { get(k, d) { try { return localStorage.getItem(k) || d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

  // ---- saved settings ----
  const DEF = { micVol: 100, theirVol: 100, shake: true, nudgeSound: true };
  const settings = { ...DEF };
  try {
    const sv = JSON.parse(store.get('plinkroom-settings', '{}'));
    ['micVol', 'theirVol'].forEach((k) => { if (typeof sv[k] === 'number') settings[k] = Math.max(0, Math.min(200, sv[k])); });
    ['shake', 'nudgeSound'].forEach((k) => { if (typeof sv[k] === 'boolean') settings[k] = sv[k]; });
  } catch {}
  const saveSettings = () => store.set('plinkroom-settings', JSON.stringify(settings));
  let serverUrl = 'ws://localhost:8080';
  let appVersion = 'dev';

  // ---- profile pictures: 32 x 32 pixels (older 10 x 10 pictures still show), one colour code (0-f) per pixel, "." = empty ----
  const PAL = ['#000000', '#ffffff', '#9aa3ad', '#e23a22', '#ff9a1f', '#f5d000', '#22b45a', '#1a8fe0', '#7a3fd0', '#ff6fb0', '#8a5a2b', '#ffd9b0', '#14a7a0', '#a8e063', '#6b1f2a', '#2b3a8c'];
  const PIC_N = 32;
  const PIC_RE = /^(?:[0-9a-f.]{1024}|[0-9a-f.]{100})$/;
  const hasPic = (p) => typeof p === 'string' && PIC_RE.test(p) && /[^.]/.test(p);
  const myProfile = { pic: '', bio: '' };
  try {
    const sp = JSON.parse(store.get('plinkroom-profile', '{}'));
    if (typeof sp.pic === 'string' && (sp.pic === '' || PIC_RE.test(sp.pic))) myProfile.pic = sp.pic;
    if (typeof sp.bio === 'string') myProfile.bio = sp.bio.slice(0, 200);
  } catch {}
  function paintPic(cv, pic) {
    const n = pic.length === 100 ? 10 : PIC_N, g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < n * n; i++) { const ch = pic[i]; if (ch !== '.') { g.fillStyle = PAL[parseInt(ch, 16)]; g.fillRect(i % n, Math.floor(i / n), 1, 1); } }
  }
  function avatar(pic, px) {
    if (hasPic(pic)) { const cv = el('canvas', px >= 32 ? 'av crisp' : 'av'); cv.width = cv.height = pic.length === 100 ? 10 : PIC_N; cv.style.width = cv.style.height = px + 'px'; cv.setAttribute('aria-hidden', 'true'); paintPic(cv, pic); return cv; }
    const o = el('div', 'orb'); o.style.width = o.style.height = px + 'px'; o.setAttribute('aria-hidden', 'true'); return o;
  }

  let me = null, ws = null, users = [], typers = {}, soundOn = true, ac = null, retry = 0, retryTimer = null, joined = false, loginInfo = null, closing = false;

  // ---- sounds (generated, no files) ----
  function tone(notes, type, gain, force) {
    if (!soundOn && !force) return;
    try {
      ac = ac || new AudioContext();
      const t = ac.currentTime;
      notes.forEach((n, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type || 'sine'; o.frequency.value = n;
        g.gain.setValueAtTime(0, t + i * 0.09); g.gain.linearRampToValueAtTime(gain || 0.12, t + i * 0.09 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.22);
        o.connect(g); g.connect(ac.destination); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.25);
      });
    } catch {}
  }
  const sfx = { send: () => tone([880, 1320]), recv: () => tone([660, 990]), nudge: () => { if (settings.nudgeSound) tone([300, 200, 300, 200, 300], 'square', 0.08); }, hi: () => tone([523, 659, 784, 1047]), bye: () => tone([784, 523]) };

  // ---- theme ----
  function setTheme(t) {
    if (!window.PlinkThemes.includes(t)) t = 'aqua';
    document.documentElement.setAttribute('data-theme', t);
    $('#art').innerHTML = window.PlinkArt[t]();
    $('#theme').value = t; store.set('plinkroom-theme', t);
    try { window.plink.setNativeTheme(t === 'obsidian' || t === 'deepsea' ? 'dark' : 'light'); } catch {}
  }

  // ---- ui ----

/* ---- rich messages: links become clickable, image/gif/video links embed ---- */
function embedFor(u){
  var url;try{url=new URL(u)}catch(e){return null}
  if(!/^https?:$/.test(url.protocol))return null;
  var h=url.hostname.replace(/^www\./,''),p=url.pathname,m;
  if(/\.(gif|png|jpe?g|webp)$/i.test(p))return{kind:'image',src:u};
  if(/\.(mp4|webm)$/i.test(p))return{kind:'video',src:u};
  if(/(^|\.)giphy\.com$/.test(h)){m=p.match(/^\/(?:gifs|embed|stickers)\/(?:.*-)?([A-Za-z0-9]+)\/?$/);if(m)return{kind:'image',src:'https://media.giphy.com/media/'+m[1]+'/giphy.gif'}}
  if(h==='youtube.com'||h==='m.youtube.com'){m=(url.searchParams.get('v')||'').match(/^[\w-]{11}$/);if(m)return{kind:'yt',src:'https://img.youtube.com/vi/'+m[0]+'/mqdefault.jpg'}}
  if(h==='youtu.be'){m=p.slice(1).match(/^[\w-]{11}$/);if(m)return{kind:'yt',src:'https://img.youtube.com/vi/'+m[0]+'/mqdefault.jpg'}}
  return null;
}
function embedFail(node,u){var s=document.createElement('span');s.className='embfail';s.textContent='(preview unavailable)';node.replaceWith(s)}
function embedNode(e,u){
  var n;
  if(e.kind==='video'){n=document.createElement('video');n.controls=true;n.preload='metadata';n.setAttribute('playsinline','');n.src=e.src;n.className='emb';n.onerror=function(){embedFail(n,u)};return n}
  n=document.createElement('img');n.className='emb';n.loading='lazy';n.referrerPolicy='no-referrer';n.alt='';n.src=e.src;n.onerror=function(){embedFail(n,u)};
  if(e.kind==='yt'){var w=document.createElement('a');w.href=u;w.target='_blank';w.rel='noopener noreferrer';w.className='yt';w.appendChild(n);var l=document.createElement('span');l.className='ytl';l.textContent='▶ YouTube';w.appendChild(l);return w}
  var a=document.createElement('a');a.href=u;a.target='_blank';a.rel='noopener noreferrer';a.appendChild(n);return a;
}
function rich(box,text){
  var re=/https?:\/\/[^\s<>"']+/g,last=0,m,embeds=[];
  while((m=re.exec(text))){
    var u=m[0].replace(/[.,!?;:)\]]+$/,''),end=m.index+u.length;
    if(m.index>last)box.appendChild(document.createTextNode(text.slice(last,m.index)));
    var a=document.createElement('a');a.href=u;a.target='_blank';a.rel='noopener noreferrer';a.textContent=u;box.appendChild(a);
    var e=embedFor(u);if(e)embeds.push(embedNode(e,u));
    last=end;re.lastIndex=end;
  }
  if(last<text.length)box.appendChild(document.createTextNode(text.slice(last)));
  embeds.slice(0,2).forEach(function(n){box.appendChild(n)});
}
function mediaEl(md){
  if(!md||typeof md.src!=='string')return null;
  if(!/^(data:(image\/(png|jpeg|gif|webp)|video\/(mp4|webm));base64,|blob:)/.test(md.src))return null;
  var e=document.createElement(md.kind==='video'?'video':'img');e.className='emb';e.src=md.src;
  if(md.kind==='video'){e.controls=true;e.preload='metadata';e.setAttribute('playsinline','')}else e.alt='';
  return e;
}

  function scrollDown() { const m = $('#msgs'); m.scrollTop = m.scrollHeight; }
  // ---- messages: reply, edit (4 minutes), delete ----
  const EDIT_MS = 4 * 60 * 1000;
  let tmpSeq = 0, replyTo = null;
  const pendingMsgs = {};
  const snippetOf = (text, kind) => (kind === 'video' ? 'Video' : kind === 'image' ? 'Picture' : text.slice(0, 80));
  const msgEl = (mid) => document.querySelector('#msgs .msg[data-mid="' + mid + '"]');

  function quoteEl(r) {
    const q = el('div', 'q'); q.dataset.mid = r.mid; q.tabIndex = 0; q.setAttribute('role', 'button'); q.setAttribute('aria-label', 'Go to the message from ' + r.name);
    q.appendChild(el('span', 'qn', r.name)); q.appendChild(el('span', 'qt', r.snippet));
    const go = () => { const t = msgEl(r.mid); if (!t) return; t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1400); };
    q.addEventListener('click', go);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    return q;
  }
  function fillBody(m, text, media) {
    const b = m.querySelector('.mb'); b.textContent = '';
    rich(b, text);
    const mm = mediaEl(media); if (mm) { mm.addEventListener('load', scrollDown); mm.addEventListener('loadedmetadata', scrollDown); b.appendChild(mm); }
    if (m.dataset.edited === '1') b.appendChild(el('span', 'ed', ' (edited)'));
  }
  function refreshTools(m) {
    const ed = m.querySelector('.mt-edit'); if (!ed) return;
    const born = +m.dataset.born || 0;
    ed.hidden = !(m.dataset.kind === 'text' && !m.classList.contains('gone') && born && Date.now() - born < EDIT_MS);
  }
  function attachTools(m, own) {
    if (m.querySelector('.mtools')) return;
    const t = el('div', 'mtools'); t.setAttribute('role', 'toolbar'); t.setAttribute('aria-label', 'Message actions');
    const mk = (label, cls, fn) => { const b = el('button', 'mt ' + cls, label); b.type = 'button'; b.addEventListener('click', fn); t.appendChild(b); return b; };
    mk('Reply', '', () => startReply(m));
    if (own) { mk('Edit', 'mt-edit', () => startEdit(m)); mk('Delete', '', () => askDelete(m, t)); }
    m.appendChild(t); refreshTools(m);
  }
  function addMsg(own, name, text, media, meta) {
    meta = meta || {};
    const m = el('div', 'msg' + (own ? ' me' : ''));
    m.dataset.name = name; m.dataset.text = text || ''; m.dataset.kind = media ? media.kind : 'text';
    if (meta.mid != null) m.dataset.mid = meta.mid;
    if (meta.edited) m.dataset.edited = '1';
    if (meta.reply) m.appendChild(quoteEl(meta.reply));
    if (!own) {
      const n = el('div', 'n'); const u = meta.uid != null ? users.find((x) => x.id === meta.uid) : null;
      if (u && hasPic(u.pic)) n.appendChild(avatar(u.pic, 16));
      n.appendChild(document.createTextNode(name)); m.appendChild(n);
    }
    m.appendChild(el('div', 'mb'));
    fillBody(m, text, media);
    $('#msgs').appendChild(m);
    if (meta.mid != null) attachTools(m, own);
    ['mouseenter', 'mousemove', 'focusin'].forEach((ev) => m.addEventListener(ev, () => refreshTools(m)));
    scrollDown(); return m;
  }
  function startReply(m) {
    replyTo = { mid: +m.dataset.mid, name: m.dataset.name, snippet: snippetOf(m.dataset.text, m.dataset.kind) };
    $('#replyname').textContent = replyTo.name; $('#replytxt').textContent = replyTo.snippet || '';
    $('#replybar').hidden = false; $('#text').focus();
  }
  function clearReply() { replyTo = null; $('#replybar').hidden = true; }
  function startEdit(m) {
    if (m.querySelector('.edit')) return;
    const b = m.querySelector('.mb'); b.hidden = true;
    const f = el('div', 'edit'), ta = el('textarea'), row = el('div', 'row'), ok = el('button', 'go', 'Save'), no = el('button', '', 'Cancel');
    ta.maxLength = 500; ta.value = m.dataset.text || ''; ta.setAttribute('aria-label', 'Edit message'); ok.type = 'button'; no.type = 'button';
    row.append(ok, no); f.append(ta, row); m.insertBefore(f, m.querySelector('.mtools'));
    const close = () => { clearTimeout(m.__editTimer); f.remove(); b.hidden = false; m.__closeEdit = null; };
    m.__closeEdit = close;
    const save = () => {
      const t = ta.value.trim();
      if (!t || t === m.dataset.text) { close(); return; }
      ok.disabled = true; sendJ({ t: 'edit', mid: +m.dataset.mid, text: t });
      m.__editTimer = setTimeout(() => { close(); addSys('The server did not answer the edit. It may need updating.'); }, 4000);
    };
    ok.addEventListener('click', save); no.addEventListener('click', close);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  function askDelete(m, t) {
    t.textContent = ''; t.appendChild(el('span', 'dq', 'Delete?'));
    const y = el('button', 'mt danger', 'Yes'), n = el('button', 'mt', 'No'); y.type = 'button'; n.type = 'button';
    y.addEventListener('click', () => { y.disabled = true; sendJ({ t: 'delete', mid: +m.dataset.mid }); });
    n.addEventListener('click', () => { t.remove(); attachTools(m, true); });
    t.append(y, n); n.focus();
  }
  function onSent(m) {
    const e = pendingMsgs[m.tmp]; if (!e) return;
    delete pendingMsgs[m.tmp];
    e.dataset.mid = m.mid; e.dataset.born = Date.now(); attachTools(e, true);
  }
  function onEdited(m) {
    const e = msgEl(m.mid); if (!e) return;
    if (e.__closeEdit) e.__closeEdit();
    e.dataset.text = m.text; e.dataset.edited = '1'; fillBody(e, m.text);
  }
  function onEditFail(m) {
    const e = msgEl(m.mid); if (e && e.__closeEdit) e.__closeEdit();
    addSys(m.reason === 'late' ? 'You can only edit a message for 4 minutes after sending it.' : 'That message cannot be edited.');
  }
  function onDeleted(mid) {
    const e = msgEl(mid);
    if (e) {
      if (e.__closeEdit) e.__closeEdit();
      e.classList.add('gone'); e.dataset.text = '';
      const t = e.querySelector('.mtools'); if (t) t.remove();
      const b = e.querySelector('.mb'); b.hidden = false; b.textContent = ''; b.appendChild(el('i', '', 'message deleted'));
    }
    document.querySelectorAll('#msgs .q[data-mid="' + mid + '"] .qt').forEach((x) => { x.textContent = 'message deleted'; });
    if (replyTo && replyTo.mid === mid) clearReply();
  }
  function sendMsg(text, media) {
    const tmp = 'm' + (++tmpSeq), rp = replyTo; clearReply();
    pendingMsgs[tmp] = addMsg(true, me.name, text, media, { reply: rp });
    const out = { t: 'chat', text, tmp }; if (media) out.media = media; if (rp) out.replyTo = rp.mid;
    sendJ(out);
  }
  function addSys(text) { $('#msgs').appendChild(el('div', 'sys', text)); scrollDown(); }
  const statusLabel = (st) => ({ online: 'Online', away: 'Away', busy: 'Busy' }[st] || 'Online');
  const statusClass = (st) => (['online', 'away', 'busy'].includes(st) ? st : 'online');
  function renderMe() {
    if (!me) return;
    const slot = $('#meav'); slot.textContent = ''; slot.appendChild(avatar(me.pic, 34));
  }
  function renderBuddies() {
    const box = $('#buddies'); box.textContent = '';
    box.appendChild(el('h3', '', 'Online (' + users.length + ')'));
    users.forEach((u) => {
      const c = el('div', 'chip'); c.tabIndex = 0; c.setAttribute('role', 'button'); c.setAttribute('aria-label', 'Open the profile of ' + u.name);
      const w = el('span', 'avw'); w.appendChild(avatar(u.pic, 28)); w.appendChild(el('span', 'dot ' + statusClass(u.status))); c.appendChild(w);
      const t = el('div', 'ct'); t.appendChild(el('b', '', u.name + (me && u.id === me.id ? ' (you)' : '')));
      t.appendChild(el('span', 'm', u.mood || ''));
      if (u.np) t.appendChild(el('span', 'm np', '\u266A ' + u.np));
      c.appendChild(t);
      if (me && u.id !== me.id) {
        const b = el('button', 'callbtn', 'Call'); b.type = 'button'; b.disabled = !!call; b.setAttribute('aria-label', 'Call ' + u.name);
        b.addEventListener('click', (e) => { e.stopPropagation(); startCall(u); }); c.appendChild(b);
      }
      const open = () => openCard(u.id);
      c.addEventListener('click', open);
      c.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === c) { e.preventDefault(); open(); } });
      box.appendChild(c);
    });
    renderMe(); renderLobby();
    if (!$('#pcard').hidden) renderCard();
  }

  // ---- profile card ----
  let cardId = null, cardFocus = null;
  function renderCard() {
    const u = users.find((x) => x.id === cardId), self = !!(me && cardId === me.id);
    const av = $('#cardav'), btns = $('#cardbtns'); av.textContent = ''; btns.textContent = '';
    const closeBtn = el('button', '', 'Close'); closeBtn.type = 'button'; closeBtn.addEventListener('click', closeCard);
    if (!u) {
      $('#cardname').textContent = 'Signed out'; $('#cardstatus').textContent = ''; const bio = $('#cardbio'); bio.textContent = 'This person has left.'; bio.className = 'empty';
      av.appendChild(avatar('', 112)); btns.appendChild(closeBtn); return;
    }
    av.appendChild(avatar(u.pic, 112));
    $('#cardname').textContent = u.name + (self ? ' (you)' : '');
    const st = $('#cardstatus'); st.textContent = ''; st.appendChild(el('span', 'dot ' + statusClass(u.status))); st.appendChild(document.createTextNode(statusLabel(u.status) + (u.mood ? ' - ' + u.mood : '')));
    const bio = $('#cardbio'); bio.textContent = u.bio || (self ? 'You have not written a bio yet.' : 'No bio yet.'); bio.className = u.bio ? '' : 'empty';
    if (self) {
      const e = el('button', 'go', 'Edit profile'); e.type = 'button'; e.addEventListener('click', () => { closeCard(); openSettings(); }); btns.appendChild(e);
    } else {
      const c = el('button', '', 'Call'); c.type = 'button'; c.disabled = !!call; c.addEventListener('click', () => { closeCard(); startCall(u); }); btns.appendChild(c);
      Object.keys(GAMES).forEach((key) => {
        const p = el('button', 'go', 'Play ' + GAMES[key].name); p.type = 'button'; p.disabled = gameBusy();
        p.addEventListener('click', () => { closeCard(); sendInvite(u, key); }); btns.appendChild(p);
      });
    }
    btns.appendChild(closeBtn);
  }
  function openCard(id) {
    cardId = id; cardFocus = document.activeElement; renderCard();
    $('#pcard').hidden = false; $('#app').inert = true;
    const first = $('#cardbtns button:not(:disabled)'); if (first) first.focus();
  }
  function closeCard() {
    $('#pcard').hidden = true; $('#app').inert = false;
    if (cardFocus && cardFocus.focus && document.contains(cardFocus)) cardFocus.focus();
  }

  function renderTyping() {
    const n = Object.values(typers);
    $('#typing').textContent = n.length ? n.slice(0, 3).join(', ') + (n.length > 1 ? ' are typing...' : ' is typing...') : '';
  }
  function shake() {
    window.plink.win('flash');
    if (!settings.shake) return;
    const a = $('#app'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake');
    window.plink.shake();
    setTimeout(() => a.classList.remove('shake'), 650);
  }
  const setConn = (t) => { $('#conn').textContent = t; };

  // ---- network ----
  const sendJ = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };

  function connect(url) {
    clearTimeout(retryTimer);
    setConn(joined ? 'Reconnecting...' : '');
    try { ws = new WebSocket(url); } catch { $('#signerr').textContent = 'That server address does not look right.'; return; }
    let opened = false;
    ws.onopen = () => { opened = true; retry = 0; sendJ({ t: 'join', ...loginInfo }); };
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } handle(m); };
    ws.onclose = () => {
      if (closing) return;
      if (!joined) {
        $('#signerr').textContent = opened ? 'Could not sign in.' : 'Could not reach the server. If it was asleep, wait a minute and try again. Otherwise check the server address in Settings.';
        $('#signin button.go').disabled = false; return;
      }
      if (call) endCall('Call ended: you lost connection to the server.', false);
      gameConnectionLost(); window.PlinkMon.onLeft();
      setConn('Disconnected. Reconnecting...');
      users = []; renderBuddies();
      retryTimer = setTimeout(() => connect(serverUrl), Math.min(15000, 1000 * 2 ** retry++));
    };
    ws.onerror = () => {};
  }


  // ---- music player (plays the files in the app's music folder, each person on their own) ----
  const player = { tracks: [], i: -1, shuffle: false, repeat: 'off', ready: false };
  const IC = {
    play: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 4.5h4v15H6zM14 4.5h4v15h-4z" fill="currentColor"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 5h2.5v14H6zM20 5v14L9.5 12z" fill="currentColor"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M15.5 5H18v14h-2.5zM4 5l10.5 7L4 19z" fill="currentColor"/></svg>',
    shuf: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    rep: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    rep1: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><text x="12" y="15" font-size="8" font-weight="700" text-anchor="middle" fill="currentColor">1</text></svg>'
  };
  const trackTitle = (f) => f.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim() || f;
  const fmtT = (s) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function labelHue(name) { let h = 0; for (let k = 0; k < name.length; k++) h = (h * 31 + name.charCodeAt(k)) % 360; return h; }
  function sendNp() {
    const a = $('#pa'), t = player.tracks[player.i];
    sendJ({ t: 'np', track: t && !a.paused ? trackTitle(t) : '' });
  }
  function renderPlayer() {
    const a = $('#pa'), t = player.tracks[player.i], playing = !!t && !a.paused;
    $('#ptitle').textContent = t ? trackTitle(t) : (player.tracks.length ? 'Pick a track' : 'No music yet');
    $('#ptitle').title = $('#ptitle').textContent;
    const pp = $('#pplay'); pp.innerHTML = playing ? IC.pause : IC.play; pp.setAttribute('aria-label', playing ? 'Pause' : 'Play'); pp.title = playing ? 'Pause' : 'Play';
    $('#rec').classList.toggle('spin', playing);
    $('#rec').style.setProperty('--lab', t ? labelHue(t) : 30);
    $('#pshuf').setAttribute('aria-pressed', String(player.shuffle)); $('#pshuf').classList.toggle('on', player.shuffle);
    const rp = $('#prep'); rp.innerHTML = player.repeat === 'one' ? IC.rep1 : IC.rep; rp.classList.toggle('on', player.repeat !== 'off');
    const rl = 'Repeat: ' + player.repeat; rp.setAttribute('aria-label', rl); rp.title = rl;
    $('#plist').value = player.i >= 0 ? String(player.i) : '';
  }
  function loadTrack(i, autoplay) {
    const a = $('#pa'); if (!player.tracks.length) return;
    player.i = (i + player.tracks.length) % player.tracks.length;
    a.src = 'music/' + encodeURIComponent(player.tracks[player.i]);
    $('#pseek').disabled = false; $('#pseek').value = 0; $('#ptime').textContent = '0:00';
    if (autoplay) a.play().catch(() => { renderPlayer(); });
    renderPlayer(); sendNp();
  }
  function pickNext(dir) {
    const n = player.tracks.length; if (!n) return -1;
    if (player.shuffle && n > 1) { let k; do { k = Math.floor(Math.random() * n); } while (k === player.i); return k; }
    return player.i + dir;
  }
  function togglePlay() {
    const a = $('#pa'); if (!player.tracks.length) return;
    if (player.i < 0) { loadTrack(player.shuffle ? Math.floor(Math.random() * player.tracks.length) : 0, true); return; }
    if (a.paused) a.play().catch(() => {}); else a.pause();
  }
  function initPlayer() {
    const a = $('#pa');
    const store2 = (() => { try { return JSON.parse(store.get('plinkroom-music', '{}')); } catch { return {}; } })();
    const vol = typeof store2.vol === 'number' ? Math.max(0, Math.min(100, store2.vol)) : 70;
    player.shuffle = !!store2.shuffle; player.repeat = ['off', 'all', 'one'].includes(store2.repeat) ? store2.repeat : 'off';
    const save = () => store.set('plinkroom-music', JSON.stringify({ vol: Number($('#pvol').value), shuffle: player.shuffle, repeat: player.repeat }));
    $('#pvol').value = vol; a.volume = vol / 100;
    $('#pprev').innerHTML = IC.prev; $('#pnext').innerHTML = IC.next;
    $('#pshuf').innerHTML = IC.shuf; $('#pplay').innerHTML = IC.play; $('#prep').innerHTML = IC.rep;
    $('#pplay').addEventListener('click', togglePlay);
    $('#pnext').addEventListener('click', () => { if (player.tracks.length) loadTrack(pickNext(1), !a.paused || player.i < 0 ? true : false); });
    $('#pprev').addEventListener('click', () => {
      if (!player.tracks.length) return;
      if (a.currentTime > 3) { a.currentTime = 0; return; }
      loadTrack(player.shuffle ? pickNext(-1) : player.i - 1, !a.paused);
    });
    $('#pshuf').addEventListener('click', () => { player.shuffle = !player.shuffle; save(); renderPlayer(); });
    $('#prep').addEventListener('click', () => { player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off'; save(); renderPlayer(); });
    $('#pvol').addEventListener('input', () => { a.volume = Number($('#pvol').value) / 100; save(); });
    $('#plist').addEventListener('change', () => { const k = Number($('#plist').value); if (!Number.isNaN(k)) loadTrack(k, true); });
    let seeking = false;
    $('#pseek').addEventListener('input', () => { seeking = true; if (a.duration) $('#ptime').textContent = fmtT($('#pseek').value / 1000 * a.duration) + ' / ' + fmtT(a.duration); });
    $('#pseek').addEventListener('change', () => { if (a.duration) a.currentTime = $('#pseek').value / 1000 * a.duration; seeking = false; });
    a.addEventListener('timeupdate', () => { if (!seeking && a.duration) { $('#pseek').value = Math.round(a.currentTime / a.duration * 1000); $('#ptime').textContent = fmtT(a.currentTime) + ' / ' + fmtT(a.duration); } });
    a.addEventListener('play', () => { renderPlayer(); sendNp(); });
    a.addEventListener('pause', () => { renderPlayer(); sendNp(); });
    a.addEventListener('ended', () => {
      if (player.repeat === 'one') { a.currentTime = 0; a.play().catch(() => {}); return; }
      const last = !player.shuffle && player.i === player.tracks.length - 1;
      if (last && player.repeat === 'off') { renderPlayer(); sendNp(); return; }
      loadTrack(pickNext(1), true);
    });
    a.addEventListener('error', () => { if (player.i >= 0) { $('#ptitle').textContent = 'Cannot play this file'; $('#rec').classList.remove('spin'); } });
    renderPlayer();
    const get = window.plink && window.plink.tracks ? window.plink.tracks() : Promise.resolve([]);
    get.then((list) => {
      player.tracks = Array.isArray(list) ? list : [];
      const sel = $('#plist'); sel.textContent = '';
      player.tracks.forEach((f, k) => { const o = el('option', '', trackTitle(f)); o.value = String(k); sel.appendChild(o); });
      sel.disabled = !player.tracks.length; sel.value = '';
      $('#pplay').disabled = $('#pprev').disabled = $('#pnext').disabled = $('#pshuf').disabled = $('#prep').disabled = !player.tracks.length;
      $('#ptime').textContent = player.tracks.length ? player.tracks.length + (player.tracks.length === 1 ? ' track' : ' tracks') : 'Add files to the music folder';
      renderPlayer();
    }).catch(() => {});
  }

  function onPm(m) {
    window.PlinkMon.onMsg(m);
    if (m.t === 'pm-plinks') {
      const txt = m.why === 'wager-win' ? 'You won the wager: +' + m.delta + ' plinks.' : m.why === 'wager-loss' ? 'You lost the wager: ' + m.delta + ' plinks.' : m.why === 'wager-draw' ? 'Draw, wagers returned.'
        : m.why === 'limit-pair' ? 'No plinks this time: you already played ' + (game ? game.opp.name : 'them') + ' 3 paid games today.' : m.why === 'limit-day' && !m.delta ? 'Daily plink limit reached.' : '+' + m.delta + ' plinks (' + m.plinks + ' total)';
      const show = () => { if (game) addGameLine(txt, true); else addSys(txt); };
      if (game && game.type === 'plinko' && pl.busy) setTimeout(show, 2300); else show(); // let the last discs land first
    }
  }
  function pmNotify(text) { if (tab === 'pm') return; $('#pmbadge').hidden = false; addSys(text); tone([880, 660, 880], 'sine', 0.12, true); window.plink.win('flash'); }
  function handle(m) {
    if (m.t === 'welcome') {
      const first = !joined;
      me = m.you; users = m.users; joined = true; setConn(''); sendNp(); window.PlinkMon.onJoined();
      $('#signin').hidden = true; $('#chat').hidden = false;
      $('#myname').textContent = me.name; $('#mymood').textContent = me.mood || '';
      $('#mystatus').value = me.status;
      if (first) {
        addSys('You are now in The Lounge.');
        m.history.forEach((h) => addMsg(false, h.name, h.text, null, { mid: h.mid, uid: h.id, reply: h.reply, edited: h.edited }));
        sfx.hi();
      } else addSys('Reconnected.');
      renderBuddies();
    } else if (m.t === 'joined') { users.push(m.user); renderBuddies(); addSys(m.user.name + ' signed in.'); sfx.hi(); }
    else if (m.t === 'call-offer') onOffer(m);
    else if (m.t === 'call-answer') onAnswer(m);
    else if (m.t === 'call-decline') onDecline(m);
    else if (m.t === 'call-end') onRemoteEnd(m);
    else if (m.t === 'left') { if (call && call.peer.id === m.id) endCall(m.name + ' left, call ended.', false); }
    if (m.t === 'left') { users = users.filter((u) => u.id !== m.id); delete typers[m.id]; renderBuddies(); renderTyping(); addSys(m.name + ' signed out.'); sfx.bye(); }
    else if (m.t === 'update') { users = users.map((u) => (u.id === m.user.id ? m.user : u)); renderBuddies(); if (m.oldName && m.oldName !== m.user.name) addSys(m.oldName + ' is now ' + m.user.name + '.'); }
    else if (m.t === 'profile-result') onProfileResult(m);
    else if (m.t === 'chat') { delete typers[m.id]; renderTyping(); addMsg(false, m.name, m.text, m.media, { mid: m.mid, uid: m.id, reply: m.reply }); sfx.recv(); window.plink.win('flash'); }
    else if (m.t === 'nudge') { addSys(m.name + ' sent you a nudge!'); shake(); sfx.nudge(); }
    else if (m.t === 'typing') { if (m.on) typers[m.id] = m.name; else delete typers[m.id]; renderTyping(); }
    else if (m.t === 'sent') onSent(m);
    else if (m.t === 'acct-result') { window.PlinkMon.onResult(m); renderLobby(); }
    else if (m.t === 'edited') onEdited(m);
    else if (m.t === 'edit-fail') onEditFail(m);
    else if (m.t === 'deleted') onDeleted(m.mid);
    else if (m.t === 'game-invite') onGameInvite(m);
    else if (m.t === 'game-invite-sent') onGameInviteSent(m);
    else if (m.t === 'game-invite-cancel') onGameInviteCancel(m);
    else if (m.t === 'game-decline') onGameDecline(m);
    else if (m.t === 'game-start') onGameStart(m);
    else if (m.t === 'game-update') onGameUpdate(m);
    else if (m.t === 'game-rps') onRps(m);
    else if (m.t === 'game-plinko') onPlinko(m);
    else if (m.t.startsWith('pm-')) onPm(m);
    else if (m.t === 'game-state') onGameState(m);
    else if (m.t === 'game-placed') onBsPlaced(m);
    else if (m.t === 'game-place-fail') onBsPlaceFail(m);
    else if (m.t === 'game-battle') onBsBattle(m);
    else if (m.t === 'game-rematch') onGameRematch(m);
    else if (m.t === 'game-chat') onGameChat(m);
    else if (m.t === 'game-ended') onGameEnded(m);
  }


  // ---- voice calls (WebRTC, audio goes straight between the two apps) ----
  const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  let call = null, ringTimer = null, callTick = null;

  function ringStart(incoming) {
    ringStop();
    const play = () => incoming ? tone([880, 660, 880, 660], 'sine', 0.14, true) : tone([440, 480], 'sine', 0.06, true);
    play(); ringTimer = setInterval(play, incoming ? 2000 : 3000);
  }
  function ringStop() { clearInterval(ringTimer); ringTimer = null; }
  function fmt(s) { return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
  function callUI() {
    const bar = $('#callbar');
    bar.hidden = !call;
    renderBuddies();
    if (!call) { clearInterval(callTick); return; }
    const st = call.state;
    $('#callaccept').hidden = st !== 'in';
    $('#callmute').hidden = st !== 'live';
    $('#calltime').textContent = '';
    $('#callend').textContent = st === 'in' ? 'Decline' : st === 'out' ? 'Cancel' : 'Hang up';
    $('#calltxt').textContent = st === 'in' ? call.peer.name + ' is calling you...' : st === 'out' ? 'Calling ' + call.peer.name + '...' : st === 'connecting' ? 'Connecting to ' + call.peer.name + '...' : 'On a call with ' + call.peer.name;
    if (st === 'live') {
      clearInterval(callTick);
      callTick = setInterval(() => { if (call && call.started) $('#calltime').textContent = fmt(Math.floor((Date.now() - call.started) / 1000)); }, 500);
    }
  }
  async function getMic() {
    let raw;
    try { raw = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { addSys('Could not use your microphone. Check it is plugged in and allowed for apps in your system settings.'); return null; }
    const mic = { raw, out: raw, gain: null, ctx: null };
    try { // send the mic through a gain control so "your microphone" works live during the call
      const ctx = new AudioContext(); await ctx.resume().catch(() => {});
      const src = ctx.createMediaStreamSource(raw), gain = ctx.createGain(), dest = ctx.createMediaStreamDestination();
      gain.gain.value = settings.micVol / 100; src.connect(gain); gain.connect(dest);
      mic.out = dest.stream; mic.gain = gain; mic.ctx = ctx;
    } catch {}
    return mic;
  }
  function stopMic(mic) {
    if (!mic) return;
    try { mic.raw.getTracks().forEach((t) => t.stop()); } catch {}
    try { if (mic.ctx) mic.ctx.close(); } catch {}
  }
  function makePC() {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    pc.ontrack = (e) => {
      const a = $('#remote'); a.srcObject = e.streams[0];
      try { // play through a gain control so "their volume" can go up to 200%
        const ctx = new AudioContext(); ctx.resume().catch(() => {});
        const src = ctx.createMediaStreamSource(e.streams[0]), gain = ctx.createGain();
        gain.gain.value = settings.theirVol / 100; src.connect(gain); gain.connect(ctx.destination);
        a.muted = true; // the element only keeps the stream flowing; the sound comes out of the gain path
        if (call && call.pc === pc) call.sink = { ctx, gain };
      } catch { a.muted = false; a.volume = Math.min(1, settings.theirVol / 100); }
      a.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (!call || call.pc !== pc) return;
      if (pc.connectionState === 'connected' && call.state !== 'live') { ringStop(); call.state = 'live'; call.started = Date.now(); callUI(); sfx.hi(); }
      else if (pc.connectionState === 'failed') endCall('The call could not connect. This can happen on strict networks.', true);
      else if (pc.connectionState === 'disconnected') { setTimeout(() => { if (call && call.pc === pc && pc.connectionState === 'disconnected') endCall('The call connection was lost.', true); }, 6000); }
    };
    return pc;
  }
  function gathered(pc) {
    return new Promise((res) => {
      if (pc.iceGatheringState === 'complete') return res();
      const chk = () => { if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', chk); res(); } };
      pc.addEventListener('icegatheringstatechange', chk);
      setTimeout(res, 3500);
    });
  }
  async function startCall(u) {
    if (call) return;
    call = { peer: { id: u.id, name: u.name }, state: 'out', stream: null, pc: null };
    callUI();
    const mic = await getMic();
    if (!mic || !call) { stopMic(mic); if (call) { call = null; callUI(); } return; }
    call.mic = mic; call.stream = mic.raw;
    const pc = makePC(); call.pc = pc;
    mic.out.getTracks().forEach((t) => pc.addTrack(t, mic.out));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (!call || call.pc !== pc) return;
    sendJ({ t: 'call-offer', to: u.id, sdp: pc.localDescription.sdp });
    ringStart(false);
    call.timeout = setTimeout(() => { if (call && call.state === 'out') endCall('No answer from ' + u.name + '.', true); }, 45000);
  }
  function onOffer(m) {
    if (call) { sendJ({ t: 'call-decline', to: m.from, reason: 'busy' }); return; }
    call = { peer: { id: m.from, name: m.name }, state: 'in', offer: m.sdp, stream: null, pc: null };
    ringStart(true); window.plink.win('flash'); callUI();
    call.timeout = setTimeout(() => { if (call && call.state === 'in') { sendJ({ t: 'call-decline', to: call.peer.id, reason: 'noanswer' }); endCall('Missed call from ' + call.peer.name + '.', false); } }, 45000);
  }
  async function acceptCall() {
    if (!call || call.state !== 'in') return;
    ringStop(); clearTimeout(call.timeout);
    const c = call; c.state = 'connecting'; callUI();
    const mic = await getMic();
    if (!mic) { sendJ({ t: 'call-decline', to: c.peer.id, reason: 'nomic' }); if (call === c) { call = null; callUI(); } return; }
    if (call !== c) { stopMic(mic); return; }
    c.mic = mic; c.stream = mic.raw;
    const pc = makePC(); c.pc = pc;
    mic.out.getTracks().forEach((t) => pc.addTrack(t, mic.out));
    await pc.setRemoteDescription({ type: 'offer', sdp: c.offer });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    if (call !== c) return;
    sendJ({ t: 'call-answer', to: c.peer.id, sdp: pc.localDescription.sdp });
  }
  async function onAnswer(m) {
    if (!call || call.state !== 'out' || call.peer.id !== m.from || !call.pc) return;
    ringStop(); clearTimeout(call.timeout); call.state = 'connecting'; callUI();
    try { await call.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); } catch { endCall('The call could not be set up.', true); }
  }
  function onDecline(m) {
    if (!call || call.peer.id !== m.from) return;
    const why = { busy: ' is busy.', offline: ' is not online.', noanswer: ' did not answer.', nomic: ' could not use their microphone.' }[m.reason] || ' declined the call.';
    endCall(call.peer.name + why, false);
  }
  function onRemoteEnd(m) {
    if (!call || call.peer.id !== m.from) return;
    endCall(call.state === 'in' ? 'Missed call from ' + call.peer.name + '.' : call.peer.name + ' ended the call.', false);
  }
  function endCall(msg, notify) {
    if (!call) return;
    const c = call; call = null;
    ringStop(); clearTimeout(c.timeout);
    if (notify) sendJ({ t: 'call-end', to: c.peer.id });
    stopMic(c.mic);
    try { if (c.sink) c.sink.ctx.close(); } catch {}
    try { if (c.pc) c.pc.close(); } catch {}
    $('#remote').srcObject = null; $('#remote').muted = false; $('#callmute').textContent = 'Mute';
    if (msg) addSys(msg);
    callUI();
    if (c.started) tone([784, 523], 'sine', 0.12, true);
  }
  function initCalls() {
    $('#callaccept').addEventListener('click', acceptCall);
    $('#callend').addEventListener('click', () => {
      if (!call) return;
      if (call.state === 'in') { sendJ({ t: 'call-decline', to: call.peer.id }); endCall('You declined the call.', false); }
      else endCall(call.state === 'out' ? 'Call cancelled.' : 'Call ended.', true);
    });
    $('#callmute').addEventListener('click', function () {
      if (!call || !call.stream) return;
      const t = call.stream.getAudioTracks()[0]; if (!t) return;
      t.enabled = !t.enabled; this.textContent = t.enabled ? 'Mute' : 'Unmute';
    });
  }

  // ---- games (the server keeps the real board and checks every move) ----
  const GAMES = { connect4: { name: 'Connect 4' }, tictactoe: { name: 'Tic-tac-toe' }, pong: { name: 'Pong' }, battleship: { name: 'Battleships' }, tank: { name: 'Tank duel' }, rps: { name: 'Rock paper scissors' }, dots: { name: 'Dots and boxes' }, plinko: { name: 'Plinko' } };
  const SIDE = { connect4: { R: 'Red', Y: 'Yellow' }, tictactoe: { R: 'X', Y: 'O' }, pong: { R: 'the left paddle', Y: 'the right paddle' }, battleship: { R: 'the red fleet', Y: 'the blue fleet' }, tank: { R: 'the orange tank', Y: 'the cyan tank' }, rps: { R: 'Red', Y: 'Blue' }, dots: { R: 'Red', Y: 'Blue' }, plinko: { R: 'the blue disc', Y: 'the blue disc' } };
  const COLS = 7, ROWS = 6;
  let game = null, invite = null, leaveArm = 0, tab = 'chat', lobbyGame = 'connect4', soloOn = false, lobbyStake = 0;
  function setTab(t) {
    tab = t; $('#main').dataset.tab = t; if (t !== 'games' && window.PlinkSolo) window.PlinkSolo.pause();
    [['chat', '#tabchat'], ['games', '#tabgames'], ['pm', '#tabpm']].forEach(([k, s]) => { const b = $(s); b.classList.toggle('on', k === t); b.setAttribute('aria-selected', k === t ? 'true' : 'false'); });
    if (t === 'pm') $('#pmbadge').hidden = true;
    if (t === 'games') $('#gbadge').hidden = true;
    else $('#gbadge').hidden = !(invite && invite.dir === 'in');
  }
  function soloStart(kind) {
    if (game) return;
    soloOn = true; $('#solotitle').textContent = kind === 'tetris' ? 'Tetris' : 'Snake';
    $('#solo').hidden = false; $('#lobby').hidden = true;
    window.PlinkSolo.start(kind, $('#solocv'), { score: (t) => { $('#soloscore').textContent = t; } });
  }
  function soloStop() { if (window.PlinkSolo) window.PlinkSolo.stop(); soloOn = false; $('#solo').hidden = true; renderLobby(); }
  function renderLobby() {
    const lg = $('#lobbygames'), lb = $('#lobbybuds'); if (!lg || !lb) return;
    $('#lobby').hidden = !!game || soloOn; lg.textContent = ''; lb.textContent = '';
    Object.keys(GAMES).forEach((k) => {
      const b = el('button', '', GAMES[k].name); b.type = 'button'; b.setAttribute('aria-pressed', k === lobbyGame ? 'true' : 'false');
      b.addEventListener('click', () => { lobbyGame = k; renderLobby(); }); lg.appendChild(b);
    });
    const wrow = el('div', 'wager'), pmOn = window.PlinkMon.isLoggedIn(); wrow.appendChild(el('label', '', 'Wager: '));
    const sel = el('select', ''); sel.id = 'lobbystake'; sel.setAttribute('aria-label', 'Wager in plinks');
    [0, 5, 10, 25, 50, 100].forEach((v) => { const o = el('option', '', v ? v + ' plinks each' : 'No wager'); o.value = v; sel.appendChild(o); });
    sel.value = pmOn ? lobbyStake : 0; sel.disabled = !pmOn; sel.addEventListener('change', () => { lobbyStake = Number(sel.value); });
    wrow.appendChild(sel); wrow.appendChild(el('span', 'note', pmOn ? 'The winner takes both. You both need a Plinkermon account.' : 'Log in to Plinkermon (Plinkermon tab) to earn plinks and wager.')); lb.appendChild(wrow);
    const others = users.filter((u) => me && u.id !== me.id);
    if (!others.length) { lb.appendChild(el('p', 'note', 'Nobody else is online right now.')); return; }
    others.forEach((u) => {
      const row = el('div', 'lrow'); row.appendChild(avatar(u.pic, 28)); row.appendChild(el('b', '', u.name));
      const b = el('button', 'go', 'Play ' + GAMES[lobbyGame].name); b.type = 'button'; b.disabled = gameBusy();
      b.addEventListener('click', () => sendInvite(u, lobbyGame, window.PlinkMon.isLoggedIn() ? lobbyStake : 0)); row.appendChild(b); lb.appendChild(row);
    });
  }
  const gameBusy = () => !!game || !!invite;

  function invUI() {
    const bar = $('#invbar'); bar.hidden = !invite;
    renderBuddies(); if (tab !== 'games') $('#gbadge').hidden = !(invite && invite.dir === 'in');
    if (!invite) return;
    const name = GAMES[invite.game].name;
    $('#invaccept').hidden = invite.dir !== 'in';
    $('#invno').textContent = invite.dir === 'in' ? 'Decline' : 'Cancel';
    $('#invno').disabled = invite.dir === 'out' && !invite.gid;
    const wg = invite.stake ? ' for ' + invite.stake + ' plinks each' : '';
    $('#invtxt').textContent = invite.dir === 'in' ? invite.peer.name + ' invited you to play ' + name + wg + '.' : 'Waiting for ' + invite.peer.name + ' to accept ' + name + wg + '...';
  }
  function sendInvite(u, key, stake) {
    if (gameBusy()) return;
    invite = { dir: 'out', peer: { id: u.id, name: u.name }, game: key, gid: null, stake: stake || 0 };
    sendJ({ t: 'game-invite', to: u.id, game: key, stake: stake || 0 }); invUI();
  }
  function onGameInvite(m) {
    if (!GAMES[m.game] || game || invite) { sendJ({ t: 'game-decline', gid: m.gid }); return; }
    invite = { dir: 'in', gid: m.gid, peer: { id: m.from, name: m.name }, game: m.game, stake: m.stake || 0 };
    $('#invaccept').disabled = false; invUI(); tone([880, 660, 880], 'sine', 0.12, true); window.plink.win('flash');
  }
  function onGameInviteSent(m) { if (invite && invite.dir === 'out' && invite.peer.id === m.to) { invite.gid = m.gid; invUI(); } }
  function onGameInviteCancel(m) {
    if (!invite || invite.gid !== m.gid) return;
    const n = invite.peer.name; invite = null; invUI();
    addSys(m.reason === 'expired' ? 'The game invite from ' + n + ' expired.' : m.reason === 'poor' ? 'Not enough plinks for the wager, so the game was cancelled.' : n + ' cancelled the game invite.');
  }
  function onGameDecline(m) {
    if (!invite || invite.dir !== 'out') return;
    const n = invite.peer.name; invite = null; invUI();
    addSys({ declined: n + ' declined the game.', busy: n + ' is busy right now.', noanswer: n + ' did not answer the game invite.', offline: n + ' is not online.', selfbusy: 'Finish your current game first.',
      version: n + ' is on a different version of Plinkroom. You both need the same version to play.',
      noacct: 'A wager needs a Plinkermon account for both of you.', selfpoor: 'You do not have enough plinks for that wager.', theirpoor: n + ' does not have enough plinks for that wager.', poor: 'Someone does not have enough plinks for that wager.', unavailable: 'Wagers are not available right now.' }[m.reason] || n + ' cannot play right now.');
  }

  function buildBoard(type) {
    const bd = $('#board'); bd.textContent = '';
    bd.className = type === 'tictactoe' ? 'ttt' : type === 'battleship' ? 'bs' : type === 'dots' ? 'dab' : '';
    $('#rps').hidden = type !== 'rps'; $('#plinko').hidden = type !== 'plinko';
    $('#board').hidden = type === 'pong' || type === 'tank' || type === 'rps' || type === 'plinko'; $('#pong').hidden = type !== 'pong' && type !== 'tank';
    $('#bsctl').hidden = true; $('#bsmine').hidden = true; $('#board2').textContent = '';
    if (type === 'battleship') {
      for (let i = 0; i < 100; i++) {
        const b = el('button', 'bcell'); b.type = 'button';
        b.addEventListener('click', () => bsClick(i)); b.addEventListener('mouseenter', () => { if (game && game.bs) { game.bs.hover = i; renderBs(); } }); b.addEventListener('focus', () => { if (game && game.bs) { game.bs.hover = i; renderBs(); } });
        bd.appendChild(b);
      }
      for (let i = 0; i < 100; i++) $('#board2').appendChild(el('div', 'mcell'));
      return;
    }
    $('#board').setAttribute('aria-label', (GAMES[type] || GAMES.connect4).name + ' board');
    if (type === 'tictactoe') {
      for (let i = 0; i < 9; i++) {
        const b = el('button', 'tcell'); b.type = 'button'; b.setAttribute('aria-label', 'Square ' + (i + 1));
        b.addEventListener('click', () => { if (!game || game.over || game.ended || game.turn !== game.you || game.board[i] !== '.') return; sendJ({ t: 'game-move', gid: game.gid, cell: i }); });
        bd.appendChild(b);
      }
      return;
    }
    if (type === 'pong' || type === 'rps' || type === 'plinko') return;
    if (type === 'dots') {
      for (let ar = 0; ar < 9; ar++) for (let ac = 0; ac < 9; ac++) {
        const rE = ar % 2 === 0, cE = ac % 2 === 0;
        if (rE && cE) { bd.appendChild(el('span', 'dd')); continue; }
        if (!rE && !cE) { const b = el('span', 'db'); b.dataset.box = ((ar - 1) / 2) * 4 + (ac - 1) / 2; bd.appendChild(b); continue; }
        const idx = rE ? (ar / 2) * 4 + (ac - 1) / 2 : 20 + ((ar - 1) / 2) * 5 + ac / 2;
        const b = el('button', 'de ' + (rE ? 'h' : 'v')); b.type = 'button'; b.dataset.edge = idx; b.setAttribute('aria-label', 'Line ' + (idx + 1));
        b.addEventListener('click', () => { if (!game || game.over || game.ended || game.turn !== game.you || game.board[idx] !== '.') return; sendJ({ t: 'game-move', gid: game.gid, edge: idx }); });
        bd.appendChild(b);
      }
      return;
    }
    for (let c = 0; c < COLS; c++) {
      const col = el('button', 'bcol'); col.type = 'button'; col.setAttribute('aria-label', 'Drop a piece in column ' + (c + 1));
      for (let r = 0; r < ROWS; r++) col.appendChild(el('span', 'cell'));
      col.addEventListener('click', () => dropCol(c));
      bd.appendChild(col);
    }
  }
  function dropCol(c) {
    if (!game || game.over || game.ended || game.turn !== game.you) return;
    if (game.board[c] !== '.') return;
    sendJ({ t: 'game-move', gid: game.gid, col: c });
  }
  function renderTTT() {
    const cells = $('#board').children, g = game; if (!g) return;
    const mine = !g.over && !g.ended && g.turn === g.you;
    for (let i = 0; i < 9; i++) {
      const ch = g.board[i], b = cells[i];
      b.className = 'tcell' + (ch === 'R' ? ' x' : ch === 'Y' ? ' o' : '') + (g.line && g.line.includes(i) ? ' win' : '');
      b.textContent = ch === 'R' ? 'X' : ch === 'Y' ? 'O' : '';
      b.disabled = !mine || ch !== '.';
      b.setAttribute('aria-label', 'Square ' + (i + 1) + (ch === 'R' ? ', X' : ch === 'Y' ? ', O' : ', empty'));
    }
  }
  function dotsScore(g) { const s = { R: 0, Y: 0 }; for (let b = 0; b < 16; b++) { const o = g.board[44 + b]; if (o === 'R' || o === 'Y') s[o]++; } return s; }
  function renderDots() {
    const g = game; if (!g) return;
    const mine = !g.over && !g.ended && g.turn === g.you;
    Array.from($('#board').children).forEach((n) => {
      if (n.dataset.edge !== undefined) {
        const i = Number(n.dataset.edge), o = g.board[i];
        n.className = 'de ' + (i < 20 ? 'h' : 'v') + (o === 'R' ? ' r' : o === 'Y' ? ' y' : '') + (g.last && g.last.i === i ? ' last' : '');
        n.disabled = !mine || o !== '.';
      } else if (n.dataset.box !== undefined) { const o = g.board[44 + Number(n.dataset.box)]; n.className = 'db' + (o === 'R' ? ' r' : o === 'Y' ? ' y' : ''); }
    });
  }
  function renderBoard(anim) {
    if (game && game.type === 'dots') { renderDots(); return; }
    if (game && (game.type === 'rps' || game.type === 'plinko')) return;
    if (game && game.type === 'tictactoe') { renderTTT(); return; }
    if (game && (game.type === 'pong' || game.type === 'tank')) return;
    if (game && game.type === 'battleship') { renderBs(); return; }
    const cols = $('#board').children, g = game; if (!g) return;
    const mine = !g.over && !g.ended && g.turn === g.you;
    for (let c = 0; c < COLS; c++) {
      const col = cols[c];
      for (let r = 0; r < ROWS; r++) {
        const ch = g.board[r * COLS + c], cell = col.children[r];
        cell.className = 'cell' + (ch === 'R' ? ' r' : ch === 'Y' ? ' y' : ''); cell.style.removeProperty('--fall');
      }
      col.disabled = !mine || g.board[c] !== '.';
    }
    if (g.line) g.line.forEach(([r, c]) => cols[c].children[r].classList.add('win'));
    if (anim && g.last) { const cell = cols[g.last.c].children[g.last.r]; cell.style.setProperty('--fall', g.last.r + 1); cell.classList.add('drop'); }
  }
  function renderGameUI() {
    const g = game; if (!g) return;
    let t;
    if (g.ended) t = g.endNote;
    else if (g.status === 'win') t = g.winner === g.you ? 'You win!' : g.opp.name + ' wins.';
    else if (g.status === 'draw') t = 'It is a draw.';
    else if (g.type === 'battleship') t = bsStatus(g);
    else if (g.type === 'tank') t = tankStatus(g);
    else if (g.type === 'rps') t = g.turn === null && !g.over ? 'First to 2 round wins.' : t;
    else if (g.type === 'plinko') t = plinkoStatus(g);
    else if (g.type === 'pong') t = g.pong && g.pong.st === 'serve' ? 'Get ready...' : 'First to 7. Move with W / S or the arrow keys.';
    else t = g.turn === g.you ? 'Your turn' : 'Waiting for ' + g.opp.name + '...';
    if (g.type === 'pong' && g.status !== 'play') t += ' ' + g.pong.s[0] + ' - ' + g.pong.s[1];
    if (g.type === 'dots') { const sc = dotsScore(g), me = sc[g.you], op = sc[g.you === 'R' ? 'Y' : 'R']; t += ' (you ' + me + ' - ' + op + ' ' + g.opp.name + ')'; }
    if (g.type === 'tank' && g.tank) t += ' (' + g.tank.s[0] + ' - ' + g.tank.s[1] + ')';
    $('#gstatus').textContent = t;
    $('#gtitle').textContent = GAMES[g.type].name;
    $('#gopp').textContent = 'vs ' + g.opp.name + ' - you are ' + SIDE[g.type][g.you] + (g.stake ? ' - wager: ' + g.stake + ' plinks each' : '');
    const rb = $('#grematch'); rb.hidden = !(g.over && !g.ended);
    rb.disabled = g.rematchMe; rb.textContent = g.rematchMe ? 'Waiting for ' + g.opp.name + '...' : g.rematchOpp ? 'Accept rematch' : 'Rematch';
    $('#gleave').textContent = g.ended || g.over ? 'Close' : 'Leave';
    $('#gchattext').disabled = g.ended; $('#gchatform button').disabled = g.ended;
  }
  function addGameLine(text, sys, name) {
    const log = $('#gchatlog'), d = el('div', sys ? 'gl sys' : 'gl');
    if (!sys) { d.appendChild(el('b', '', name + ': ')); d.appendChild(document.createTextNode(text)); } else d.textContent = text;
    log.appendChild(d); log.scrollTop = log.scrollHeight;
  }
  function startLine(m, again) {
    const pre = again ? 'Rematch! ' : 'Game started. ';
    if (m.game === 'pong') return pre + 'First to 7 wins.';
    if (m.game === 'tank') return pre + 'First to 5 wins.';
    if (m.game === 'battleship') return pre + 'Place your fleet, then press Ready.';
    if (m.game === 'rps') return pre + 'First to 2 round wins. Pick rock, paper or scissors.';
    if (m.game === 'plinko') return pre + 'Pick a drop spot each round. Highest total after 5 rounds wins.' + (m.stake ? ' Wager: ' + m.stake + ' plinks each.' : '');
    if (m.game === 'dots') return pre + 'Draw lines, close a box to score and go again. ' + (m.turn === m.you ? 'You go first.' : m.opp.name + ' goes first.');
    return pre + (m.turn === m.you ? 'You go first.' : m.opp.name + ' goes first.');
  }
  function onGameStart(m) {
    invite = null;
    if (!GAMES[m.game]) return;
    if (soloOn) soloStop();
    stopPong(); stopPlinko();
    game = { gid: m.gid, type: m.game, you: m.you, opp: m.opp, stake: m.stake || 0, turn: m.turn, board: m.board, over: false, ended: false, status: 'play', line: null, last: null, winner: null, rematchMe: false, rematchOpp: false, endNote: '' };
    $('#gamepanel').hidden = false; $('#lobby').hidden = true; setTab('games');
    if (!m.rematch) {
      $('#gchatlog').textContent = '';
      const av = $('#gavatar'); av.textContent = ''; av.appendChild(avatar(m.opp.pic, 34));
      addGameLine(startLine(m, false), true);
      sfx.hi();
    } else addGameLine(startLine(m, true), true);
    window.plink.win('flash');
    buildBoard(m.game);
    if (m.game === 'plinko') startPlinko(); else if (m.game === 'rps') startRps(); else if (m.game === 'pong') startPong(m.state); else if (m.game === 'tank') startTank(m.state); else if (m.game === 'battleship') startBs(m);
    invUI(); renderBoard(false); renderGameUI();
  }
  function onGameUpdate(m) {
    if (!game || game.gid !== m.gid) return;
    if (game.type === 'battleship') { onBsUpdate(m); return; }
    game.board = m.board; game.turn = m.turn; game.last = m.last; game.status = m.status; game.line = m.line || null;
    if (m.status !== 'play') { game.over = true; game.winner = m.status === 'win' ? m.by : null; }
    renderBoard(true); renderGameUI();
    if (m.status === 'win') { if (m.by === game.you) sfx.hi(); else sfx.bye(); }
    else if (m.status === 'draw') tone([523, 523], 'sine', 0.1, false);
    else { tone([m.by === game.you ? 440 : 520], 'sine', 0.08); if (m.by !== game.you) window.plink.win('flash'); }
  }
  // ---- rock paper scissors: the server keeps both picks secret until each player has chosen ----
  const RPS_NAMES = ['Rock', 'Paper', 'Scissors'];
  function startRps() {
    game.rps = { s: { R: 0, Y: 0 }, picked: null, oppPicked: false, lock: false, res: null };
    renderRps();
  }
  function rpsPick(i) {
    const g = game; if (!g || g.type !== 'rps' || g.over || g.ended || g.rps.lock || g.rps.picked !== null) return;
    g.rps.picked = i; sendJ({ t: 'game-move', gid: g.gid, pick: i }); renderRps(); tone([440], 'sine', 0.06);
  }
  function renderRps() {
    const g = game; if (!g || g.type !== 'rps') return;
    const r = g.rps, opp = g.you === 'R' ? 'Y' : 'R';
    let t;
    if (r.res && (r.lock || g.over)) {
      t = 'You: ' + RPS_NAMES[r.res.mine] + '  /  ' + g.opp.name + ': ' + RPS_NAMES[r.res.theirs] + '. ' + (r.res.w === null ? 'Tie, go again.' : r.res.w === g.you ? 'You win the round!' : g.opp.name + ' wins the round.');
    } else if (r.picked !== null) t = 'You picked ' + RPS_NAMES[r.picked] + '. Waiting for ' + g.opp.name + '...';
    else t = r.oppPicked ? g.opp.name + ' has picked. Your turn to choose!' : 'Pick one!';
    $('#rpsres').textContent = t;
    $('#rpsscore').textContent = 'You ' + r.s[g.you] + ' - ' + r.s[opp] + ' ' + g.opp.name;
    Array.from($('#rpspicks').children).forEach((b, i) => {
      b.disabled = g.over || g.ended || r.lock || r.picked !== null;
      b.setAttribute('aria-pressed', r.picked === i ? 'true' : 'false');
    });
  }
  function onRps(m) {
    const g = game; if (!g || g.gid !== m.gid || g.type !== 'rps') return;
    if (m.ev === 'picked') { if (m.who === 'opp') { g.rps.oppPicked = true; tone([520], 'sine', 0.05); } renderRps(); return; }
    const you = g.you, opp = you === 'R' ? 'Y' : 'R';
    g.rps.s = m.s; g.rps.res = { mine: m.picks[you], theirs: m.picks[opp], w: m.w };
    g.rps.picked = null; g.rps.oppPicked = false; g.rps.lock = true;
    if (m.status === 'win') { g.over = true; g.status = 'win'; g.winner = m.w; }
    renderRps(); renderGameUI();
    if (m.status === 'win') { if (m.w === you) sfx.hi(); else sfx.bye(); }
    else if (m.w === null) tone([523, 523], 'sine', 0.08, false); else tone([m.w === you ? 660 : 330], 'sine', 0.1);
    setTimeout(() => { if (game === g && g.rps) { g.rps.lock = false; renderRps(); } }, 1900);
  }
  // ---- plinko: both discs drop at once; the server picks the paths and keeps the score ----
  const PLW = 176, PLH = 300, PLN = 7, PLSW = PLW / PLN, PLROWS = 8, PLVAL = [50, 20, 10, 20, 10, 20, 50], PLTOP = 34, PLRY = 26, PLSLOTY = PLH - 34, PLX = [8, 216];
  const pl = { raf: 0, discs: [null, null], marks: [-1, -1], last: [-1, -1], tot: [0, 0], round: 1, state: 'pick', busy: false, ctx: null };
  function plinkoStatus(g) {
    if (g.ended || !pl) return g.endNote || '';
    if (g.status === 'win') return (g.winner === g.you ? 'You win!' : g.opp.name + ' wins.') + ' ' + pl.tot[0] + ' - ' + pl.tot[1];
    return 'Round ' + pl.round + '. You ' + pl.tot[0] + ' - ' + pl.tot[1] + ' ' + g.opp.name + (pl.state === 'wait' ? '. Waiting for ' + g.opp.name + '...' : '. Pick a spot!');
  }
  function stopPlinko() { cancelAnimationFrame(pl.raf); pl.raf = 0; pl.busy = false; }
  function startPlinko() {
    pl.discs = [null, null]; pl.marks = [-1, -1]; pl.last = [-1, -1]; pl.tot = [0, 0]; pl.round = 1; pl.state = 'pick'; pl.busy = false; pl.ctx = $('#plcv').getContext('2d');
    const sp = $('#plspots'); sp.textContent = '';
    for (let i = 0; i < PLN; i++) { const b = el('button', '', String(i + 1)); b.type = 'button'; b.setAttribute('aria-label', 'Drop spot ' + (i + 1)); b.addEventListener('click', () => plinkoPick(i)); sp.appendChild(b); }
    plinkoButtons(); drawPlinko();
  }
  function plinkoButtons() { const g = game; Array.from($('#plspots').children).forEach((b) => { b.disabled = !g || g.over || g.ended || pl.state !== 'pick' || pl.busy; }); }
  function plinkoPick(i) {
    const g = game; if (!g || g.type !== 'plinko' || g.over || g.ended || pl.state !== 'pick' || pl.busy) return;
    pl.state = 'wait'; pl.marks = [i, -1]; sendJ({ t: 'game-move', gid: g.gid, spot: i }); tone([440], 'sine', 0.06); plinkoButtons(); drawPlinko(); renderGameUI();
  }
  function plDot(g, x, y) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
  function plBoard(g, k) {
    const ox = PLX[k], col = k ? '#d64545' : '#2f6fd6';
    g.save(); g.translate(ox, 22); g.fillStyle = '#f2f6e4'; g.fillRect(0, 0, PLW, PLH);
    g.fillStyle = '#cfe0a0'; if (pl.marks[k] >= 0) g.fillRect(pl.marks[k] * PLSW, 0, PLSW, 12);
    g.fillStyle = '#8a9a6a'; for (let i = 1; i < PLN; i++) g.fillRect(Math.round(i * PLSW) - 1, 0, 1, 8);
    g.fillStyle = '#1a1a1a';
    for (let r = 0; r < PLROWS; r++) { const y = PLTOP + r * PLRY; if (r % 2 === 0) for (let j = 0; j < PLN; j++) plDot(g, (j + 0.5) * PLSW, y); else for (let j = 0; j <= PLN; j++) plDot(g, j * PLSW, y); }
    g.font = '9px "Press Start 2P", monospace'; g.textAlign = 'center';
    for (let i = 0; i < PLN; i++) { const hot = pl.last[k] === i; g.fillStyle = hot ? col : '#cfe0a0'; g.fillRect(i * PLSW + 1, PLSLOTY, PLSW - 2, 30); g.fillStyle = hot ? '#fff' : '#1a1a1a'; g.fillText(PLVAL[i], (i + 0.5) * PLSW, PLSLOTY + 19); }
    g.fillStyle = '#1a1a1a'; for (let i = 0; i <= PLN; i++) g.fillRect(Math.round(i * PLSW) - 1, PLSLOTY - 14, 2, 44);
    const d = pl.discs[k]; if (d) { g.fillStyle = col; g.beginPath(); g.arc(d.x, d.y, 6, 0, 7); g.fill(); g.strokeStyle = '#1a1a1a'; g.lineWidth = 2; g.stroke(); }
    g.restore();
  }
  function drawPlinko() {
    const g = pl.ctx; if (!g) return;
    g.fillStyle = '#3a3744'; g.fillRect(0, 0, 400, 322); plBoard(g, 0); plBoard(g, 1);
    g.font = '9px "Press Start 2P", monospace'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.fillText('YOU', PLX[0] + PLW / 2, 15); g.fillText(game ? game.opp.name.slice(0, 12).toUpperCase() : '', PLX[1] + PLW / 2, 15);
  }
  function plinkoAnim(k, path) {
    return new Promise((res) => {
      const pts = [{ x: path[0] * PLSW, y: 6 }];
      for (let i = 0; i < PLROWS; i++) pts.push({ x: path[i + 1] * PLSW, y: PLTOP + i * PLRY + (i === PLROWS - 1 ? 20 : PLRY * 0.55) });
      pts.push({ x: path[PLROWS] * PLSW, y: PLSLOTY + 15 });
      let i = 0, t0 = performance.now(); const seg = 170;
      (function f(t) {
        if (!game || game.type !== 'plinko') { res(); return; }
        const p = (t - t0) / seg;
        if (p >= 1) { i++; t0 = t; if (i >= pts.length - 1) { pl.discs[k] = null; res(); return; } }
        const a = pts[i], b = pts[i + 1], q = Math.min(1, (t - t0) / seg); pl.discs[k] = { x: a.x + (b.x - a.x) * q, y: a.y + (b.y - a.y) * q + (q < 0.5 ? 0 : 0) };
        drawPlinko(); requestAnimationFrame(f);
      })(t0);
    });
  }
  async function onPlinko(m) {
    const g = game; if (!g || g.gid !== m.gid || g.type !== 'plinko') return;
    if (m.ev === 'picked') { if (m.who === 'opp') { pl.marks[1] = 0; tone([520], 'sine', 0.05); } return; }
    const you = g.you, opp = you === 'R' ? 'Y' : 'R';
    pl.busy = true; pl.state = 'drop'; pl.marks = [m.picks[you], m.picks[opp]]; plinkoButtons();
    await Promise.all([plinkoAnim(0, m.paths[you]), plinkoAnim(1, m.paths[opp])]);
    if (game !== g) return;
    pl.last = [Math.floor(m.paths[you][PLROWS]), Math.floor(m.paths[opp][PLROWS])]; pl.tot = [m.tot[you], m.tot[opp]]; pl.round = m.round + 1; pl.busy = false;
    addGameLine('Round ' + m.round + ': you got ' + PLVAL[pl.last[0]] + ', ' + g.opp.name + ' got ' + PLVAL[pl.last[1]] + '.', true);
    if (m.status === 'win') { g.over = true; g.status = 'win'; g.winner = m.w; pl.state = 'over'; if (m.w === you) sfx.hi(); else sfx.bye(); }
    else { pl.state = 'pick'; tone([pl.last[0] >= 50 ? 880 : 440], 'sine', 0.08); }
    drawPlinko(); plinkoButtons(); renderGameUI();
  }
  // ---- pong: the server moves everything, this only draws it and sends up / down / stop ----
  const pg = { raf: 0, dir: 0, keys: new Set(), keep: 0, t0: 0, last: 0, myY: 150, hitFlash: 0 };
  const PWID = 400, PHGT = 300, PADH = 64, PADW = 8, PADX = 14, BALLR = 6, PSPD = 280;
  function pongDir() { return (pg.keys.has('up') ? -1 : 0) + (pg.keys.has('down') ? 1 : 0); }
  function pongSendDir(force) {
    if (!game || game.type !== 'pong' || game.over || game.ended) return;
    const d = pongDir(); if (d === pg.dir && !force) return;
    pg.dir = d; sendJ({ t: 'game-input', gid: game.gid, dir: d });
  }
  function onPongKey(e, down) {
    if (!game || game.type !== 'pong' || game.over || game.ended) return;
    const tag = (e.target && e.target.tagName) || '', typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    let k = null;
    if (e.key === 'ArrowUp') k = 'up'; else if (e.key === 'ArrowDown') k = 'down';
    else if (!typing && (e.key === 'w' || e.key === 'W')) k = 'up'; else if (!typing && (e.key === 's' || e.key === 'S')) k = 'down';
    if (!k || (e.target && e.target.id === 'text')) return;
    e.preventDefault();
    if (down) pg.keys.add(k); else pg.keys.delete(k);
    pongSendDir();
  }
  function startPong(state) {
    game.pong = { ...state, at: performance.now() }; pg.keys.clear(); pg.dir = 0; pg.myY = state.p[game.you === 'R' ? 0 : 1]; pg.last = performance.now();
    cancelAnimationFrame(pg.raf); clearInterval(pg.keep);
    pg.keep = setInterval(() => { if (pg.dir !== 0) pongSendDir(true); }, 250); // a steady "still holding" signal
    pg.raf = requestAnimationFrame(drawPong);
  }
  function stopPong() { stopPlinko(); cancelAnimationFrame(pg.raf); pg.raf = 0; clearInterval(pg.keep); pg.keys.clear(); pg.dir = 0; tk.mask = 0; tk.sent = -1; }
  function onGameState(m) {
    if (m.k) { onTankState(m); return; }
    if (!game || game.gid !== m.gid || game.type !== 'pong') return;
    const prev = game.pong, mineIdx = game.you === 'R' ? 0 : 1;
    game.pong = { ...m, at: performance.now() };
    // keep my own paddle responsive: follow my keys locally and only drift towards the server's value
    if (Math.abs(pg.myY - m.p[mineIdx]) > 30) pg.myY = m.p[mineIdx]; else pg.myY += (m.p[mineIdx] - pg.myY) * 0.25;
    if (prev && (m.s[0] !== prev.s[0] || m.s[1] !== prev.s[1])) { const mineScored = m.s[mineIdx] > prev.s[mineIdx]; tone([mineScored ? 660 : 330], 'sine', 0.14); }
    if (prev && prev.st !== 'win' && m.st === 'win') {
      game.over = true; game.status = 'win'; game.winner = m.by; stopPong(); renderGameUI();
      if (m.by === game.you) sfx.hi(); else sfx.bye();
    } else if (prev && prev.st === 'serve' && m.st === 'play') renderGameUI();
    else if (prev && prev.st !== 'serve' && m.st === 'serve') renderGameUI();
    if (prev && m.st === 'play' && prev.b[2] !== 0 && Math.sign(prev.b[2]) !== Math.sign(m.b[2]) && m.b[2] !== 0) pg.hitFlash = performance.now();
  }
  function drawPong(now) {
    const g = game; if (!g || g.type !== 'pong') { pg.raf = 0; return; }
    const cv = $('#pong'), c = cv.getContext('2d'), st = g.pong, dt = Math.min(0.05, (now - pg.last) / 1000); pg.last = now;
    const mineIdx = g.you === 'R' ? 0 : 1, cs = getComputedStyle(document.documentElement);
    const col = (v, d) => (cs.getPropertyValue(v).trim() || d);
    if (!g.over && !g.ended) pg.myY = Math.max(PADH / 2, Math.min(PHGT - PADH / 2, pg.myY + pongDir() * PSPD * dt));
    const ahead = Math.min(0.12, (now - st.at) / 1000);
    let bx = st.b[0] + st.b[2] * ahead, by = st.b[1] + st.b[3] * ahead;
    if (by < BALLR) by = 2 * BALLR - by; if (by > PHGT - BALLR) by = 2 * (PHGT - BALLR) - by;
    const py = [st.p[0], st.p[1]]; py[mineIdx] = g.over || g.ended ? st.p[mineIdx] : pg.myY;
    const grd = c.createLinearGradient(0, 0, 0, PHGT); grd.addColorStop(0, col('--b2', '#2a6f77')); grd.addColorStop(1, col('--b3', '#1a4a52'));
    c.fillStyle = '#10201f'; c.fillRect(0, 0, PWID, PHGT);
    c.globalAlpha = .9; c.fillStyle = grd; c.fillRect(0, 0, PWID, PHGT); c.globalAlpha = 1;
    c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(0, 0, PWID, PHGT);
    c.fillStyle = 'rgba(255,255,255,.35)'; for (let y = 8; y < PHGT; y += 22) c.fillRect(PWID / 2 - 2, y, 4, 12);
    c.font = '700 44px "Plink Title", sans-serif'; c.textAlign = 'center'; c.fillStyle = 'rgba(255,255,255,.85)';
    c.fillText(String(st.s[0]), PWID / 2 - 56, 56); c.fillText(String(st.s[1]), PWID / 2 + 56, 56);
    for (let i = 0; i < 2; i++) {
      const x = i === 0 ? PADX : PWID - PADX - PADW;
      c.fillStyle = i === mineIdx ? '#ffffff' : 'rgba(255,255,255,.7)'; c.fillRect(x, py[i] - PADH / 2, PADW, PADH);
      if (i === mineIdx) { c.strokeStyle = '#fff3'; c.lineWidth = 3; c.strokeRect(x - 2, py[i] - PADH / 2 - 2, PADW + 4, PADH + 4); }
    }
    if (st.st !== 'win' || !g.over) { c.fillStyle = '#fff'; c.beginPath(); c.arc(bx, by, BALLR, 0, 7); c.fill(); }
    c.textAlign = 'center';
    if (st.st === 'serve') { const left = Math.max(0, st.wait - (now - st.at)); c.fillStyle = '#fff'; c.font = '700 30px "Plink Title", sans-serif'; c.fillText(String(Math.ceil(left / 600)), PWID / 2, PHGT / 2 + 74); }
    pg.raf = requestAnimationFrame(drawPong);
  }

  // ---- battleship: you place your fleet, then take turns firing; the server keeps the layouts secret ----
  const BSN = 10;
  const bsOcc = (ships, skip) => { const s = new Map(); ships.forEach((sh, k) => { if (sh.x < 0 || k === skip) return; for (let j = 0; j < sh.len; j++) s.set((sh.y + (sh.dir ? j : 0)) * BSN + sh.x + (sh.dir ? 0 : j), k); }); return s; };
  function bsFits(ships, k, x, y, dir) {
    const occ = bsOcc(ships, k), len = ships[k].len;
    for (let j = 0; j < len; j++) { const cx = x + (dir ? 0 : j), cy = y + (dir ? j : 0); if (cx < 0 || cy < 0 || cx >= BSN || cy >= BSN || occ.has(cy * BSN + cx)) return false; }
    return true;
  }
  function startBs(m) {
    game.bs = { phase: 'place', ships: (m.fleet || [5, 4, 3, 3, 2]).map((len) => ({ len, x: -1, y: -1, dir: 0 })), sel: 0, dir: 0, hover: -1, ready: false, oppReady: false, shots: new Map(), incoming: new Map(), sunk: new Set(), mySunk: new Set(), reveal: null, msg: '' };
    $('#bsctl').hidden = false; $('#bsmine').hidden = true;
    renderBs();
  }
  function bsTray() {
    const b = game.bs, tray = $('#bstray'); tray.textContent = '';
    b.ships.forEach((sh, k) => {
      const btn = el('button', 'bst' + (sh.x >= 0 ? ' placed' : '') + (k === b.sel ? ' sel' : '')); btn.type = 'button';
      btn.setAttribute('aria-label', 'Ship of length ' + sh.len + (sh.x >= 0 ? ', placed' : ', not placed')); btn.setAttribute('aria-pressed', String(k === b.sel));
      for (let j = 0; j < sh.len; j++) btn.appendChild(el('i'));
      btn.disabled = b.ready;
      btn.addEventListener('click', () => { b.sel = k; if (sh.x >= 0) { sh.x = -1; sh.y = -1; } renderBs(); renderGameUI(); });
      tray.appendChild(btn);
    });
  }
  function bsNextSel(b) { const k = b.ships.findIndex((s) => s.x < 0); b.sel = k; }
  function bsClick(i) {
    const g = game; if (!g || !g.bs || g.over || g.ended) return;
    const b = g.bs, x = i % BSN, y = Math.floor(i / BSN);
    if (b.phase === 'place') {
      if (b.ready) return;
      const occ = bsOcc(b.ships, -1);
      if (occ.has(i) && (b.sel < 0 || !bsFits(b.ships, b.sel, x, y, b.dir) || b.ships[b.sel].x >= 0)) { const k = occ.get(i); b.ships[k].x = -1; b.ships[k].y = -1; b.sel = k; b.dir = b.ships[k].dir; renderBs(); renderGameUI(); return; }
      if (b.sel < 0) return;
      if (!bsFits(b.ships, b.sel, x, y, b.dir)) { tone([200], 'square', 0.05); return; }
      Object.assign(b.ships[b.sel], { x, y, dir: b.dir }); bsNextSel(b); renderBs(); renderGameUI(); tone([420], 'sine', 0.05);
    } else if (b.phase === 'battle' && g.turn === g.you && !b.shots.has(i)) sendJ({ t: 'game-move', gid: g.gid, cell: i });
  }
  function bsRotate() { const g = game; if (!g || !g.bs || g.bs.phase !== 'place' || g.bs.ready) return; g.bs.dir = g.bs.dir ? 0 : 1; renderBs(); }
  function bsRandom() {
    const g = game; if (!g || !g.bs || g.bs.phase !== 'place' || g.bs.ready) return;
    const b = g.bs; b.ships.forEach((s) => { s.x = -1; s.y = -1; });
    for (let k = 0; k < b.ships.length; k++) {
      for (let tries = 0; tries < 500; tries++) { const dir = Math.random() < 0.5 ? 0 : 1, x = Math.floor(Math.random() * BSN), y = Math.floor(Math.random() * BSN); if (bsFits(b.ships, k, x, y, dir)) { Object.assign(b.ships[k], { x, y, dir }); break; } }
    }
    bsNextSel(b); renderBs(); renderGameUI();
  }
  function bsReady() {
    const g = game; if (!g || !g.bs || g.bs.ready || g.bs.ships.some((s) => s.x < 0)) return;
    g.bs.ready = true; sendJ({ t: 'game-place', gid: g.gid, ships: g.bs.ships.map((s) => ({ x: s.x, y: s.y, len: s.len, dir: s.dir })) });
    renderBs(); renderGameUI();
  }
  function onBsPlaced(m) {
    if (!game || game.gid !== m.gid || !game.bs) return;
    if (m.who === 'opp') { game.bs.oppReady = true; addGameLine(game.opp.name + ' has placed their fleet.', true); }
    renderBs(); renderGameUI();
  }
  function onBsPlaceFail(m) { if (!game || game.gid !== m.gid || !game.bs) return; game.bs.ready = false; addGameLine('That layout was not accepted, please try again.', true); renderBs(); renderGameUI(); }
  function onBsBattle(m) {
    if (!game || game.gid !== m.gid || !game.bs) return;
    game.bs.phase = 'battle'; game.turn = m.turn; $('#bsctl').hidden = true; $('#bsmine').hidden = false;
    addGameLine(m.turn === game.you ? 'Battle begins. You fire first.' : 'Battle begins. ' + game.opp.name + ' fires first.', true);
    window.plink.win('flash'); tone([392, 523], 'sine', 0.09); renderBs(); renderGameUI();
  }
  function onBsUpdate(m) {
    const g = game, b = g.bs; if (!b) return;
    const mine = m.by === g.you;
    (mine ? b.shots : b.incoming).set(m.cell, m.res);
    if (m.ship) m.ship.forEach((c) => (mine ? b.sunk : b.mySunk).add(c));
    g.turn = m.turn; g.status = m.status;
    if (m.status === 'win') { g.over = true; g.winner = m.by; b.reveal = m.fleets; }
    if (m.res === 'sunk') addGameLine(mine ? 'You sunk a ship!' : g.opp.name + ' sunk one of your ships.', true);
    renderBs(); renderGameUI();
    if (m.status === 'win') { if (mine) sfx.hi(); else sfx.bye(); }
    else if (m.res === 'miss') tone([mine ? 330 : 280], 'sine', 0.08);
    else { tone([mine ? 660 : 180, mine ? 880 : 140], 'square', 0.07); if (!mine) window.plink.win('flash'); }
  }
  function bsStatus(g) {
    const b = g.bs; if (!b) return '';
    if (b.phase === 'place') {
      if (b.ready) return b.oppReady ? 'Starting...' : 'Waiting for ' + g.opp.name + ' to place their fleet...';
      const left = b.ships.filter((s) => s.x < 0).length;
      return left ? 'Place your ships (' + left + ' left). Click a ship, then the grid.' : 'Fleet ready. Press Ready.';
    }
    return g.turn === g.you ? 'Your turn. Fire at the enemy waters!' : 'Waiting for ' + g.opp.name + ' to fire...';
  }
  function bsKeyOk(e) { const tag = (e.target && e.target.tagName) || ''; return !(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'); }
  function onBsKey(e) { if (game && game.type === 'battleship' && (e.key === 'r' || e.key === 'R') && bsKeyOk(e) && !e.ctrlKey && !e.metaKey) bsRotate(); }
  function renderBs() {
    const g = game; if (!g || !g.bs) return;
    const b = g.bs, cells = $('#board').children, mini = $('#board2').children, mineTurn = !g.over && !g.ended && g.turn === g.you;
    if (b.phase === 'place') {
      const occ = bsOcc(b.ships, -1), prev = new Map();
      let valid = true;
      if (!b.ready && b.sel >= 0 && b.hover >= 0 && b.ships[b.sel].x < 0) {
        const hx = b.hover % BSN, hy = Math.floor(b.hover / BSN), len = b.ships[b.sel].len; valid = bsFits(b.ships, b.sel, hx, hy, b.dir);
        for (let j = 0; j < len; j++) { const cx = hx + (b.dir ? 0 : j), cy = hy + (b.dir ? j : 0); if (cx < BSN && cy < BSN) prev.set(cy * BSN + cx, 1); }
      }
      for (let i = 0; i < 100; i++) {
        const c = cells[i]; c.className = 'bcell' + (occ.has(i) ? ' ship' : '') + (prev.has(i) ? (valid ? ' pv' : ' pvbad') : '');
        c.disabled = b.ready; c.textContent = '';
        c.setAttribute('aria-label', 'Row ' + (Math.floor(i / BSN) + 1) + ', column ' + (i % BSN + 1) + (occ.has(i) ? ', ship' : ', water'));
      }
      bsTray();
      $('#bsrot').disabled = b.ready; $('#bsrand').disabled = b.ready; $('#bsready').disabled = b.ready || b.ships.some((s) => s.x < 0);
      $('#bsready').textContent = b.ready ? 'Ready!' : 'Ready';
      return;
    }
    const ghost = new Set(); if (b.reveal) { const f = b.reveal[g.you === 'R' ? 'Y' : 'R']; f.forEach((sh) => sh.forEach((c) => ghost.add(c))); }
    const mineOcc = bsOcc(b.ships, -1);
    for (let i = 0; i < 100; i++) {
      const c = cells[i], r = b.shots.get(i), sunk = b.sunk.has(i);
      c.className = 'bcell' + (r ? (sunk ? ' sunk' : r === 'miss' ? ' miss' : ' hit') : ghost.has(i) ? ' ship ghost' : '') + (mineTurn && !r ? ' live' : '');
      c.textContent = r === 'miss' ? '•' : r ? '×' : '';
      c.disabled = !mineTurn || !!r;
      c.setAttribute('aria-label', 'Row ' + (Math.floor(i / BSN) + 1) + ', column ' + (i % BSN + 1) + (r ? (sunk ? ', sunk ship' : r === 'miss' ? ', miss' : ', hit') : ', unknown'));
      const m = mini[i], inc = b.incoming.get(i);
      m.className = 'mcell' + (mineOcc.has(i) ? ' ship' : '') + (inc ? (b.mySunk.has(i) ? ' sunk' : inc === 'miss' ? ' miss' : ' hit') : '');
    }
  }

  // ---- tank duel: the server moves tanks and shots, this draws them and sends which keys are held ----
  const tk = { keys: new Set(), mask: 0, sent: -1, shots: 0, keep: 0, last: 0 };
  const TKW = 400, TKH = 300, TKR = 11;
  const TKWALLS = [[190, 125, 20, 50], [80, 50, 16, 80], [304, 170, 16, 80], [130, 200, 90, 14], [180, 86, 90, 14]];
  const TKCOL = ['#ff8a3d', '#3df0ff'];
  function tankMask() { const k = tk.keys; return (k.has('l') ? 1 : 0) | (k.has('r') ? 2 : 0) | (k.has('u') ? 4 : 0) | (k.has('d') ? 8 : 0); }
  function tankSend(force, fired) {
    if (!game || game.type !== 'tank' || game.over || game.ended) return;
    const m = tankMask(); if (m === tk.sent && !force && !fired) return;
    tk.sent = m; sendJ({ t: 'game-input', gid: game.gid, m, n: tk.shots });
  }
  function onTankKey(e, down) {
    if (!game || game.type !== 'tank' || game.over || game.ended) return;
    const tag = (e.target && e.target.tagName) || '', typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.target && e.target.id === 'text') return;
    let k = null;
    if (e.key === 'ArrowLeft') k = 'l'; else if (e.key === 'ArrowRight') k = 'r'; else if (e.key === 'ArrowUp') k = 'u'; else if (e.key === 'ArrowDown') k = 'd';
    else if (!typing) { const c = e.key.toLowerCase(); if (c === 'a') k = 'l'; else if (c === 'd') k = 'r'; else if (c === 'w') k = 'u'; else if (c === 's') k = 'd'; else if (e.key === ' ' || c === 'f') k = 'fire'; }
    if (!k) return;
    e.preventDefault();
    if (k === 'fire') { if (down && !e.repeat) { tk.shots++; tankSend(true, true); } return; }
    if (down) tk.keys.add(k); else tk.keys.delete(k);
    tankSend();
  }
  function tankStatus(g) {
    const t = g.tank;
    if (!t) return '';
    if (t.st === 'serve') return 'Get ready...';
    return 'Drive with arrows or WASD, fire with Space. First to 5.';
  }
  function startTank(state) {
    stopPong(); tk.keys.clear(); tk.mask = 0; tk.sent = -1; tk.shots = 0; tk.last = performance.now();
    game.tank = { ...state, at: performance.now(), disp: state.T.map((x) => x.slice()) };
    pg.keep = setInterval(() => { if (tankMask() !== 0) tankSend(true); }, 250);
    pg.raf = requestAnimationFrame(drawTank);
  }
  function onTankState(m) {
    if (!game || game.gid !== m.gid || game.type !== 'tank') return;
    const prev = game.tank, mine = game.you === 'R' ? 0 : 1;
    game.tank = { ...m, at: performance.now(), disp: prev && !m.reset ? prev.disp : m.T.map((x) => x.slice()) };
    if (m.reset) game.tank.disp = m.T.map((x) => x.slice());
    if (prev && m.B.length > prev.B.length) tone([140], 'square', 0.05);
    if (m.st === 'round' || m.st === 'win') {
      const dead = m.x || [0, 0], iDied = dead[mine], foeDied = dead[1 - mine];
      tone(iDied && !foeDied ? [200, 120] : [520, 700], 'sawtooth', 0.12);
      addGameLine(iDied && foeDied ? 'Both tanks were destroyed.' : foeDied ? 'You hit ' + game.opp.name + '!' : game.opp.name + ' hit you.', true);
      if (m.st === 'win') { game.over = true; game.status = 'win'; game.winner = m.by; drawTank(performance.now()); stopPong(); if (m.by === game.you) sfx.hi(); else sfx.bye(); }
      game.tank.banner = performance.now();
    }
    if (prev && prev.st !== m.st) renderGameUI(); else if (m.st === 'round') renderGameUI();
  }
  function drawTank(now) {
    const g = game; if (!g || g.type !== 'tank') { pg.raf = 0; return; }
    const cv = $('#pong'), c = cv.getContext('2d'), t = g.tank, cs = getComputedStyle(document.documentElement);
    const col = (v, d) => (cs.getPropertyValue(v).trim() || d);
    for (let i = 0; i < 2; i++) {
      const d = t.disp[i], s = t.T[i];
      d[0] += (s[0] - d[0]) * 0.55; d[1] += (s[1] - d[1]) * 0.55;
      let da = s[2] - d[2]; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; d[2] += da * 0.55; d[3] = s[3];
    }
    const grd = c.createLinearGradient(0, 0, 0, TKH); grd.addColorStop(0, col('--b2', '#2a6f77')); grd.addColorStop(1, col('--b3', '#1a4a52'));
    c.fillStyle = '#10201f'; c.fillRect(0, 0, TKW, TKH); c.globalAlpha = .85; c.fillStyle = grd; c.fillRect(0, 0, TKW, TKH); c.globalAlpha = 1;
    c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(0, 0, TKW, TKH);
    c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 1; c.beginPath(); for (let x = 20; x < TKW; x += 20) { c.moveTo(x, 0); c.lineTo(x, TKH); } for (let y = 20; y < TKH; y += 20) { c.moveTo(0, y); c.lineTo(TKW, y); } c.stroke();
    TKWALLS.forEach((w) => { c.fillStyle = 'rgba(255,255,255,.78)'; c.fillRect(w[0], w[1], w[2], w[3]); c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 2; c.strokeRect(w[0] + 1, w[1] + 1, w[2] - 2, w[3] - 2); });
    c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = 4; c.strokeRect(2, 2, TKW - 4, TKH - 4);
    c.fillStyle = '#fff'; t.B.forEach((b) => { c.beginPath(); c.arc(b[0], b[1], 3, 0, 7); c.fill(); });
    const mine = g.you === 'R' ? 0 : 1;
    for (let i = 0; i < 2; i++) {
      const d = t.disp[i]; c.save(); c.translate(d[0], d[1]); c.rotate(d[2]);
      if (!d[3]) { c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 3; c.beginPath(); c.moveTo(-9, -9); c.lineTo(9, 9); c.moveTo(9, -9); c.lineTo(-9, 9); c.stroke(); }
      else {
        c.fillStyle = '#222'; c.fillRect(-12, -10, 24, 5); c.fillRect(-12, 5, 24, 5);
        c.fillStyle = TKCOL[i]; c.fillRect(-10, -7, 20, 14);
        c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(-10, -7, 20, 4);
        c.fillStyle = TKCOL[i]; c.fillRect(2, -2.5, 15, 5); c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 1; c.strokeRect(2, -2.5, 15, 5);
        c.beginPath(); c.arc(0, 0, 5, 0, 7); c.fill(); c.stroke();
        if (i === mine) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.strokeRect(-13, -11, 26, 22); }
      }
      c.restore();
    }
    c.font = '700 22px "Plink Title", sans-serif'; c.textAlign = 'center';
    c.fillStyle = TKCOL[0]; c.fillText(String(t.s[0]), 40, 26); c.fillStyle = TKCOL[1]; c.fillText(String(t.s[1]), TKW - 40, 26);
    if (t.st === 'serve') { const left = Math.max(0, t.wait - (now - t.at)); c.fillStyle = '#fff'; c.font = '700 40px "Plink Title", sans-serif'; c.fillText(String(Math.ceil(left / 600)), TKW / 2, TKH / 2 + 14); }
    pg.raf = requestAnimationFrame(drawTank);
  }
  function onGameRematch(m) {
    if (!game || game.gid !== m.gid) return;
    game.rematchOpp = true; addGameLine(game.opp.name + ' wants a rematch.', true); renderGameUI();
  }
  function onGameChat(m) {
    if (!game || game.gid !== m.gid) return;
    addGameLine(m.text, false, m.name); sfx.recv(); window.plink.win('flash');
  }
  function onGameEnded(m) {
    if (!game || game.gid !== m.gid) return;
    stopPong(); game.ended = true; game.endNote = (m.name || 'Your opponent') + ' left the game.'; if (game.stake && !game.over) addGameLine('They left, so you win the wager!', true);
    addGameLine(game.endNote, true); renderBoard(false); renderGameUI(); sfx.bye();
  }
  function closeGameUI() { stopPong(); game = null; $('#gamepanel').hidden = true; invUI(); }
  function leaveGame() {
    if (!game) return;
    if (!game.ended) { sendJ({ t: 'game-leave', gid: game.gid }); if (!game.over) addSys('You left the game.'); }
    closeGameUI();
  }
  function gameConnectionLost() {
    if (invite) { invite = null; invUI(); }
    if (game && !game.ended) { stopPong(); game.ended = true; game.endNote = 'Connection lost.'; addGameLine('Connection lost, the game has ended.', true); renderBoard(false); renderGameUI(); }
  }
  function initGames() {
    buildBoard('connect4');
    document.addEventListener('keydown', (e) => { onPongKey(e, true); onTankKey(e, true); onBsKey(e); });
    document.addEventListener('keyup', (e) => { onPongKey(e, false); onTankKey(e, false); });
    window.addEventListener('blur', () => { pg.keys.clear(); pongSendDir(); tk.keys.clear(); tankSend(); });
    $('#bsrot').addEventListener('click', bsRotate); $('#bsrand').addEventListener('click', bsRandom); $('#bsready').addEventListener('click', bsReady);
    $('#board').addEventListener('mouseleave', () => { if (game && game.bs) { game.bs.hover = -1; renderBs(); } });
    $('#invaccept').addEventListener('click', () => { if (invite && invite.dir === 'in') { sendJ({ t: 'game-accept', gid: invite.gid }); $('#invaccept').disabled = true; } });
    $('#invno').addEventListener('click', () => {
      if (!invite) return;
      if (invite.dir === 'in') { sendJ({ t: 'game-decline', gid: invite.gid }); addSys('You declined the game invite.'); }
      else { if (!invite.gid) return; sendJ({ t: 'game-cancel', gid: invite.gid }); addSys('Game invite cancelled.'); }
      invite = null; invUI();
    });
    Array.from($('#rpspicks').children).forEach((b, i) => b.addEventListener('click', () => rpsPick(i)));
    $('#snakebtn').addEventListener('click', () => soloStart('snake')); $('#tetrisbtn').addEventListener('click', () => soloStart('tetris'));
    $('#soloback').addEventListener('click', soloStop); $('#solorestart').addEventListener('click', () => window.PlinkSolo.restart());
    $('#tabchat').addEventListener('click', () => setTab('chat')); $('#tabgames').addEventListener('click', () => setTab('games')); $('#tabpm').addEventListener('click', () => setTab('pm')); window.PlinkMon.init({ send: sendJ, store, tone, notify: pmNotify });
    $('#grematch').addEventListener('click', () => { if (!game || !game.over) return; game.rematchMe = true; sendJ({ t: 'game-rematch', gid: game.gid }); renderGameUI(); });
    $('#gleave').addEventListener('click', () => {
      if (!game) return;
      if (game.ended || game.over || Date.now() < leaveArm) { leaveArm = 0; leaveGame(); return; }
      leaveArm = Date.now() + 3000; $('#gleave').textContent = 'Sure? Click again'; setTimeout(() => { if (game) renderGameUI(); }, 3000);
    });
    $('#gchatform').addEventListener('submit', (e) => {
      e.preventDefault();
      const box = $('#gchattext'), t = box.value.trim(); if (!t || !game || game.ended) return;
      box.value = ''; sendJ({ t: 'game-chat', gid: game.gid, text: t }); addGameLine(t, false, 'You'); sfx.send();
    });
    [':)', ':D', ';)', ':P', '<3', 'gg', 'XD', 'oops'].forEach((e) => {
      const b = el('button', '', e); b.type = 'button'; b.setAttribute('aria-label', 'Insert ' + e);
      b.addEventListener('click', () => { const i = $('#gchattext'); i.value += e + ' '; i.focus(); }); $('#gemo').appendChild(b);
    });
  }

  // ---- nudge cooldown ----
  const NUDGE_COOLDOWN = 5000;
  let nudgeUntil = 0, nudgeTimer = null;
  function nudgeTick() {
    const left = Math.ceil((nudgeUntil - Date.now()) / 1000), b = $('#nudge');
    if (left > 0) { b.disabled = true; b.textContent = 'Nudge (' + left + ')'; }
    else { b.disabled = false; b.textContent = 'Nudge'; clearInterval(nudgeTimer); nudgeTimer = null; }
  }

  // ---- settings window ----
  // ---- pixel picture editor ----
  const blank = () => Array(PIC_N * PIC_N).fill('.');
  const pix = { cells: blank(), color: '3', erase: false, drawing: false };
  function pixDraw() {
    const N = PIC_N, S = 8, W = N * S, g = $('#pix').getContext('2d');
    for (let i = 0; i < N * N; i++) {
      const x = (i % N) * S, y = Math.floor(i / N) * S, ch = pix.cells[i];
      g.fillStyle = ch === '.' ? (((i % N) + Math.floor(i / N)) % 2 ? '#dfe4e8' : '#f6f8fa') : PAL[parseInt(ch, 16)];
      g.fillRect(x, y, S, S);
    }
    g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 1; g.beginPath();
    for (let k = 0; k <= N; k++) { g.moveTo(k * S + .5, 0); g.lineTo(k * S + .5, W); g.moveTo(0, k * S + .5); g.lineTo(W, k * S + .5); }
    g.stroke();
    paintPic($('#pixprev'), pix.cells.join(''));
  }
  function pixAt(e) {
    const r = $('#pix').getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * PIC_N), y = Math.floor((e.clientY - r.top) / r.height * PIC_N);
    return x < 0 || y < 0 || x >= PIC_N || y >= PIC_N ? -1 : y * PIC_N + x;
  }
  function pixPaint(e) {
    const i = pixAt(e); if (i < 0) return;
    const v = pix.erase ? '.' : pix.color;
    if (pix.cells[i] !== v) { pix.cells[i] = v; pixDraw(); }
  }
  function pixRandom() { // a mirrored pattern to start from
    const hex = '0123456789abcdef', c1 = hex[Math.floor(Math.random() * 16)], c2 = hex[Math.floor(Math.random() * 16)], out = blank(), B = 4, H = PIC_N / B; // mirrored pattern built from 4 x 4 blocks
    for (let by = 0; by < H; by++) for (let bx = 0; bx < H / 2; bx++) {
      const r = Math.random(), v = r < 0.45 ? c1 : r < 0.65 ? c2 : '.';
      for (let dy = 0; dy < B; dy++) for (let dx = 0; dx < B; dx++) { const y = by * B + dy, x = bx * B + dx; out[y * PIC_N + x] = v; out[y * PIC_N + PIC_N - 1 - x] = v; }
    }
    pix.cells = out; pixDraw();
  }
  function initPix() {
    const pal = $('#pixpal');
    PAL.forEach((col, i) => {
      const b = el('button', 'sw' + (i === 3 ? ' on' : '')); b.type = 'button'; b.style.background = col; b.setAttribute('aria-label', 'Colour ' + (i + 1));
      b.addEventListener('click', () => { pix.color = '0123456789abcdef'[i]; pix.erase = false; $('#pixerase').classList.remove('on'); pal.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
      pal.appendChild(b);
    });
    const cv = $('#pix');
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); pix.drawing = true; pixPaint(e); });
    cv.addEventListener('pointermove', (e) => { if (pix.drawing) pixPaint(e); });
    const end = () => { pix.drawing = false; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    $('#pixerase').addEventListener('click', function () { pix.erase = !pix.erase; this.classList.toggle('on', pix.erase); });
    $('#pixclear').addEventListener('click', () => { pix.cells = blank(); pixDraw(); });
    $('#pixrand').addEventListener('click', pixRandom);
    pixDraw();
  }

  let lastFocus = null, profTimer = null;
  const profMsg = (t) => { $('#profmsg').textContent = t; };
  function refreshSettings() {
    $('#micvol').value = settings.micVol; $('#micvolv').value = settings.micVol + '%';
    $('#theirvol').value = settings.theirVol; $('#theirvolv').value = settings.theirVol + '%';
    $('#optshake').checked = settings.shake; $('#optnsound').checked = settings.nudgeSound;
    $('#server').value = serverUrl;
    $('#setname').disabled = $('#setmood').disabled = $('#profsave').disabled = !joined;
    $('#setname').value = joined ? me.name : ''; $('#setmood').value = joined ? (me.mood || '') : '';
    $('#setbio').disabled = !joined; $('#setbio').value = joined ? (me.bio || '') : '';
    $('#pixwrap').inert = !joined;
    pix.cells = blank();
    if (joined && hasPic(me.pic)) { // older 10 x 10 pictures are stretched up to 32 x 32
      const old = me.pic.length === 100;
      for (let y = 0; y < PIC_N; y++) for (let x = 0; x < PIC_N; x++) pix.cells[y * PIC_N + x] = old ? me.pic[Math.floor(y * 10 / PIC_N) * 10 + Math.floor(x * 10 / PIC_N)] : me.pic[y * PIC_N + x];
    }
    pixDraw();
    profMsg(joined ? '' : 'Sign in first to change your name and status message.');
  }
  function openSettings() {
    lastFocus = document.activeElement; refreshSettings();
    $('#settings').hidden = false; $('#app').inert = true; $('#setclose').focus();
  }
  function closeSettings() {
    $('#settings').hidden = true; $('#app').inert = false;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function onProfileResult(m) {
    clearTimeout(profTimer);
    if (m.ok) {
      me = m.you; users = users.map((u) => (u.id === me.id ? me : u));
      $('#myname').textContent = me.name; $('#mymood').textContent = me.mood || '';
      if (loginInfo) loginInfo = { ...loginInfo, name: me.name, mood: me.mood, pic: me.pic || '', bio: me.bio || '' };
      myProfile.pic = me.pic || ''; myProfile.bio = me.bio || '';
      store.set('plinkroom-profile', JSON.stringify(myProfile));
      store.set('plinkroom-name', me.name);
      renderBuddies(); profMsg('Saved.');
    } else profMsg(m.reason === 'taken' ? 'That name is already taken.' : 'Please enter a name.');
  }
  function initSettings() {
    $('#theme').addEventListener('change', function () { setTheme(this.value); });
    initPix();
    $('#gear').addEventListener('click', openSettings);
    $('#signset').addEventListener('click', openSettings);
    $('#setclose').addEventListener('click', closeSettings);
    $('#settings').addEventListener('mousedown', (e) => { if (e.target === $('#settings')) closeSettings(); });
    $('#micvol').addEventListener('input', function () {
      settings.micVol = +this.value; $('#micvolv').value = this.value + '%'; saveSettings();
      if (call && call.mic && call.mic.gain) call.mic.gain.gain.value = settings.micVol / 100;
    });
    $('#theirvol').addEventListener('input', function () {
      settings.theirVol = +this.value; $('#theirvolv').value = this.value + '%'; saveSettings();
      if (call && call.sink) call.sink.gain.gain.value = settings.theirVol / 100;
      else if ($('#remote').srcObject && !$('#remote').muted) $('#remote').volume = Math.min(1, settings.theirVol / 100);
    });
    $('#optshake').addEventListener('change', function () { settings.shake = this.checked; saveSettings(); });
    $('#optnsound').addEventListener('change', function () { settings.nudgeSound = this.checked; saveSettings(); });
    $('#profsave').addEventListener('click', () => {
      if (!joined) return;
      const name = $('#setname').value.trim(), mood = $('#setmood').value.trim();
      if (!name) { profMsg('Please enter a name.'); return; }
      const bio = $('#setbio').value.trim(), pic = pix.cells.every((c) => c === '.') ? '' : pix.cells.join('');
      if (name === me.name && mood === (me.mood || '') && bio === (me.bio || '') && pic === (me.pic || '')) { profMsg('Nothing changed.'); return; }
      profMsg('Saving...'); sendJ({ t: 'profile', name, mood, pic, bio });
      clearTimeout(profTimer);
      profTimer = setTimeout(() => profMsg('No answer from the server. It may need updating to the newest version.'), 4000);
    });
    $('#serversave').addEventListener('click', () => {
      const v = $('#server').value.trim(), note = $('#servmsg');
      if (!/^wss?:\/\//.test(v)) { note.textContent = 'The address must start with wss:// or ws://'; return; }
      serverUrl = v; store.set('plinkroom-server', v);
      note.textContent = joined ? 'Saved. Used the next time you sign in or reconnect.' : 'Saved.';
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#settings').hidden) closeSettings(); else if (e.key === 'Escape' && !$('#pcard').hidden) closeCard(); });
    $('#pcard').addEventListener('mousedown', (e) => { if (e.target === $('#pcard')) closeCard(); });
    $('#me').addEventListener('click', () => { if (me) openCard(me.id); });
  }

  // ---- actions ----
  let typingTimer = null, isTyping = false;
  function onInput() {
    if (!isTyping) { isTyping = true; sendJ({ t: 'typing', on: true }); }
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => { isTyping = false; sendJ({ t: 'typing', on: false }); }, 2000);
  }

  // ---- attachments ----
  const MAX_RAW = 900 * 1024;
  function readURL(file) { return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); }); }
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    let q = 0.8, out = c.toDataURL('image/jpeg', q);
    while (out.length > 1300000 && q > 0.3) { q -= 0.15; out = c.toDataURL('image/jpeg', q); }
    return out;
  }
  async function attach(file) {
    if (!file) return;
    const vid = /^video\/(mp4|webm)$/.test(file.type), img = /^image\/(png|jpeg|gif|webp)$/.test(file.type);
    if (!vid && !img) { addSys('Supported files: png, jpg, gif, webp, mp4, webm.'); return; }
    try {
      let src;
      if (vid || file.type === 'image/gif') {
        if (file.size > MAX_RAW) { addSys('That file is over 900 KB, too big to send. Paste a link to it instead and it will embed.'); return; }
        src = await readURL(file);
      } else src = await shrink(file);
      const media = { kind: vid ? 'video' : 'image', src };
      sendMsg('', media); sfx.send();
    } catch { addSys('Could not read that file.'); }
  }

  // ---- drawing pad ----
  const COLORS = ['#000000', '#e23a22', '#ff9a1f', '#f5d000', '#22b45a', '#1a8fe0', '#7a3fd0', '#ff6fb0', '#8a5a2b', '#ffffff'];
  const pad = { color: '#000000', erasing: false, fill: false, undo: [], drawing: false, last: null };
  function padCtx() { return $('#pad').getContext('2d'); }
  function padClear() { const c = padCtx(); c.fillStyle = '#fff'; c.fillRect(0, 0, 480, 320); }
  function padSnap() { pad.undo.push(padCtx().getImageData(0, 0, 480, 320)); if (pad.undo.length > 25) pad.undo.shift(); }
  function padPos(e) { const r = $('#pad').getBoundingClientRect(); return { x: (e.clientX - r.left) * 480 / r.width, y: (e.clientY - r.top) * 320 / r.height }; }
  function padLine(a, b) {
    const c = padCtx(); c.strokeStyle = pad.erasing ? '#fff' : pad.color; c.lineWidth = +$('#brush').value * (pad.erasing ? 1.6 : 1);
    c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x + 0.01, b.y); c.stroke();
  }
  function hexRGB(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  function floodFill(px, py, color) {
    const W = 480, H = 320, c = padCtx(), img = c.getImageData(0, 0, W, H), d = img.data;
    const x = Math.floor(px), y = Math.floor(py);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i0 = (y * W + x) * 4, tr = d[i0], tg = d[i0 + 1], tb = d[i0 + 2];
    const [fr, fg, fb] = hexRGB(color);
    if (Math.abs(tr - fr) + Math.abs(tg - fg) + Math.abs(tb - fb) < 6) return;
    const TOL = 100; // a little slack so the soft edges of lines get filled too
    const match = (i) => Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) <= TOL;
    const seen = new Uint8Array(W * H), stack = [[x, y]];
    while (stack.length) {
      const [sx, sy] = stack.pop();
      let xl = sx;
      while (xl >= 0 && !seen[sy * W + xl] && match((sy * W + xl) * 4)) xl--;
      xl++;
      let up = false, down = false;
      for (let xx = xl; xx < W && !seen[sy * W + xx] && match((sy * W + xx) * 4); xx++) {
        const p = sy * W + xx; seen[p] = 1;
        d[p * 4] = fr; d[p * 4 + 1] = fg; d[p * 4 + 2] = fb; d[p * 4 + 3] = 255;
        if (sy > 0) { const m = !seen[p - W] && match((p - W) * 4); if (m && !up) { stack.push([xx, sy - 1]); up = true; } else if (!m) up = false; }
        if (sy < H - 1) { const m = !seen[p + W] && match((p + W) * 4); if (m && !down) { stack.push([xx, sy + 1]); down = true; } else if (!m) down = false; }
      }
    }
    c.putImageData(img, 0, 0);
  }
  function openPad() { padClear(); pad.undo = []; $('#draw').hidden = false; }
  function closePad() { $('#draw').hidden = true; }
  function sendDrawing() {
    const cv = $('#pad');
    let src = cv.toDataURL('image/png');
    if (src.length > 1300000) src = cv.toDataURL('image/jpeg', 0.8);
    const media = { kind: 'image', src };
    sendMsg('', media); sfx.send();
    closePad();
  }
  function initPad() {
    const sw = $('#swatches');
    COLORS.forEach((col, i) => {
      const b = el('button', 'sw' + (i === 0 ? ' on' : '')); b.type = 'button'; b.style.background = col; b.setAttribute('aria-label', 'Colour ' + col);
      b.addEventListener('click', () => { pad.color = col; pad.erasing = false; $('#eraser').classList.remove('on'); sw.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
      sw.appendChild(b);
    });
    const cv = $('#pad');
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); if (pad.fill) { padSnap(); const q = padPos(e); floodFill(q.x, q.y, pad.color); return; } cv.setPointerCapture(e.pointerId); padSnap(); pad.drawing = true; pad.last = padPos(e); padLine(pad.last, pad.last); });
    cv.addEventListener('pointermove', (e) => { if (!pad.drawing) return; const p = padPos(e); padLine(pad.last, p); pad.last = p; });
    const end = () => { pad.drawing = false; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    const setFill = (on) => { pad.fill = on; $('#fillbtn').classList.toggle('on', on); cv.classList.toggle('fillmode', on); };
    $('#eraser').addEventListener('click', function () { pad.erasing = !pad.erasing; this.classList.toggle('on', pad.erasing); if (pad.erasing) setFill(false); });
    $('#fillbtn').addEventListener('click', () => { setFill(!pad.fill); if (pad.fill) { pad.erasing = false; $('#eraser').classList.remove('on'); } });
    $('#undo').addEventListener('click', () => { const s = pad.undo.pop(); if (s) padCtx().putImageData(s, 0, 0); });
    $('#clear').addEventListener('click', () => { padSnap(); padClear(); });
    $('#drawbtn').addEventListener('click', openPad);
    $('#drawcancel').addEventListener('click', closePad);
    $('#drawsend').addEventListener('click', sendDrawing);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#draw').hidden) closePad(); });
  }
  function send(e) {
    if (e) e.preventDefault();
    const box = $('#text'), t = box.value.trim(); if (!t) return;
    box.value = '';
    sendMsg(t); sfx.send();
    clearTimeout(typingTimer); isTyping = false; sendJ({ t: 'typing', on: false });
  }
  function signIn(e) {
    e.preventDefault();
    $('#signerr').textContent = '';
    const url = serverUrl;
    if (!/^wss?:\/\//.test(url)) { $('#signerr').textContent = 'The server address must start with wss:// or ws://. Fix it in Settings.'; return; }
    const name = $('#name').value.trim(); store.set('plinkroom-name', name);
    loginInfo = { name, mood: $('#mood').value.trim(), status: $('#status').value, pic: myProfile.pic, bio: myProfile.bio, ver: appVersion };
    $('#signin button.go').disabled = true;
    connect(url);
  }

  async function boot() {
    $('#signin').addEventListener('submit', signIn);
    $('#compose').addEventListener('submit', send);
    $('#text').addEventListener('input', onInput);
    $('#text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    initPad();
    initCalls();
    initSettings();
    initGames();
    initPlayer();
    $('#doombtn').addEventListener('click', () => { if (window.plink && window.plink.openDoom) window.plink.openDoom(); });
    $('#replyx').addEventListener('click', clearReply);
    $('#attach').addEventListener('click', () => $('#file').click());
    $('#file').addEventListener('change', function () { const f = this.files[0]; this.value = ''; attach(f); });
    $('#nudge').addEventListener('click', () => {
      if (Date.now() < nudgeUntil) return;
      nudgeUntil = Date.now() + NUDGE_COOLDOWN; nudgeTick(); nudgeTimer = setInterval(nudgeTick, 250);
      sendJ({ t: 'nudge' }); addSys('You sent a nudge!'); shake(); sfx.nudge();
    });
    $('#mystatus').addEventListener('change', function () { sendJ({ t: 'status', status: this.value, mood: me.mood }); me.status = this.value; users = users.map((u) => (u.id === me.id ? { ...u, status: this.value } : u)); renderBuddies(); });
    $('#snd').addEventListener('change', function () { soundOn = this.checked; });
    $('#wmin').onclick = () => window.plink.win('min');
    $('#wmax').onclick = () => window.plink.win('max');
    $('#wclose').onclick = () => { closing = true; window.plink.win('close'); };
    [':)', ':D', ';)', ':P', '<3', '(y)', 'XD', 'brb'].forEach((s) => {
      const b = el('button', '', s); b.type = 'button'; b.setAttribute('aria-label', 'Insert ' + s);
      b.addEventListener('click', () => { const t = $('#text'); t.value += s + ' '; t.focus(); }); $('#emo').appendChild(b);
    });
    setTheme(store.get('plinkroom-theme', 'aqua'));
    $('#name').value = store.get('plinkroom-name', '');
    try { const v = await window.plink.version(); $('#title').textContent = 'Plinkroom ' + v; $('#setver').textContent = 'Version ' + v; appVersion = String(v); } catch {}
    window.plink.onUpdate((v) => { $('#upd').hidden = false; $('#upd').textContent = 'Update ' + v + ' ready: restart'; });
    $('#upd').addEventListener('click', () => window.plink.installUpdate());
    window.plink.onUpdateStatus((t) => { $('#updstatus').textContent = t; });
    $('#chk').addEventListener('click', () => { $('#updstatus').textContent = 'Checking...'; window.plink.checkUpdate(); });
    let cfg = {}; try { cfg = await window.plink.config(); } catch {}
    serverUrl = store.get('plinkroom-server', cfg.serverUrl || 'ws://localhost:8080');
    $('#server').value = serverUrl;
  }
  boot();
})();
