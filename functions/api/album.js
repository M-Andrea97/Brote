// Brote · Álbum de exploración compartido: una página de solo lectura que ve quien tenga el enlace.
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
let ready = false;
async function setup(db) { if (ready) return; await db.prepare('CREATE TABLE IF NOT EXISTS albums (id TEXT PRIMARY KEY, key TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER)').run(); ready = true; }
const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); };
const clean = (v, n) => String(v ?? '').slice(0, n);
const okId = (id) => /^[a-f0-9]{16}$/.test(id || '');

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'Sin base de datos' }, 500);
  await setup(env.DB);
  const id = new URL(request.url).searchParams.get('id');
  if (!okId(id)) return json({ error: 'Enlace no válido' }, 400);
  const row = await env.DB.prepare('SELECT data, updated FROM albums WHERE id = ?').bind(id).first();
  if (!row) return json({ error: 'Este álbum ya no está compartido' }, 404);
  return json({ ...JSON.parse(row.data), updated: row.updated });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'Sin base de datos' }, 500);
  await setup(env.DB);
  let body; try { body = await request.json(); } catch { return json({ error: 'Petición no válida' }, 400); }
  if (body.action === 'delete') {
    if (!okId(body.id)) return json({ error: 'Enlace no válido' }, 400);
    await env.DB.prepare('DELETE FROM albums WHERE id = ? AND key = ?').bind(body.id, clean(body.key, 64)).run();
    return json({ ok: true });
  }
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 60).map((it) => ({
    name: clean(it.name, 60), latin: clean(it.latin, 80), place: clean(it.place, 60), note: clean(it.note, 160), date: Number(it.date) || 0,
    img: /^[A-Za-z0-9+/=]+$/.test(it.img || '') && String(it.img).length < 60000 ? it.img : '',
  }));
  const data = JSON.stringify({ items });
  if (data.length > 900000) return json({ error: 'El álbum es muy grande para compartir. Quita algunas fotos.' }, 400);
  if (okId(body.id) && body.key) {
    const r = await env.DB.prepare('UPDATE albums SET data = ?, updated = ? WHERE id = ? AND key = ?').bind(data, Date.now(), body.id, clean(body.key, 64)).run();
    if (r.meta && r.meta.changes) return json({ id: body.id, key: body.key });
  }
  const id = rand(8), key = rand(16);
  await env.DB.prepare('INSERT INTO albums (id, key, data, updated) VALUES (?, ?, ?, ?)').bind(id, key, data, Date.now()).run();
  return json({ id, key });
}
