// Plinkermon battle rules. Pure functions: the server calls these, nothing here touches the network.
const { CREATURES, CHART } = require('./pmdata');
const BY_N = new Map(CREATURES.map((c) => [c.n, c]));

const DMG_SCALE = 0.5;       // move power -> damage
const POISON_PCT = 0.1, POISON_TURNS = 3, WEAK_TURNS = 3, SLOW_TURNS = 3, HEAL_PCT = 0.3;
const RECOIL = 0.25, DRAIN = 0.5;

function typeMult(atk, def) {
  if ((CHART[atk] || []).includes(def)) return 1.5;
  if ((CHART[def] || []).includes(atk)) return 0.67;
  return 1;
}
function newFighter(card) {
  const c = BY_N.get(card.sp); if (!c) return null;
  return { cid: card.id, sp: c.n, sh: !!card.sh, hp: c.hp, max: c.hp, guard: false, focus: false, slow: 0, weak: 0, dizzy: 0, poison: 0 };
}
function newBattle(cardsA, cardsB) {
  const mk = (cards) => ({ team: cards.map(newFighter), active: 0, act: null, forced: false });
  return { sides: [mk(cardsA), mk(cardsB)], turn: 1, over: false, winner: null };
}
const alive = (s) => s.team.filter((f) => f.hp > 0).length;
const act = (b, i) => b.sides[i].team[b.sides[i].active];
const flags = (f) => (f.guard ? 'g' : '') + (f.focus ? 'f' : '') + (f.slow ? 's' : '') + (f.weak ? 'w' : '') + (f.dizzy ? 'd' : '') + (f.poison ? 'p' : '');
// what both players are allowed to see
function view(b) {
  return {
    turn: b.turn,
    sides: b.sides.map((s) => ({ active: s.active, forced: s.forced, team: s.team.map((f) => ({ sp: f.sp, sh: f.sh, hp: f.hp, max: f.max, fl: flags(f) })) })),
  };
}
const need = (b, i) => b.sides[i].forced; // does this side have to pick a replacement?
// is this a legal choice right now?
function legal(b, i, a) {
  const s = b.sides[i];
  if (b.over || !a || typeof a !== 'object') return false;
  if (s.forced) return a.k === 'swap' && Number.isInteger(a.i) && a.i >= 0 && a.i < s.team.length && a.i !== s.active && s.team[a.i].hp > 0;
  if (b.sides.some((x) => x.forced)) return false; // the other side is choosing a replacement
  if (a.k === 'move') return Number.isInteger(a.i) && a.i >= 0 && a.i < 4;
  if (a.k === 'swap') return Number.isInteger(a.i) && a.i >= 0 && a.i < s.team.length && a.i !== s.active && s.team[a.i].hp > 0;
  return false;
}
const autoAct = (b, i) => {
  const s = b.sides[i];
  if (s.forced) return { k: 'swap', i: s.team.findIndex((f, x) => f.hp > 0 && x !== s.active) };
  return { k: 'move', i: 0 };
};

function faintCheck(b, ev, side) {
  const f = act(b, side);
  if (f.hp <= 0 && !f.fainted) { f.fainted = true; f.hp = 0; ev.push({ k: 'faint', side }); }
}

