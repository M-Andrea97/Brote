// Guarda por 2 días un calendario .ics para que el celular lo abra con su app de Calendario.
let ready = false;
async function setup(db) { if (ready) return; await db.prepare('CREATE TABLE IF NOT EXISTS calendars (id TEXT PRIMARY KEY, text TEXT NOT NULL, expires INTEGER NOT NULL)').run(); ready = true; }
const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); };
export async function onRequestPost({ request, env }) {
  const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } });
  if (!env.DB) return json({ error: 'Sin base de datos' }, 500);
  await setup(env.DB);
  let body; try { body = await request.json(); } catch { return json({ error: 'Petición no válida' }, 400); }
  const text = String(body.text || '');
  if (!text.startsWith('BEGIN:VCALENDAR') || text.length > 200000) return json({ error: 'Calendario no válido' }, 400);
  const exp = Date.now() + 400 * 864e5; // se renueva cada vez que la app lo actualiza
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS calendar_keys (id TEXT PRIMARY KEY, key TEXT NOT NULL)').run();
  if (/^[a-f0-9]{24}$/.test(body.id || '') && body.key) {
    const k = await env.DB.prepare('SELECT key FROM calendar_keys WHERE id = ?').bind(body.id).first();
    if (k && k.key === String(body.key)) {
      await env.DB.prepare('INSERT INTO calendars (id, text, expires) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET text = excluded.text, expires = excluded.expires').bind(body.id, text, exp).run();
      return json({ id: body.id, key: body.key });
    }
  }
  const id = rand(12), key = rand(16);
  await env.DB.prepare('DELETE FROM calendars WHERE expires < ?').bind(Date.now()).run();
  await env.DB.prepare('INSERT INTO calendars (id, text, expires) VALUES (?, ?, ?)').bind(id, text, exp).run();
  await env.DB.prepare('INSERT INTO calendar_keys (id, key) VALUES (?, ?)').bind(id, key).run();
  return json({ id, key });
}
