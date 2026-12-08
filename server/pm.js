// Plinkermon on the server: packs, selling, teams, battles, trading, plinks from games and wagers.
// The server decides everything (which card you get, how much damage a move does, whether a trade is fair).
const crypto = require('crypto');
const { CREATURES } = require('./pmdata');
const B = require('./pmbattle');

const C = {
  packSize: 2, welcomeSize: 3, buyMax: 2, price: Number(process.env.PM_PRICE) || 100, hunterPrice: Number(process.env.PM_HUNTER_PRICE) || 300,
  shiny: 0.05, hunterShiny: 0.15,
  weights: { common: 65, uncommon: 22, rare: 8 },
  sell: { common: 10, uncommon: 25, rare: 60, shiny: 150 },
  winPlinks: 20, lossPlinks: 5, dailyCap: 200, pairMax: Number(process.env.PM_PAIR_MAX) || 3,
  stakeMax: 500, turnMs: Number(process.env.PM_TURN_MS) || 45000, forcedMs: Number(process.env.PM_FORCED_MS) || 30000, inviteMs: 45000,
  tradeMax: 3,
};
const BY_N = new Map(CREATURES.map((c) => [c.n, c]));
const RARITIES = ['common', 'uncommon', 'rare'];
const today = () => new Date().toISOString().slice(0, 10);
const rnd = () => crypto.randomInt(0, 1 << 30) / (1 << 30); // proper randomness for what people win

function rollCard(shinyChance) {
  const total = RARITIES.reduce((s, r) => s + C.weights[r], 0);
  let x = rnd() * total, rar = 'common';
  for (const r of RARITIES) { if (x < C.weights[r]) { rar = r; break; } x -= C.weights[r]; }
  const pool = CREATURES.filter((c) => c.rar === rar);
  return { sp: pool[Math.floor(rnd() * pool.length)].n, sh: rnd() < shinyChance };
}
const sellPrice = (card) => (card.shiny ? C.sell.shiny : C.sell[BY_N.get(card.species).rar]);

