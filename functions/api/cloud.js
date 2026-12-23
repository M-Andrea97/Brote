// Brote · Jardín en la nube (Cloudflare D1). Copia automática y sincronización entre dispositivos.
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const STORES = ['plants', 'species', 'events', 'settings', 'sightings', 'cuttings'];

let ready = false;
async function setup(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, google_sub TEXT UNIQUE, email TEXT, name TEXT, created INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account TEXT NOT NULL, created INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS records (account TEXT NOT NULL, store TEXT NOT NULL, id TEXT NOT NULL, data TEXT, updated INTEGER, deleted INTEGER DEFAULT 0, rev INTEGER, PRIMARY KEY (account, store, id))'),
    db.prepare('CREATE INDEX IF NOT EXISTS records_rev ON records (account, rev)'),
    db.prepare('CREATE TABLE IF NOT EXISTS photos (account TEXT NOT NULL, id TEXT NOT NULL, full TEXT, thumb TEXT, updated INTEGER, deleted INTEGER DEFAULT 0, rev INTEGER, PRIMARY KEY (account, id))'),
    db.prepare('CREATE INDEX IF NOT EXISTS photos_rev ON photos (account, rev)'),
    db.prepare('CREATE TABLE IF NOT EXISTS links (code TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER)'),
  ]);
  ready = true;
}

const rand = (n = 32) => {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
};
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = () => { const a = new Uint8Array(6); crypto.getRandomValues(a); return [...a].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join(''); };

async function newSession(db, account) {
  const token = rand(24);
  await db.prepare('INSERT INTO sessions (token, account, created) VALUES (?, ?, ?)').bind(token, account, Date.now()).run();
  return token;
}

async function auth(db, request) {
  const h = request.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  const row = await db.prepare('SELECT account FROM sessions WHERE token = ?').bind(token).first();
  return row ? { account: row.account, token } : null;
}

async function verifyGoogle(env, credential) {
  if (!env.GOOGLE_CLIENT_ID || !credential) return null;
  const res = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential), { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const t = await res.json();
  if (t.aud !== env.GOOGLE_CLIENT_ID) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(t.iss)) return null;
  if (Number(t.exp) * 1000 < Date.now()) return null;
  return { sub: t.sub, email: t.email || '', name: t.name || '' };
}

async function accountInfo(db, account) {
  const a = await db.prepare('SELECT id, email, name, google_sub FROM accounts WHERE id = ?').bind(account).first();
  const c = await db.prepare("SELECT COUNT(*) AS n FROM records WHERE account = ? AND store = 'plants' AND deleted = 0").bind(account).first();
  return { google: !!a?.google_sub, email: a?.email || '', name: a?.name || '', plants: c?.n || 0 };
}

