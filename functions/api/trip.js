// Brote · Modo vacaciones: un enlace temporal para que otra persona marque los riegos (sin cuenta ni app).
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
let ready = false;
async function setup(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, data TEXT NOT NULL, done TEXT NOT NULL, expires INTEGER NOT NULL)').run();
  ready = true;
}
const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); };
const clean = (v, n = 80) => String(v ?? '').slice(0, n);
const okId = (id) => /^[a-f0-9]{20}$/.test(id || '');

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'Sin base de datos' }, 500);
  await setup(env.DB);
  const id = new URL(request.url).searchParams.get('id');
  if (!okId(id)) return json({ error: 'Enlace no válido' }, 400);
  const row = await env.DB.prepare('SELECT data, done, expires FROM trips WHERE id = ?').bind(id).first();
  if (!row || row.expires < Date.now()) return json({ error: 'Este enlace ya venció' }, 404);
  return json({ ...JSON.parse(row.data), done: JSON.parse(row.done) });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'Sin base de datos' }, 500);
  await setup(env.DB);
  let body; try { body = await request.json(); } catch { return json({ error: 'Petición no válida' }, 400); }

  if (body.action === 'mark') {
    if (!okId(body.id)) return json({ error: 'Enlace no válido' }, 400);
    const row = await env.DB.prepare('SELECT data, done, expires FROM trips WHERE id = ?').bind(body.id).first();
    if (!row || row.expires < Date.now()) return json({ error: 'Este enlace ya venció' }, 404);
    const data = JSON.parse(row.data); const done = JSON.parse(row.done);
    const key = clean(body.key, 120);
    if (!data.items.some((it) => it.key === key)) return json({ error: 'Tarea no encontrada' }, 400);
    if (body.done) done[key] = Date.now(); else delete done[key];
    await env.DB.prepare('UPDATE trips SET done = ? WHERE id = ?').bind(JSON.stringify(done), body.id).run();
    return json({ ok: true, done });
  }

  // Crear un plan nuevo
  const from = Number(body.from), to = Number(body.to);
  if (!from || !to || to < from || to - from > 120 * 864e5) return json({ error: 'Fechas no válidas' }, 400);
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 300).map((it) => ({
    key: clean(it.key, 120), pid: clean(it.pid, 60), plant: clean(it.plant, 60), place: clean(it.place, 40), date: Number(it.date) || 0, tip: clean(it.tip, 160),
  }));
  const id = rand(10);
  const data = { from, to, note: clean(body.note, 200), items };
  await env.DB.prepare('DELETE FROM trips WHERE expires < ?').bind(Date.now()).run();
  await env.DB.prepare('INSERT INTO trips (id, data, done, expires) VALUES (?, ?, ?, ?)').bind(id, JSON.stringify(data), '{}', to + 3 * 864e5).run();
  return json({ id });
}
