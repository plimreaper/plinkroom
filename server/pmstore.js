// Plinkermon storage: cards, teams, plinks, daily limits. One version for memory (tests) and one for Postgres (Neon).
// Every function that changes more than one thing does it all-or-nothing, so cards and plinks can never go missing.

const FIELDS = 'id, name, plinks, team, starter, free_day, buy_day, buy_n, earn_day, earn_n';
const parseTeam = (s) => (s ? String(s).split(',').map(Number).filter((n) => Number.isInteger(n)) : []);

function view(a, cards, day) {
  return {
    plinks: a.plinks,
    team: parseTeam(a.team).filter((id) => cards.some((c) => c.id === id)),
    starter: !!a.starter,
    freeReady: a.free_day !== day,
    bought: a.buy_day === day ? a.buy_n : 0,
    earned: a.earn_day === day ? a.earn_n : 0,
    cards: cards.map((c) => ({ id: c.id, sp: c.species, sh: !!c.shiny })),
  };
}

// ---------------- memory ----------------
function memoryPm(store) {
  const byId = store._byId;
  const cards = new Map(); let nextCard = 1;
  const pairs = new Map();
  const mine = (id) => [...cards.values()].filter((c) => c.acc === id);
  const init = (a) => { if (a.team === undefined) Object.assign(a, { team: '', starter: false, free_day: '', buy_day: '', buy_n: 0, earn_day: '', earn_n: 0 }); return a; };
  return {
    async state(id, day) { const a = byId.get(id); if (!a) return null; return view(init(a), mine(id), day); },
    async openPack(id, kind, rolled, o) { // kind: welcome | free | buy | hunter
      const a = init(byId.get(id)); if (!a) return { ok: false, reason: 'gone' };
      if (kind === 'welcome') { if (a.starter) return { ok: false, reason: 'used' }; a.starter = true; }
      else if (kind === 'free') { if (a.free_day === o.day) return { ok: false, reason: 'used' }; a.free_day = o.day; }
      else {
        const n = a.buy_day === o.day ? a.buy_n : 0;
        if (n >= o.buyMax) return { ok: false, reason: 'limit' };
        if (a.plinks < o.price) return { ok: false, reason: 'poor' };
        a.plinks -= o.price; a.buy_day = o.day; a.buy_n = n + 1;
      }
      const out = rolled.map((r) => { const c = { id: nextCard++, acc: id, species: r.sp, shiny: !!r.sh }; cards.set(c.id, c); return { id: c.id, sp: c.species, sh: c.shiny }; });
      return { ok: true, cards: out, plinks: a.plinks };
    },
    async sell(id, cardId, priceOf) {
      const a = init(byId.get(id)), c = cards.get(cardId);
      if (!a || !c || c.acc !== id) return { ok: false, reason: 'nocard' };
      if (mine(id).filter((x) => x.species === c.species && !!x.shiny === !!c.shiny).length < 2) return { ok: false, reason: 'last' };
      const price = priceOf(c); cards.delete(cardId); a.plinks += price;
      a.team = parseTeam(a.team).filter((x) => x !== cardId).join(',');
      return { ok: true, price, plinks: a.plinks };
    },
    async setTeam(id, ids) {
      const a = init(byId.get(id)); const own = mine(id);
      if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3 || !ids.every((x) => own.some((c) => c.id === x))) return { ok: false, reason: 'bad' };
      a.team = ids.join(','); return { ok: true };
    },
    async teamCards(id) { const a = init(byId.get(id)); return parseTeam(a.team).map((cid) => cards.get(cid)).filter((c) => c && c.acc === id).map((c) => ({ id: c.id, sp: c.species, sh: !!c.shiny })); },
    async earnPair(aId, aAmt, bId, bAmt, o) {
      const A = init(byId.get(aId)), B = init(byId.get(bId)); const key = o.day + ':' + Math.min(aId, bId) + ':' + Math.max(aId, bId);
      const n = pairs.get(key) || 0; if (n >= o.pairMax) return { a: 0, b: 0, limited: true };
      pairs.set(key, n + 1);
      const give = (acc, amt) => { if (acc.earn_day !== o.day) { acc.earn_day = o.day; acc.earn_n = 0; } const g = Math.max(0, Math.min(amt, o.cap - acc.earn_n)); acc.earn_n += g; acc.plinks += g; return g; };
      return { a: give(A, aAmt), b: give(B, bAmt), limited: false };
    },
    async escrow(aId, bId, stake) {
      const A = byId.get(aId), B = byId.get(bId); if (!A || !B || A.plinks < stake || B.plinks < stake) return false;
      A.plinks -= stake; B.plinks -= stake; return true;
    },
    async pay(id, amount) { const a = byId.get(id); if (a && amount > 0) a.plinks += amount; },
    async plinks(id) { const a = byId.get(id); return a ? a.plinks : 0; },
    async trade(aId, idsA, bId, idsB) {
      const A = init(byId.get(aId)), B = init(byId.get(bId));
      const okA = idsA.every((x) => cards.get(x) && cards.get(x).acc === aId), okB = idsB.every((x) => cards.get(x) && cards.get(x).acc === bId);
      if (!okA || !okB) return { ok: false, reason: 'changed' };
      for (const x of idsA) cards.get(x).acc = bId; for (const x of idsB) cards.get(x).acc = aId;
      const drop = (acc, ids) => { acc.team = parseTeam(acc.team).filter((x) => !ids.includes(x)).join(','); };
      drop(A, idsA); drop(B, idsB);
      return { ok: true };
    },
    async cardsOf(id) { return mine(id).map((c) => ({ id: c.id, sp: c.species, sh: !!c.shiny })); },
  };
}

