export async function onRequestGet({ params, env }) {
  const id = String(params.id || '').replace(/\.ics$/, '');
  if (!/^[a-f0-9]{24}$/.test(id) || !env.DB) return new Response('No encontrado', { status: 404 });
  let row = null;
  try { row = await env.DB.prepare('SELECT text, expires FROM calendars WHERE id = ?').bind(id).first(); } catch { /* tabla aún no creada */ }
  if (!row || row.expires < Date.now()) return new Response('Este enlace ya venció. Vuelve a tocar "Agregar al calendario" en Brote.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  return new Response(row.text, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="Brote.ics"', 'cache-control': 'no-store' } });
}