function useMove(b, side, mi, ev, rng) {
  const me = act(b, side), foe = act(b, 1 - side), mv = BY_N.get(me.sp).moves[mi];
  if (me.dizzy > 0) { me.dizzy = 0; if (rng() < 0.5) { ev.push({ k: 'use', side, move: mv.n }); ev.push({ k: 'fail', side }); return; } }
  ev.push({ k: 'use', side, move: mv.n });
  const fx = mv.fx;
  const status = (key, turns, what) => { foe[key] = turns; ev.push({ k: 'debuff', side: 1 - side, what }); };
  if (mv.p > 0 || fx === 'rand') {
    const hits = fx.startsWith('multi:') ? Number(fx.slice(6)) : 1;
    const power = fx === 'rand' ? 20 + Math.floor(rng() * 101) : mv.p;
    const mult = typeMult(BY_N.get(me.sp).type, BY_N.get(foe.sp).type);
    let total = 0;
    for (let h = 0; h < hits && foe.hp > 0; h++) {
      let d = power * DMG_SCALE * mult * (0.9 + rng() * 0.2);
      if (me.focus) d *= 1.5;
      if (me.weak > 0) d *= 0.75;
      if (foe.guard && h === 0) d *= 0.5;
      d = Math.max(1, Math.round(d));
      d = Math.min(d, foe.hp); foe.hp -= d; total += d;
      ev.push({ k: 'hit', side: 1 - side, amt: d, hp: foe.hp, eff: mult > 1 ? 'strong' : mult < 1 ? 'weak' : '', n: h });
    }
    me.focus = false; foe.guard = false;
    if (fx === 'drain' && total > 0) { const g = Math.min(me.max - me.hp, Math.max(1, Math.round(total * DRAIN))); if (g > 0) { me.hp += g; ev.push({ k: 'heal', side, amt: g, hp: me.hp }); } }
    if (fx === 'recoil' && total > 0) { const r = Math.min(me.hp, Math.max(1, Math.round(total * RECOIL))); me.hp -= r; ev.push({ k: 'hit', side, amt: r, hp: me.hp, eff: '', recoil: true }); }
    faintCheck(b, ev, 1 - side); faintCheck(b, ev, side);
  } else if (fx === 'guard') { me.guard = true; ev.push({ k: 'buff', side, what: 'guard' }); }
  else if (fx === 'focus') { me.focus = true; ev.push({ k: 'buff', side, what: 'focus' }); }
  else if (fx === 'heal') { const g = Math.min(me.max - me.hp, Math.round(me.max * HEAL_PCT)); me.hp += g; ev.push({ k: 'heal', side, amt: g, hp: me.hp }); }
  else if (fx === 'slow') status('slow', SLOW_TURNS, 'slow');
  else if (fx === 'weak') status('weak', WEAK_TURNS, 'weak');
  else if (fx === 'dizzy') status('dizzy', 1, 'dizzy');
  else if (fx === 'poison') status('poison', POISON_TURNS, 'poison');
}

// Resolve one turn. choices = [actionA, actionB] (both must already be legal). Returns the events in order.
function resolve(b, choices, rng = Math.random) {
  const ev = [];
  const sides = b.sides;
  if (sides.some((s) => s.forced)) { // only replacements this time
    for (let i = 0; i < 2; i++) if (sides[i].forced) { sides[i].active = choices[i].i; sides[i].forced = false; ev.push({ k: 'swap', side: i, idx: choices[i].i }); }
  } else {
    // swaps go first
    for (let i = 0; i < 2; i++) if (choices[i].k === 'swap') {
      const f = act(b, i); f.guard = f.focus = false; f.slow = f.weak = f.dizzy = f.poison = 0;
      sides[i].active = choices[i].i; ev.push({ k: 'swap', side: i, idx: choices[i].i });
    }
    const movers = [0, 1].filter((i) => choices[i].k === 'move');
    const spd = (i) => { const f = act(b, i); return BY_N.get(f.sp).spd * (f.slow > 0 ? 0.5 : 1); };
    movers.sort((x, y) => (spd(y) - spd(x)) || (rng() < 0.5 ? -1 : 1));
    for (const i of movers) {
      const me = act(b, i);
      if (me.hp <= 0) continue;
      useMove(b, i, choices[i].i, ev, rng);
    }
    // poison and wearing off
    for (let i = 0; i < 2; i++) {
      const f = act(b, i);
      if (f.hp > 0 && f.poison > 0) { const d = Math.min(f.hp, Math.max(1, Math.round(f.max * POISON_PCT))); f.hp -= d; ev.push({ k: 'poison', side: i, amt: d, hp: f.hp }); faintCheck(b, ev, i); }
      if (f.slow > 0) f.slow--; if (f.weak > 0) f.weak--; if (f.poison > 0) f.poison--;
    }
    b.turn++;
  }
  // who has to send out someone new, and is it over?
  const left = sides.map(alive);
  if (left[0] === 0 || left[1] === 0) { b.over = true; b.winner = left[0] > 0 ? 0 : left[1] > 0 ? 1 : null; }
  else for (let i = 0; i < 2; i++) if (act(b, i).hp <= 0) sides[i].forced = true;
  for (const s of sides) s.act = null;
  return ev;
}

module.exports = { newBattle, resolve, view, legal, autoAct, typeMult, act, alive, BY_N };