// ---------------- Postgres ----------------
function pgPm(store) {
  const pool = () => store._pool();
  async function tx(fn) {
    const c = await pool().connect();
    try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
    catch (e) { try { await c.query('ROLLBACK'); } catch {} throw e; }
    finally { c.release(); }
  }
  const lockAcc = async (c, id) => (await c.query('SELECT ' + FIELDS + ' FROM accounts WHERE id = $1 FOR UPDATE', [id])).rows[0] || null;
  const cardsOf = async (c, id) => (await c.query('SELECT id, species, shiny FROM cards WHERE account_id = $1 ORDER BY id', [id])).rows;
  const out = (r) => ({ id: r.id, sp: r.species, sh: !!r.shiny });
  return {
    async init() {
      const q = (t) => pool().query(t);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS team TEXT NOT NULL DEFAULT ''`);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS starter BOOLEAN NOT NULL DEFAULT false`);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS free_day TEXT NOT NULL DEFAULT ''`);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS buy_day TEXT NOT NULL DEFAULT ''`);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS buy_n INTEGER NOT NULL DEFAULT 0`);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS earn_day TEXT NOT NULL DEFAULT ''`);
      await q(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS earn_n INTEGER NOT NULL DEFAULT 0`);
      await q(`CREATE TABLE IF NOT EXISTS cards (
        id SERIAL PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        species INTEGER NOT NULL,
        shiny BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      await q('CREATE INDEX IF NOT EXISTS cards_account ON cards (account_id)');
      await q(`CREATE TABLE IF NOT EXISTS earn_pairs (
        day TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, a, b)
      )`);
    },
    async state(id, day) {
      const r = await pool().query('SELECT ' + FIELDS + ' FROM accounts WHERE id = $1', [id]); if (!r.rows[0]) return null;
      const cs = (await pool().query('SELECT id, species, shiny FROM cards WHERE account_id = $1 ORDER BY id', [id])).rows;
      return view(r.rows[0], cs, day);
    },
    async openPack(id, kind, rolled, o) {
      return tx(async (c) => {
        const a = await lockAcc(c, id); if (!a) return { ok: false, reason: 'gone' };
        if (kind === 'welcome') { if (a.starter) return { ok: false, reason: 'used' }; await c.query('UPDATE accounts SET starter = true WHERE id = $1', [id]); }
        else if (kind === 'free') { if (a.free_day === o.day) return { ok: false, reason: 'used' }; await c.query('UPDATE accounts SET free_day = $2 WHERE id = $1', [id, o.day]); }
        else {
          const n = a.buy_day === o.day ? a.buy_n : 0;
          if (n >= o.buyMax) return { ok: false, reason: 'limit' };
          if (a.plinks < o.price) return { ok: false, reason: 'poor' };
          await c.query('UPDATE accounts SET plinks = plinks - $2, buy_day = $3, buy_n = $4 WHERE id = $1', [id, o.price, o.day, n + 1]);
        }
        const got = [];
        for (const r of rolled) { const x = await c.query('INSERT INTO cards (account_id, species, shiny) VALUES ($1, $2, $3) RETURNING id, species, shiny', [id, r.sp, !!r.sh]); got.push(out(x.rows[0])); }
        const p = (await c.query('SELECT plinks FROM accounts WHERE id = $1', [id])).rows[0].plinks;
        return { ok: true, cards: got, plinks: p };
      });
    },
    async sell(id, cardId, priceOf) {
      return tx(async (c) => {
        const a = await lockAcc(c, id); if (!a) return { ok: false, reason: 'gone' };
        const cs = await cardsOf(c, id), card = cs.find((x) => x.id === cardId);
        if (!card) return { ok: false, reason: 'nocard' };
        if (cs.filter((x) => x.species === card.species && !!x.shiny === !!card.shiny).length < 2) return { ok: false, reason: 'last' };
        const price = priceOf(card);
        await c.query('DELETE FROM cards WHERE id = $1', [cardId]);
        const team = parseTeam(a.team).filter((x) => x !== cardId).join(',');
        const r = await c.query('UPDATE accounts SET plinks = plinks + $2, team = $3 WHERE id = $1 RETURNING plinks', [id, price, team]);
        return { ok: true, price, plinks: r.rows[0].plinks };
      });
    },
    async setTeam(id, ids) {
      return tx(async (c) => {
        const a = await lockAcc(c, id); if (!a) return { ok: false, reason: 'gone' };
        const own = (await cardsOf(c, id)).map((x) => x.id);
        if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3 || !ids.every((x) => own.includes(x))) return { ok: false, reason: 'bad' };
        await c.query('UPDATE accounts SET team = $2 WHERE id = $1', [id, ids.join(',')]); return { ok: true };
      });
    },
    async teamCards(id) {
      const r = await pool().query('SELECT team FROM accounts WHERE id = $1', [id]); if (!r.rows[0]) return [];
      const ids = parseTeam(r.rows[0].team); if (!ids.length) return [];
      const cs = (await pool().query('SELECT id, species, shiny FROM cards WHERE account_id = $1 AND id = ANY($2::int[])', [id, ids])).rows;
      return ids.map((x) => cs.find((c) => c.id === x)).filter(Boolean).map(out);
    },
    async earnPair(aId, aAmt, bId, bAmt, o) {
      return tx(async (c) => {
        const lo = Math.min(aId, bId), hi = Math.max(aId, bId);
        const A = await lockAcc(c, lo), B = await lockAcc(c, hi); // always lock in the same order
        const x = aId === lo ? A : B, y = aId === lo ? B : A;
        await c.query('INSERT INTO earn_pairs (day, a, b, n) VALUES ($1, $2, $3, 0) ON CONFLICT DO NOTHING', [o.day, lo, hi]);
        const n = (await c.query('SELECT n FROM earn_pairs WHERE day = $1 AND a = $2 AND b = $3 FOR UPDATE', [o.day, lo, hi])).rows[0].n;
        if (n >= o.pairMax) return { a: 0, b: 0, limited: true };
        await c.query('UPDATE earn_pairs SET n = n + 1 WHERE day = $1 AND a = $2 AND b = $3', [o.day, lo, hi]);
        const give = async (acc, amt) => {
          const had = acc.earn_day === o.day ? acc.earn_n : 0, g = Math.max(0, Math.min(amt, o.cap - had));
          await c.query('UPDATE accounts SET plinks = plinks + $2, earn_day = $3, earn_n = $4 WHERE id = $1', [acc.id, g, o.day, had + g]); return g;
        };
        return { a: await give(x, aAmt), b: await give(y, bAmt), limited: false };
      });
    },
    async escrow(aId, bId, stake) {
      return tx(async (c) => {
        const lo = Math.min(aId, bId), hi = Math.max(aId, bId);
        const A = await lockAcc(c, lo), B = await lockAcc(c, hi);
        if (!A || !B || A.plinks < stake || B.plinks < stake) return false;
        await c.query('UPDATE accounts SET plinks = plinks - $2 WHERE id IN ($1, $3)', [lo, stake, hi]); return true;
      });
    },
    async pay(id, amount) { if (amount > 0) await pool().query('UPDATE accounts SET plinks = plinks + $2 WHERE id = $1', [id, amount]); },
    async plinks(id) { const r = await pool().query('SELECT plinks FROM accounts WHERE id = $1', [id]); return r.rows[0] ? r.rows[0].plinks : 0; },
    async trade(aId, idsA, bId, idsB) {
      return tx(async (c) => {
        const lo = Math.min(aId, bId), hi = Math.max(aId, bId);
        const A = await lockAcc(c, aId === lo ? lo : hi), B = await lockAcc(c, aId === lo ? hi : lo);
        const ca = (await cardsOf(c, aId)).map((x) => x.id), cb = (await cardsOf(c, bId)).map((x) => x.id);
        if (!idsA.every((x) => ca.includes(x)) || !idsB.every((x) => cb.includes(x))) return { ok: false, reason: 'changed' };
        if (idsA.length) await c.query('UPDATE cards SET account_id = $2 WHERE id = ANY($1::int[])', [idsA, bId]);
        if (idsB.length) await c.query('UPDATE cards SET account_id = $2 WHERE id = ANY($1::int[])', [idsB, aId]);
        const drop = (acc, ids) => parseTeam(acc.team).filter((x) => !ids.includes(x)).join(',');
        await c.query('UPDATE accounts SET team = $2 WHERE id = $1', [aId, drop(A, idsA)]);
        await c.query('UPDATE accounts SET team = $2 WHERE id = $1', [bId, drop(B, idsB)]);
        return { ok: true };
      });
    },
    async cardsOf(id) { return (await pool().query('SELECT id, species, shiny FROM cards WHERE account_id = $1 ORDER BY id', [id])).rows.map(out); },
  };
}

module.exports = { memoryPm, pgPm };
