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
    try { window.plink.setNativeTheme(t === 'obsidian' ? 'dark' : 'light'); } catch {}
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
      c.appendChild(t);
      if (me && u.id !== me.id) {
        const b = el('button', 'callbtn', 'Call'); b.type = 'button'; b.disabled = !!call; b.setAttribute('aria-label', 'Call ' + u.name);
        b.addEventListener('click', () => startCall(u)); c.appendChild(b);
      }
      box.appendChild(c);
    });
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
      setConn('Disconnected. Reconnecting...');
      users = []; renderBuddies();
      retryTimer = setTimeout(() => connect(serverUrl), Math.min(15000, 1000 * 2 ** retry++));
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
    else if (m.t === 'call-offer') onOffer(m);
    else if (m.t === 'call-answer') onAnswer(m);
    else if (m.t === 'call-decline') onDecline(m);
    else if (m.t === 'call-end') onRemoteEnd(m);
    else if (m.t === 'left') { if (call && call.peer.id === m.id) endCall(m.name + ' left, call ended.', false); }
    if (m.t === 'left') { users = users.filter((u) => u.id !== m.id); delete typers[m.id]; renderBuddies(); renderTyping(); addSys(m.name + ' signed out.'); sfx.bye(); }
    else if (m.t === 'update') { users = users.map((u) => (u.id === m.user.id ? m.user : u)); renderBuddies(); if (m.oldName && m.oldName !== m.user.name) addSys(m.oldName + ' is now ' + m.user.name + '.'); }
    else if (m.t === 'profile-result') onProfileResult(m);
    else if (m.t === 'chat') { delete typers[m.id]; renderTyping(); addMsg(false, m.name, m.text, m.media); sfx.recv(); window.plink.win('flash'); }
    else if (m.t === 'nudge') { addSys(m.name + ' sent you a nudge!'); shake(); sfx.nudge(); }
    else if (m.t === 'typing') { if (m.on) typers[m.id] = m.name; else delete typers[m.id]; renderTyping(); }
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

  // ---- nudge cooldown ----
  const NUDGE_COOLDOWN = 5000;
  let nudgeUntil = 0, nudgeTimer = null;
  function nudgeTick() {
    const left = Math.ceil((nudgeUntil - Date.now()) / 1000), b = $('#nudge');
    if (left > 0) { b.disabled = true; b.textContent = 'Nudge (' + left + ')'; }
    else { b.disabled = false; b.textContent = 'Nudge'; clearInterval(nudgeTimer); nudgeTimer = null; }
  }

  // ---- settings window ----
  let lastFocus = null, profTimer = null;
  const profMsg = (t) => { $('#profmsg').textContent = t; };
  function refreshSettings() {
    $('#micvol').value = settings.micVol; $('#micvolv').value = settings.micVol + '%';
    $('#theirvol').value = settings.theirVol; $('#theirvolv').value = settings.theirVol + '%';
    $('#optshake').checked = settings.shake; $('#optnsound').checked = settings.nudgeSound;
    $('#server').value = serverUrl;
    $('#setname').disabled = $('#setmood').disabled = $('#profsave').disabled = !joined;
    $('#setname').value = joined ? me.name : ''; $('#setmood').value = joined ? (me.mood || '') : '';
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
      if (loginInfo) loginInfo = { ...loginInfo, name: me.name, mood: me.mood };
      store.set('plinkroom-name', me.name);
      renderBuddies(); profMsg('Saved.');
    } else profMsg(m.reason === 'taken' ? 'That name is already taken.' : 'Please enter a name.');
  }
  function initSettings() {
    $('#theme').addEventListener('change', function () { setTheme(this.value); });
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
      if (name === me.name && mood === (me.mood || '')) { profMsg('Nothing changed.'); return; }
      profMsg('Saving...'); sendJ({ t: 'profile', name, mood });
      clearTimeout(profTimer);
      profTimer = setTimeout(() => profMsg('No answer from the server. It may need updating to the newest version.'), 4000);
    });
    $('#serversave').addEventListener('click', () => {
      const v = $('#server').value.trim(), note = $('#servmsg');
      if (!/^wss?:\/\//.test(v)) { note.textContent = 'The address must start with wss:// or ws://'; return; }
      serverUrl = v; store.set('plinkroom-server', v);
      note.textContent = joined ? 'Saved. Used the next time you sign in or reconnect.' : 'Saved.';
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#settings').hidden) closeSettings(); });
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
    addMsg(true, me.name, t); sfx.send();
    sendJ({ t: 'chat', text: t });
    clearTimeout(typingTimer); isTyping = false; sendJ({ t: 'typing', on: false });
  }
  function signIn(e) {
    e.preventDefault();
    $('#signerr').textContent = '';
    const url = serverUrl;
    if (!/^wss?:\/\//.test(url)) { $('#signerr').textContent = 'The server address must start with wss:// or ws://. Fix it in Settings.'; return; }
    const name = $('#name').value.trim(); store.set('plinkroom-name', name);
    loginInfo = { name, mood: $('#mood').value.trim(), status: $('#status').value };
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
    try { const v = await window.plink.version(); $('#title').textContent = 'Plinkroom ' + v; $('#setver').textContent = 'Version ' + v; } catch {}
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