function createPm({ getAccounts, users, byId, send, gameBusy }) {
  const busy = new Set();            // chat ids that are in a battle, trade or waiting on an invite
  const challenges = new Map();      // cid -> {cid, from, to, stake, timer}
  const battles = new Map();         // bid -> battle
  const trades = new Map();          // tid -> trade
  const inBattle = new Map(), inTrade = new Map(); // chat id -> battle / trade
  let nextId = 1, pushTimer = null;
  const pm = () => { const a = getAccounts(); return a ? a.pm : null; };
  const accOf = (ws) => ws.acct || null;
  const wsOf = (id) => { const x = byId(id); return x ? x.ws : null; };
  const isBusy = (id) => busy.has(id) || gameBusy(id);

  // ---------------- who is online with an account ----------------
  function pushOnline() {
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      const list = [];
      for (const [ws, u] of users) if (ws.acct) list.push({ id: u.id, name: ws.acct.name, busy: isBusy(u.id) });
      for (const [ws] of users) if (ws.acct) send(ws, { t: 'pm-online', list });
    }, 250);
  }
  const setBusy = (id, on) => { if (on) busy.add(id); else busy.delete(id); pushOnline(); };

  async function stateFor(ws) {
    const a = accOf(ws); const store = pm(); if (!a || !store) return null;
    const s = await store.state(a.id, today());
    if (s) a.plinks = s.plinks;
    return s;
  }
  async function sendState(ws, extra) { const s = await stateFor(ws); if (s) send(ws, { t: 'pm-state', ...s, ...(extra || {}), cfg: { price: C.price, hunterPrice: C.hunterPrice, buyMax: C.buyMax, sell: C.sell, cap: C.dailyCap, win: C.winPlinks, loss: C.lossPlinks, packSize: C.packSize, welcomeSize: C.welcomeSize, stakeMax: C.stakeMax } }); }

  // ---------------- plinks from games and wagers ----------------
  async function earn(accA, accB, aAmt, bAmt) {
    return pm().earnPair(accA, aAmt, accB, bAmt, { day: today(), cap: C.dailyCap, pairMax: C.pairMax });
  }
  async function tell(chatId, o) {
    const ws = wsOf(chatId); if (!ws) return;
    if (ws.acct && typeof o.plinks === 'number') ws.acct.plinks = o.plinks;
    send(ws, { t: 'pm-plinks', ...o });
  }
  // g: a finished (or abandoned) game. Both sides need accounts to earn or wager.
  async function settle(g, forfeitId) {
    if (g.paid) return; g.paid = true;
    const store = pm(); if (!store || !g.acct || !g.acct.R || !g.acct.Y) return;
    try {
      const ids = { R: g.ids.R, Y: g.ids.Y }, acc = g.acct;
      let w = g.winner; // 'R' | 'Y' | null
      if (forfeitId) w = forfeitId === ids.R ? 'Y' : 'R';
      if (g.stake > 0) {
        if (w) { await store.pay(acc[w], g.stake * 2); } else { await store.pay(acc.R, g.stake); await store.pay(acc.Y, g.stake); }
        for (const c of ['R', 'Y']) {
          const p = await store.plinks(acc[c]);
          await tell(ids[c], { plinks: p, delta: w ? (w === c ? g.stake : -g.stake) : 0, why: w ? (w === c ? 'wager-win' : 'wager-loss') : 'wager-draw' });
        }
        return;
      }
      if (forfeitId) return; // walking away from a game earns nobody anything
      const aAmt = w ? (w === 'R' ? C.winPlinks : C.lossPlinks) : C.lossPlinks, bAmt = w ? (w === 'Y' ? C.winPlinks : C.lossPlinks) : C.lossPlinks;
      const r = await earn(acc.R, acc.Y, aAmt, bAmt);
      for (const [c, got] of [['R', r.a], ['Y', r.b]]) {
        const p = await store.plinks(acc[c]);
        await tell(ids[c], { plinks: p, delta: got, why: r.limited ? 'limit-pair' : got < (c === 'R' ? aAmt : bAmt) ? 'limit-day' : w ? (w === c ? 'win' : 'loss') : 'draw' });
      }
    } catch (e) { console.log('plink payout error: ' + e.message); }
  }
  // take both stakes before a game starts. true when both could pay.
  async function escrow(g) {
    const store = pm(); if (!store || !g.acct.R || !g.acct.Y) return false;
    try { return await store.escrow(g.acct.R, g.acct.Y, g.stake); } catch (e) { console.log('escrow error: ' + e.message); return false; }
  }
  async function canStake(accA, accB, stake) {
    const store = pm(); if (!store) return 'unavailable';
    if ((await store.plinks(accA)) < stake) return 'selfpoor';
    if ((await store.plinks(accB)) < stake) return 'theirpoor';
    return 'ok';
  }

  // ---------------- challenges and battles ----------------
  const cleanStake = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? Math.min(n, C.stakeMax) : 0; };
  function dropChallenge(c, reason, who) {
    clearTimeout(c.timer); challenges.delete(c.cid); setBusy(c.from, false); setBusy(c.to, false);
    for (const id of [c.from, c.to]) { const ws = wsOf(id); if (ws) send(ws, { t: 'pm-challenge-end', cid: c.cid, reason, who: who || '' }); }
  }
  async function challenge(ws, u, m) {
    const a = accOf(ws), store = pm(); if (!a || !store) return;
    const fail = (reason) => send(ws, { t: 'pm-challenge-end', cid: 0, reason });
    const target = byId(m.to);
    if (!target || !target.ws.acct || target.u.id === u.id || target.ws.acct.id === a.id) return fail('offline');
    if (isBusy(u.id)) return fail('selfbusy');
    if (isBusy(target.u.id)) return fail('busy');
    const stake = cleanStake(m.stake);
    if ((await store.teamCards(a.id)).length !== 3) return fail('noteam');
    if (stake) { const ok = await canStake(a.id, target.ws.acct.id, stake); if (ok !== 'ok') return fail(ok); }
    if (isBusy(u.id) || isBusy(target.u.id)) return fail('busy');
    const c = { cid: nextId++, from: u.id, to: target.u.id, stake, timer: null };
    c.timer = setTimeout(() => { if (challenges.has(c.cid)) dropChallenge(c, 'expired'); }, C.inviteMs);
    challenges.set(c.cid, c); setBusy(c.from, true); setBusy(c.to, true);
    send(ws, { t: 'pm-challenge-sent', cid: c.cid, to: target.u.id, name: target.ws.acct.name, stake });
    send(target.ws, { t: 'pm-challenge', cid: c.cid, from: u.id, name: a.name, stake });
  }
  async function challengeReply(ws, u, m) {
    const c = challenges.get(m.cid); if (!c || c.to !== u.id) return;
    if (!m.accept) return dropChallenge(c, 'declined', ws.acct ? ws.acct.name : '');
    const A = byId(c.from), store = pm();
    if (!A || !A.ws.acct || !ws.acct || !store) return dropChallenge(c, 'offline');
    const [ta, tb] = [await store.teamCards(A.ws.acct.id), await store.teamCards(ws.acct.id)];
    if (tb.length !== 3) return dropChallenge(c, 'noteam-them');
    if (ta.length !== 3) return dropChallenge(c, 'noteam-you');
    if (!challenges.has(c.cid)) return;
    if (c.stake) {
      const ok = await store.escrow(A.ws.acct.id, ws.acct.id, c.stake);
      if (!ok) return dropChallenge(c, 'poor');
    }
    clearTimeout(c.timer); challenges.delete(c.cid);
    startBattle(A, { ws, u }, ta, tb, c.stake);
  }
  function startBattle(A, Bp, ta, tb, stake) {
    const bt = { bid: nextId++, ids: [A.u.id, Bp.u.id], accs: [A.ws.acct.id, Bp.ws.acct.id], names: [A.ws.acct.name, Bp.ws.acct.name], stake, b: B.newBattle(ta, tb), timer: null, idle: [0, 0], done: false };
    battles.set(bt.bid, bt); inBattle.set(bt.ids[0], bt); inBattle.set(bt.ids[1], bt); busy.add(bt.ids[0]); busy.add(bt.ids[1]); pushOnline();
    for (let i = 0; i < 2; i++) { const ws = wsOf(bt.ids[i]); if (ws) send(ws, { t: 'pm-battle-start', bid: bt.bid, you: i, names: bt.names, stake, state: B.view(bt.b), ms: C.turnMs }); }
    armTimer(bt);
  }
  const needed = (bt) => { const f = [0, 1].filter((i) => bt.b.sides[i].forced); return f.length ? f : [0, 1]; };
  function armTimer(bt) {
    clearTimeout(bt.timer);
    const forced = bt.b.sides.some((s) => s.forced);
    bt.timer = setTimeout(() => timeout(bt), forced ? C.forcedMs : C.turnMs);
  }
  function timeout(bt) {
    if (bt.done) return;
    for (const i of needed(bt)) {
      if (!bt.b.sides[i].act) { bt.idle[i]++; if (bt.idle[i] >= 2) return finish(bt, 1 - i, 'afk'); bt.b.sides[i].act = B.autoAct(bt.b, i); }
    }
    step(bt);
  }
  function battleAct(ws, u, m) {
    const bt = inBattle.get(u.id); if (!bt || bt.done || bt.bid !== m.bid) return;
    const i = bt.ids[0] === u.id ? 0 : 1;
    if (!needed(bt).includes(i) || bt.b.sides[i].act) return;
    const a = { k: m.k, i: m.i };
    if (!B.legal(bt.b, i, a)) return send(ws, { t: 'pm-battle-bad', bid: bt.bid });
    bt.b.sides[i].act = a; bt.idle[i] = 0;
    send(ws, { t: 'pm-battle-picked', bid: bt.bid, who: 'you' });
    const o = wsOf(bt.ids[1 - i]); if (o) send(o, { t: 'pm-battle-picked', bid: bt.bid, who: 'opp' });
    if (needed(bt).every((x) => bt.b.sides[x].act)) step(bt);
  }
  function step(bt) {
    clearTimeout(bt.timer);
    const choices = [bt.b.sides[0].act || { k: 'none' }, bt.b.sides[1].act || { k: 'none' }];
    const forcedBefore = bt.b.sides.some((s) => s.forced);
    const ev = B.resolve(bt.b, choices);
    const o = { t: 'pm-battle-turn', bid: bt.bid, ev, state: B.view(bt.b), over: bt.b.over, forcedBefore, ms: bt.b.sides.some((s) => s.forced) ? C.forcedMs : C.turnMs };
    for (const id of bt.ids) { const ws = wsOf(id); if (ws) send(ws, o); }
    if (bt.b.over) return finish(bt, bt.b.winner, 'done');
    armTimer(bt);
  }
  // winner: 0 | 1 | null (draw)
  async function finish(bt, winner, why) {
    if (bt.done) return; bt.done = true; clearTimeout(bt.timer);
    battles.delete(bt.bid); inBattle.delete(bt.ids[0]); inBattle.delete(bt.ids[1]); busy.delete(bt.ids[0]); busy.delete(bt.ids[1]); pushOnline();
    const store = pm(); const res = [0, 0], note = ['', ''];
    try {
      if (store) {
        if (bt.stake > 0) {
          if (winner === null) { await store.pay(bt.accs[0], bt.stake); await store.pay(bt.accs[1], bt.stake); }
          else { await store.pay(bt.accs[winner], bt.stake * 2); res[winner] = bt.stake; res[1 - winner] = -bt.stake; }
        } else if (why === 'done') {
          const amt = (i) => (winner === null ? C.lossPlinks : winner === i ? C.winPlinks : C.lossPlinks);
          const r = await earn(bt.accs[0], bt.accs[1], amt(0), amt(1)); res[0] = r.a; res[1] = r.b;
          if (r.limited) note[0] = note[1] = 'limit-pair'; else for (const i of [0, 1]) if (res[i] < amt(i)) note[i] = 'limit-day';
        } else if (why === 'left' || why === 'afk') {
          const r = await earn(bt.accs[0], bt.accs[1], winner === 0 ? C.winPlinks : 0, winner === 1 ? C.winPlinks : 0); res[0] = r.a; res[1] = r.b;
          if (r.limited) note[0] = note[1] = 'limit-pair';
        }
      }
    } catch (e) { console.log('battle payout error: ' + e.message); }
    for (let i = 0; i < 2; i++) {
      const ws = wsOf(bt.ids[i]); if (!ws) continue;
      let p = null; try { p = store ? await store.plinks(bt.accs[i]) : null; } catch {}
      if (ws.acct && p !== null) ws.acct.plinks = p;
      send(ws, { t: 'pm-battle-end', bid: bt.bid, winner, why, delta: res[i], note: note[i], plinks: p, stake: bt.stake });
    }
  }
  function battleForfeit(u) {
    const bt = inBattle.get(u.id); if (!bt) return;
    const i = bt.ids[0] === u.id ? 0 : 1; finish(bt, 1 - i, 'left');
  }

  // ---------------- trading ----------------
  function tradeView(tr, who) {
    const me = tr.p[who], th = tr.p[1 - who];
    return { t: 'pm-trade-update', tid: tr.tid, mine: me.cards, theirs: th.cards, okMine: me.ok, okTheirs: th.ok, peer: th.name };
  }
  function tradeSend(tr) { for (let i = 0; i < 2; i++) { const ws = wsOf(tr.p[i].id); if (ws) send(ws, tradeView(tr, i)); } }
  function endTrade(tr, reason, who) {
    if (tr.done) return; tr.done = true; clearTimeout(tr.timer); trades.delete(tr.tid);
    for (const p of tr.p) { inTrade.delete(p.id); busy.delete(p.id); const ws = wsOf(p.id); if (ws) send(ws, { t: 'pm-trade-end', tid: tr.tid, reason, who: who || '' }); }
    pushOnline();
  }
  async function tradeOffer(ws, u, m) {
    const a = accOf(ws); if (!a || !pm()) return;
    const target = byId(m.to), fail = (reason) => send(ws, { t: 'pm-trade-end', tid: 0, reason });
    if (!target || !target.ws.acct || target.u.id === u.id || target.ws.acct.id === a.id) return fail('offline');
    if (isBusy(u.id)) return fail('selfbusy'); if (isBusy(target.u.id)) return fail('busy');
    const tr = { tid: nextId++, p: [{ id: u.id, acc: a.id, name: a.name, cards: [], ok: false }, { id: target.u.id, acc: target.ws.acct.id, name: target.ws.acct.name, cards: [], ok: false }], open: false, done: false, timer: null };
    tr.timer = setTimeout(() => endTrade(tr, tr.open ? 'idle' : 'expired'), C.inviteMs);
    trades.set(tr.tid, tr); inTrade.set(u.id, tr); inTrade.set(target.u.id, tr); busy.add(u.id); busy.add(target.u.id); pushOnline();
    send(ws, { t: 'pm-trade-sent', tid: tr.tid, name: tr.p[1].name });
    send(target.ws, { t: 'pm-trade-invite', tid: tr.tid, from: u.id, name: a.name });
  }
  function tradeReply(ws, u, m) {
    const tr = inTrade.get(u.id); if (!tr || tr.tid !== m.tid || tr.open || tr.p[1].id !== u.id) return;
    if (!m.accept) return endTrade(tr, 'declined', tr.p[1].name);
    tr.open = true; clearTimeout(tr.timer); tr.timer = setTimeout(() => endTrade(tr, 'idle'), 10 * 60 * 1000);
    for (let i = 0; i < 2; i++) { const w = wsOf(tr.p[i].id); if (w) send(w, { t: 'pm-trade-open', tid: tr.tid, peer: tr.p[1 - i].name }); }
    tradeSend(tr);
  }
  async function tradeSet(ws, u, m) {
    const tr = inTrade.get(u.id); if (!tr || !tr.open || tr.tid !== m.tid || tr.done) return;
    const i = tr.p[0].id === u.id ? 0 : 1, store = pm();
    const ids = Array.isArray(m.ids) ? [...new Set(m.ids.filter(Number.isInteger))].slice(0, C.tradeMax) : [];
    const own = await store.cardsOf(tr.p[i].acc);
    const cards = ids.map((id) => own.find((c) => c.id === id)).filter(Boolean);
    tr.p[i].cards = cards; tr.p[0].ok = tr.p[1].ok = false;
    tradeSend(tr);
  }
  async function tradeOk(ws, u, m) {
    const tr = inTrade.get(u.id); if (!tr || !tr.open || tr.tid !== m.tid || tr.done || tr.busy) return;
    const i = tr.p[0].id === u.id ? 0 : 1;
    if (!tr.p[0].cards.length && !tr.p[1].cards.length) return;
    tr.p[i].ok = !!m.on; tradeSend(tr);
    if (!(tr.p[0].ok && tr.p[1].ok)) return;
    tr.busy = true;
    try {
      const r = await pm().trade(tr.p[0].acc, tr.p[0].cards.map((c) => c.id), tr.p[1].acc, tr.p[1].cards.map((c) => c.id));
      if (!r.ok) { tr.busy = false; tr.p[0].ok = tr.p[1].ok = false; tr.p[0].cards = []; tr.p[1].cards = []; for (const p of tr.p) { const w = wsOf(p.id); if (w) send(w, { t: 'pm-trade-bad', tid: tr.tid }); } tradeSend(tr); return; }
      const gave = [tr.p[0].cards, tr.p[1].cards];
      for (let k = 0; k < 2; k++) { const w = wsOf(tr.p[k].id); if (w) send(w, { t: 'pm-trade-done', tid: tr.tid, gave: gave[k], got: gave[1 - k] }); }
      endTrade(tr, 'done');
      for (const p of tr.p) { const w = wsOf(p.id); if (w) sendState(w); }
    } catch (e) { console.log('trade error: ' + e.message); tr.busy = false; endTrade(tr, 'error'); }
  }

  // ---------------- messages ----------------
  async function handle(ws, u, m) {
    const store = pm(), a = accOf(ws);
    if (!store || !a) return send(ws, { t: 'pm-result', op: 'any', ok: false, reason: 'login' });
    try {
      if (m.t === 'pm-state') return await sendState(ws);
      if (m.t === 'pm-online') { pushOnline(); return; }
      if (m.t === 'pm-pack') {
        const kind = m.kind;
        if (!['welcome', 'free', 'buy', 'hunter'].includes(kind)) return;
        const n = kind === 'welcome' ? C.welcomeSize : C.packSize, chance = kind === 'hunter' ? C.hunterShiny : C.shiny;
        const rolled = Array.from({ length: n }, () => rollCard(chance));
        const r = await store.openPack(a.id, kind, rolled, { day: today(), price: kind === 'hunter' ? C.hunterPrice : C.price, buyMax: C.buyMax });
        if (!r.ok) return send(ws, { t: 'pm-result', op: 'pack', ok: false, reason: r.reason });
        a.plinks = r.plinks;
        const own = await store.cardsOf(a.id);
        const fresh = r.cards.map((c) => ({ ...c, isNew: own.filter((x) => x.sp === c.sp && x.sh === c.sh).length === 1 }));
        send(ws, { t: 'pm-pack-result', kind, cards: fresh, plinks: r.plinks });
        return await sendState(ws);
      }
      if (m.t === 'pm-sell') {
        const r = await store.sell(a.id, Number(m.card), sellPrice);
        send(ws, { t: 'pm-result', op: 'sell', ok: r.ok, reason: r.reason, price: r.price, plinks: r.plinks });
        return await sendState(ws);
      }
      if (m.t === 'pm-team') {
        if (inBattle.has(u.id)) return;
        const r = await store.setTeam(a.id, Array.isArray(m.ids) ? m.ids.map(Number) : []);
        send(ws, { t: 'pm-result', op: 'team', ok: r.ok, reason: r.reason });
        return await sendState(ws);
      }
      if (m.t === 'pm-challenge') return await challenge(ws, u, m);
      if (m.t === 'pm-challenge-reply') return await challengeReply(ws, u, m);
      if (m.t === 'pm-challenge-cancel') { const c = [...challenges.values()].find((x) => x.from === u.id); if (c) dropChallenge(c, 'cancelled', a.name); return; }
      if (m.t === 'pm-act') return battleAct(ws, u, m);
      if (m.t === 'pm-forfeit') return battleForfeit(u);
      if (m.t === 'pm-trade-offer') return await tradeOffer(ws, u, m);
      if (m.t === 'pm-trade-reply') return tradeReply(ws, u, m);
      if (m.t === 'pm-trade-set') return await tradeSet(ws, u, m);
      if (m.t === 'pm-trade-ok') return await tradeOk(ws, u, m);
      if (m.t === 'pm-trade-cancel') { const tr = inTrade.get(u.id); if (tr) endTrade(tr, 'cancelled', a.name); return; }
    } catch (e) { console.log('plinkermon error (' + m.t + '): ' + e.message); send(ws, { t: 'pm-result', op: 'any', ok: false, reason: 'unavailable' }); }
  }
  function onLeave(u) {
    for (const c of [...challenges.values()]) if (c.from === u.id || c.to === u.id) dropChallenge(c, 'offline');
    const tr = inTrade.get(u.id); if (tr) endTrade(tr, 'offline');
    const bt = inBattle.get(u.id); if (bt) battleForfeit(u);
    busy.delete(u.id); pushOnline();
  }
  return { handle, onLeave, pushOnline, busy: (id) => busy.has(id), settle, escrow, canStake, sendState, C, rollCard };
}

module.exports = { createPm, C, rollCard, sellPrice };
