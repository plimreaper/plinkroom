(function () {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const store = { get(k, d) { try { return localStorage.getItem(k) || d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

  let me = null, ws = null, users = [], typers = {}, soundOn = true, ac = null, retry = 0, retryTimer = null, joined = false, loginInfo = null, closing = false;

  // ---- sounds (generated, no files) ----
  function tone(notes, type, gain) {
    if (!soundOn) return;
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
  const sfx = { send: () => tone([880, 1320]), recv: () => tone([660, 990]), nudge: () => tone([300, 200, 300, 200, 300], 'square', 0.08), hi: () => tone([523, 659, 784, 1047]), bye: () => tone([784, 523]) };

  // ---- theme ----
  function setTheme(t) {
    if (!window.PlinkThemes.includes(t)) t = 'aqua';
    document.documentElement.setAttribute('data-theme', t);
    $('#art').innerHTML = window.PlinkArt[t]();
    $('#theme').value = t; store.set('plinkroom-theme', t);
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
  function addMsg(own, name, text, media) {
    const m = el('div', 'msg' + (own ? ' me' : ''));
    if (!own) m.appendChild(el('div', 'n', name));
    var b = el('div', ''); rich(b, text); var mm = mediaEl(media); if (mm) { mm.addEventListener('load', scrollDown); mm.addEventListener('loadedmetadata', scrollDown); b.appendChild(mm); }
    m.appendChild(b);
    $('#msgs').appendChild(m); scrollDown();
  }
  function addSys(text) { $('#msgs').appendChild(el('div', 'sys', text)); scrollDown(); }
  function renderBuddies() {
    const box = $('#buddies'); box.textContent = '';
    box.appendChild(el('h3', '', 'Online (' + users.length + ')'));
    users.forEach((u) => {
      const c = el('div', 'chip');
      c.appendChild(el('span', 'dot ' + (['online', 'away', 'busy'].includes(u.status) ? u.status : 'online')));
      const t = el('div'); t.appendChild(el('b', '', u.name + (me && u.id === me.id ? ' (you)' : '')));
      t.appendChild(el('span', 'm', u.mood || ''));
      c.appendChild(t); box.appendChild(c);
    });
  }
  function renderTyping() {
    const n = Object.values(typers);
    $('#typing').textContent = n.length ? n.slice(0, 3).join(', ') + (n.length > 1 ? ' are typing...' : ' is typing...') : '';
  }
  function shake() {
    const a = $('#app'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake');
    window.plink.shake(); window.plink.win('flash');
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
        $('#signerr').textContent = opened ? 'Could not sign in.' : 'Could not reach the server. If it was asleep, wait a minute and try again.';
        $('#signin button.go').disabled = false; return;
      }
      setConn('Disconnected. Reconnecting...');
      users = []; renderBuddies();
      retryTimer = setTimeout(() => connect(url), Math.min(15000, 1000 * 2 ** retry++));
    };
    ws.onerror = () => {};
  }

  function handle(m) {
    if (m.t === 'welcome') {
      const first = !joined;
      me = m.you; users = m.users; joined = true; setConn('');
      $('#signin').hidden = true; $('#chat').hidden = false;
      $('#myname').textContent = me.name; $('#mymood').textContent = me.mood || '';
      $('#mystatus').value = me.status;
      if (first) {
        addSys('You are now in The Lounge.');
        m.history.forEach((h) => addMsg(false, h.name, h.text));
        sfx.hi();
      } else addSys('Reconnected.');
      renderBuddies();
    } else if (m.t === 'joined') { users.push(m.user); renderBuddies(); addSys(m.user.name + ' signed in.'); sfx.hi(); }
    else if (m.t === 'left') { users = users.filter((u) => u.id !== m.id); delete typers[m.id]; renderBuddies(); renderTyping(); addSys(m.name + ' signed out.'); sfx.bye(); }
    else if (m.t === 'update') { users = users.map((u) => (u.id === m.user.id ? m.user : u)); renderBuddies(); }
    else if (m.t === 'chat') { delete typers[m.id]; renderTyping(); addMsg(false, m.name, m.text, m.media); sfx.recv(); window.plink.win('flash'); }
    else if (m.t === 'nudge') { addSys(m.name + ' sent you a nudge!'); shake(); sfx.nudge(); }
    else if (m.t === 'typing') { if (m.on) typers[m.id] = m.name; else delete typers[m.id]; renderTyping(); }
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
      addMsg(true, me.name, '', media); sfx.send();
      sendJ({ t: 'chat', text: '', media });
    } catch { addSys('Could not read that file.'); }
  }

  // ---- drawing pad ----
  const COLORS = ['#000000', '#e23a22', '#ff9a1f', '#f5d000', '#22b45a', '#1a8fe0', '#7a3fd0', '#ff6fb0', '#8a5a2b', '#ffffff'];
  const pad = { color: '#000000', erasing: false, undo: [], drawing: false, last: null };
  function padCtx() { return $('#pad').getContext('2d'); }
  function padClear() { const c = padCtx(); c.fillStyle = '#fff'; c.fillRect(0, 0, 480, 320); }
  function padSnap() { pad.undo.push(padCtx().getImageData(0, 0, 480, 320)); if (pad.undo.length > 25) pad.undo.shift(); }
  function padPos(e) { const r = $('#pad').getBoundingClientRect(); return { x: (e.clientX - r.left) * 480 / r.width, y: (e.clientY - r.top) * 320 / r.height }; }
  function padLine(a, b) {
    const c = padCtx(); c.strokeStyle = pad.erasing ? '#fff' : pad.color; c.lineWidth = +$('#brush').value * (pad.erasing ? 1.6 : 1);
    c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x + 0.01, b.y); c.stroke();
  }
  function openPad() { padClear(); pad.undo = []; $('#draw').hidden = false; }
  function closePad() { $('#draw').hidden = true; }
  function sendDrawing() {
    const cv = $('#pad');
    let src = cv.toDataURL('image/png');
    if (src.length > 1300000) src = cv.toDataURL('image/jpeg', 0.8);
    const media = { kind: 'image', src };
    addMsg(true, me.name, '', media); sfx.send();
    sendJ({ t: 'chat', text: '', media });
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
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); padSnap(); pad.drawing = true; pad.last = padPos(e); padLine(pad.last, pad.last); });
    cv.addEventListener('pointermove', (e) => { if (!pad.drawing) return; const p = padPos(e); padLine(pad.last, p); pad.last = p; });
    const end = () => { pad.drawing = false; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    $('#eraser').addEventListener('click', function () { pad.erasing = !pad.erasing; this.classList.toggle('on', pad.erasing); });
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
    addMsg(true, me.name, t); sfx.send();
    sendJ({ t: 'chat', text: t });
    clearTimeout(typingTimer); isTyping = false; sendJ({ t: 'typing', on: false });
  }
  function signIn(e) {
    e.preventDefault();
    $('#signerr').textContent = '';
    let url = $('#server').value.trim();
    if (!/^wss?:\/\//.test(url)) { $('#signerr').textContent = 'Server address must start with wss:// or ws://'; return; }
    store.set('plinkroom-server', url);
    const name = $('#name').value.trim(); store.set('plinkroom-name', name);
    loginInfo = { name, mood: $('#mood').value.trim(), status: $('#status').value };
    $('#signin button.go').disabled = true;
    connect(url);
  }

  async function boot() {
    $('#theme').addEventListener('change', function () { setTheme(this.value); });
    $('#signin').addEventListener('submit', signIn);
    $('#compose').addEventListener('submit', send);
    $('#text').addEventListener('input', onInput);
    $('#text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    initPad();
    $('#attach').addEventListener('click', () => $('#file').click());
    $('#file').addEventListener('change', function () { const f = this.files[0]; this.value = ''; attach(f); });
    $('#nudge').addEventListener('click', () => { sendJ({ t: 'nudge' }); addSys('You sent a nudge!'); shake(); sfx.nudge(); });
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
    try { const v = await window.plink.version(); $('#title').textContent = 'Plinkroom ' + v; } catch {}
    window.plink.onUpdate((v) => { $('#upd').hidden = false; $('#upd').textContent = 'Update ' + v + ' ready: restart'; });
    $('#upd').addEventListener('click', () => window.plink.installUpdate());
    window.plink.onUpdateStatus((t) => { $('#updstatus').textContent = t; });
    $('#chk').addEventListener('click', () => { $('#updstatus').textContent = 'Checking...'; window.plink.checkUpdate(); });
    let cfg = {}; try { cfg = await window.plink.config(); } catch {}
    $('#server').value = store.get('plinkroom-server', cfg.serverUrl || 'ws://localhost:8080');
  }
  boot();
})();
