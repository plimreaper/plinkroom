// Plinkermon accounts: name + password, sessions, and a store that is either memory (tests) or Postgres (Neon).
const crypto = require('crypto');

const NAME_RE = /^[A-Za-z0-9_-]{3,16}$/;
const PASS_MIN = 6, PASS_MAX = 72;
const SESSION_MS = 90 * 24 * 60 * 60 * 1000; // a login is remembered for 90 days
const FAIL_MAX = 5, FAIL_WINDOW = 10 * 60 * 1000; // 5 wrong passwords in 10 minutes locks that name for 10 minutes

const scrypt = (pass, salt) => new Promise((res, rej) => crypto.scrypt(pass, salt, 32, (e, k) => (e ? rej(e) : res(k))));
async function hashPass(pass) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pass, salt);
  return 's1$' + salt.toString('base64') + '$' + key.toString('base64');
}
async function checkPass(pass, stored) {
  const p = String(stored).split('$');
  if (p.length !== 3 || p[0] !== 's1') return false;
  const want = Buffer.from(p[2], 'base64');
  const got = await scrypt(pass, Buffer.from(p[1], 'base64'));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- memory store: used by tests and when no database is set up ----
function memoryStore() {
  let nextId = 1;
  const byLc = new Map(), byId = new Map(), sessions = new Map();
  return {
    kind: 'memory',
    _byId: byId,
    async init() {},
    async getByName(lc) { return byLc.get(lc) || null; },
    async getById(id) { return byId.get(id) || null; },
    async create(name, lc, hash) {
      if (byLc.has(lc)) return null;
      const a = { id: nextId++, name, name_lc: lc, pass_hash: hash, plinks: 0 };
      byLc.set(lc, a); byId.set(a.id, a); return a;
    },
    async createSession(th, accountId) { sessions.set(th, { accountId, at: Date.now() }); },
    async getSession(th) {
      const s = sessions.get(th);
      if (!s) return null;
      if (Date.now() - s.at > SESSION_MS) { sessions.delete(th); return null; }
      return byId.get(s.accountId) || null;
    },
    async deleteSession(th) { sessions.delete(th); },
  };
}

// ---- Postgres store (Neon). The "pg" package is only loaded when a database address is given ----
function pgStore(url) {
  let pool;
  const q = (text, params) => pool.query(text, params);
  return {
    kind: 'postgres',
    _pool: () => pool,
    async init() {
      const { Pool } = require('pg');
      pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
      pool.on('error', (e) => console.log('database connection error: ' + e.message));
      await q(`CREATE TABLE IF NOT EXISTS accounts (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        name_lc TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL,
        plinks INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      await q(`CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      await q('DELETE FROM sessions WHERE created_at < now() - interval \'90 days\'');
      await require('./pmstore').pgPm(this).init();
    },
    async getByName(lc) { const r = await q('SELECT id, name, name_lc, pass_hash, plinks FROM accounts WHERE name_lc = $1', [lc]); return r.rows[0] || null; },
    async getById(id) { const r = await q('SELECT id, name, name_lc, pass_hash, plinks FROM accounts WHERE id = $1', [id]); return r.rows[0] || null; },
    async create(name, lc, hash) {
      const r = await q('INSERT INTO accounts (name, name_lc, pass_hash) VALUES ($1, $2, $3) ON CONFLICT (name_lc) DO NOTHING RETURNING id, name, name_lc, pass_hash, plinks', [name, lc, hash]);
      return r.rows[0] || null;
    },
    async createSession(th, accountId) { await q('INSERT INTO sessions (token_hash, account_id) VALUES ($1, $2)', [th, accountId]); },
    async getSession(th) {
      const r = await q('SELECT a.id, a.name, a.name_lc, a.pass_hash, a.plinks FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = $1 AND s.created_at > now() - interval \'90 days\'', [th]);
      return r.rows[0] || null;
    },
    async deleteSession(th) { await q('DELETE FROM sessions WHERE token_hash = $1', [th]); },
  };
}

// ---- the account logic the server uses ----
function createAccounts(store) {
  const fails = new Map(); // name_lc -> {n, first, until}
  const locked = (lc) => { const f = fails.get(lc); return !!(f && f.until && f.until > Date.now()); };
  const noteFail = (lc) => {
    const now = Date.now(); let f = fails.get(lc);
    if (!f || now - f.first > FAIL_WINDOW) f = { n: 0, first: now, until: 0 };
    f.n++; if (f.n >= FAIL_MAX) f.until = now + FAIL_WINDOW;
    fails.set(lc, f);
  };
  const pub = (a) => ({ id: a.id, name: a.name, plinks: a.plinks });
  async function newSession(a) {
    const token = crypto.randomBytes(32).toString('base64url');
    await store.createSession(sha(token), a.id);
    return token;
  }
  return {
    kind: store.kind,
    store,
    pm: store.kind === 'memory' ? require('./pmstore').memoryPm(store) : require('./pmstore').pgPm(store),
    async register(name, pass) {
      if (typeof name !== 'string' || !NAME_RE.test(name)) return { ok: false, reason: 'badname' };
      if (typeof pass !== 'string' || pass.length < PASS_MIN || pass.length > PASS_MAX) return { ok: false, reason: 'badpass' };
      const lc = name.toLowerCase();
      if (await store.getByName(lc)) return { ok: false, reason: 'taken' };
      const a = await store.create(name, lc, await hashPass(pass));
      if (!a) return { ok: false, reason: 'taken' };
      return { ok: true, account: pub(a), token: await newSession(a) };
    },
    async login(name, pass) {
      if (typeof name !== 'string' || typeof pass !== 'string' || !NAME_RE.test(name) || pass.length > PASS_MAX) return { ok: false, reason: 'wrong' };
      const lc = name.toLowerCase();
      if (locked(lc)) return { ok: false, reason: 'busy' };
      const a = await store.getByName(lc);
      // always do the same amount of work, so nobody can tell from the speed whether a name exists
      const good = a ? await checkPass(pass, a.pass_hash) : (await scrypt(pass, Buffer.alloc(16)), false);
      if (!good) { noteFail(lc); return { ok: false, reason: 'wrong' }; }
      fails.delete(lc);
      return { ok: true, account: pub(a), token: await newSession(a) };
    },
    async resume(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 100) return { ok: false, reason: 'badtoken' };
      const a = await store.getSession(sha(token));
      return a ? { ok: true, account: pub(a), token } : { ok: false, reason: 'badtoken' };
    },
    async logout(token) { if (typeof token === 'string' && token.length < 100) await store.deleteSession(sha(token)); },
  };
}

// Starts the accounts system. With DATABASE_URL set it uses Postgres; if that fails, accounts are switched off
// (chat and games keep working). ACCOUNTS_MEMORY=1 uses a throw-away memory store for local testing.
async function startAccounts() {
  let store = null;
  if (process.env.DATABASE_URL) store = pgStore(process.env.DATABASE_URL);
  else if (process.env.ACCOUNTS_MEMORY === '1') store = memoryStore();
  if (!store) { console.log('Accounts: off (no DATABASE_URL set)'); return null; }
  try { await store.init(); console.log('Accounts: on (' + store.kind + ')'); return createAccounts(store); }
  catch (e) { console.log('Accounts: off, could not reach the database: ' + e.message); return null; }
}

module.exports = { startAccounts, createAccounts, memoryStore, NAME_RE };
