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
  const id = rand(12);
  await env.DB.prepare('DELETE FROM calendars WHERE expires < ?').bind(Date.now()).run();
  await env.DB.prepare('INSERT INTO calendars (id, text, expires) VALUES (?, ?, ?)').bind(id, text, Date.now() + 2 * 864e5).run();
  return json({ id });
}