export async function onRequestGet({ env }) {
  return json({ ok: !!env.DB, googleClientId: env.GOOGLE_CLIENT_ID || null });
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: 'Origen no permitido.' }, 403);
  if (!env.DB) return json({ error: 'La nube todavía no está lista.' }, 503);
  const db = env.DB;
  await setup(db);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Solicitud inválida.' }, 400); }
  const a = body.action;

  if (a === 'start') {
    const id = rand(12);
    await db.prepare('INSERT INTO accounts (id, created) VALUES (?, ?)').bind(id, Date.now()).run();
    return json({ token: await newSession(db, id), info: await accountInfo(db, id) });
  }

  if (a === 'google') {
    const g = await verifyGoogle(env, body.credential);
    if (!g) return json({ error: 'No se pudo verificar tu cuenta de Google.' }, 401);
    const existing = await db.prepare('SELECT id FROM accounts WHERE google_sub = ?').bind(g.sub).first();
    const me = await auth(db, request);
    let account;
    if (existing) account = existing.id;
    else if (me) {
      account = me.account;
      await db.prepare('UPDATE accounts SET google_sub = ?, email = ?, name = ? WHERE id = ?').bind(g.sub, g.email, g.name, account).run();
    } else {
      account = rand(12);
      await db.prepare('INSERT INTO accounts (id, google_sub, email, name, created) VALUES (?, ?, ?, ?, ?)').bind(account, g.sub, g.email, g.name, Date.now()).run();
    }
    return json({ token: await newSession(db, account), info: await accountInfo(db, account), switched: !!(me && existing && existing.id !== me.account) });
  }

  if (a === 'link-use') {
    const c = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const row = await db.prepare('SELECT account, expires FROM links WHERE code = ?').bind(c).first();
    if (!row || row.expires < Date.now()) return json({ error: 'Ese código no existe o ya venció. Genera uno nuevo en el otro celular.' }, 404);
    await db.prepare('DELETE FROM links WHERE code = ?').bind(c).run();
    return json({ token: await newSession(db, row.account), info: await accountInfo(db, row.account) });
  }

  const me = await auth(db, request);
  if (!me) return json({ error: 'Tu sesión venció. Vuelve a conectar la nube.' }, 401);

  if (a === 'me') return json({ info: await accountInfo(db, me.account) });

  if (a === 'link-create') {
    const c = code();
    await db.prepare('DELETE FROM links WHERE account = ? OR expires < ?').bind(me.account, Date.now()).run();
    await db.prepare('INSERT INTO links (code, account, expires) VALUES (?, ?, ?)').bind(c, me.account, Date.now() + 15 * 60 * 1000).run();
    return json({ code: c, minutes: 15 });
  }

  if (a === 'logout') {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(me.token).run();
    return json({ ok: true });
  }

  if (a === 'push') {
    const now = Date.now();
    const stmts = [];
    for (const r of (body.records || []).slice(0, 400)) {
      if (!STORES.includes(r.store) || typeof r.id !== 'string' || r.id.length > 120) continue;
      const data = r.deleted ? null : JSON.stringify(r.data ?? null);
      if (data && data.length > 200_000) continue;
      stmts.push(db.prepare(`INSERT INTO records (account, store, id, data, updated, deleted, rev) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (account, store, id) DO UPDATE SET data = excluded.data, updated = excluded.updated, deleted = excluded.deleted, rev = excluded.rev
        WHERE excluded.updated >= records.updated`).bind(me.account, r.store, r.id, data, Number(r.updated) || now, r.deleted ? 1 : 0, now));
    }
    for (const p of (body.photos || []).slice(0, 8)) {
      if (typeof p.id !== 'string' || p.id.length > 60) continue;
      if (!p.deleted && ((p.full || '').length > 1_500_000 || (p.thumb || '').length > 400_000)) continue;
      stmts.push(db.prepare(`INSERT INTO photos (account, id, full, thumb, updated, deleted, rev) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (account, id) DO UPDATE SET full = excluded.full, thumb = excluded.thumb, updated = excluded.updated, deleted = excluded.deleted, rev = excluded.rev
        WHERE excluded.updated >= photos.updated`).bind(me.account, p.id, p.deleted ? null : p.full, p.deleted ? null : p.thumb, Number(p.updated) || now, p.deleted ? 1 : 0, now));
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    return json({ ok: true, rev: now, count: stmts.length });
  }

  if (a === 'pull') {
    const since = Number(body.since) || 0;
    const rec = await db.prepare('SELECT store, id, data, updated, deleted, rev FROM records WHERE account = ? AND rev > ? ORDER BY rev LIMIT 1500').bind(me.account, since).all();
    const ph = await db.prepare('SELECT id, updated, deleted, rev FROM photos WHERE account = ? AND rev > ? ORDER BY rev LIMIT 1500').bind(me.account, since).all();
    const rows = rec.results || [];
    const prow = ph.results || [];
    const maxRev = Math.max(since, ...rows.map((r) => r.rev), ...prow.map((p) => p.rev));
    return json({
      records: rows.map((r) => ({ store: r.store, id: r.id, updated: r.updated, deleted: !!r.deleted, data: r.deleted ? null : JSON.parse(r.data) })),
      photos: prow.map((p) => ({ id: p.id, updated: p.updated, deleted: !!p.deleted })),
      rev: maxRev, more: rows.length === 1500 || prow.length === 1500,
    });
  }

  if (a === 'photo') {
    const ids = (body.ids || []).slice(0, 6).filter((x) => typeof x === 'string');
    const out = [];
    for (const id of ids) {
      const p = await db.prepare('SELECT id, full, thumb, updated FROM photos WHERE account = ? AND id = ? AND deleted = 0').bind(me.account, id).first();
      if (p) out.push(p);
    }
    return json({ photos: out });
  }

  return json({ error: 'Acción desconocida.' }, 400);
}
