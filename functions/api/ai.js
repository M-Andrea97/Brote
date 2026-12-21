// Brote · IA en el servidor (Cloudflare Workers AI, plan gratuito). Nadie necesita clave.
const MODELS = ['@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.2-11b-vision-instruct'];
const LIMITS = { scan: 50, chat: 100, recommend: 20 }; // por persona (IP) y por día
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function overLimit(request, kind) {
  const ip = request.headers.get('cf-connecting-ip') || 'anon';
  const day = new Date().toISOString().slice(0, 10);
  const key = new Request(`https://brote-limits.internal/${kind}/${day}/${encodeURIComponent(ip)}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  const used = hit ? parseInt(await hit.text(), 10) || 0 : 0;
  if (used >= LIMITS[kind]) return { over: true, used };
  await cache.put(key, new Response(String(used + 1), { headers: { 'cache-control': 'max-age=90000' } }));
  return { over: false, used: used + 1 };
}

function toMessages(system, messages) {
  const out = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    const role = m.role === 'model' || m.role === 'assistant' ? 'assistant' : 'user';
    if (m.image) {
      out.push({ role, content: [
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${m.image}` } },
        { type: 'text', text: m.text || '' },
      ] });
    } else out.push({ role, content: m.text || '' });
  }
  return out;
}

function textOf(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  if (typeof r.response === 'string') return r.response;
  if (r.response && typeof r.response === 'object') return JSON.stringify(r.response);
  const c = r.choices?.[0]?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => p.text || '').join('');
  return '';
}

async function run(env, model, messages, maxTokens) {
  const opts = { messages, max_tokens: maxTokens, temperature: 0.4 };
  try {
    return textOf(await env.AI.run(model, opts));
  } catch (e) {
    // Llama 3.2 Vision pide aceptar su licencia una vez por cuenta.
    if (/agree/i.test(String(e?.message || e))) {
      await env.AI.run(model, { prompt: 'agree' });
      return textOf(await env.AI.run(model, opts));
    }
    throw e;
  }
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: 'Origen no permitido.' }, 403);
  if (!env.AI) return json({ error: 'El escáner todavía se está configurando. Intenta en un momento.' }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Solicitud inválida.' }, 400); }
  const kind = LIMITS[body.kind] ? body.kind : 'chat';
  const messages = Array.isArray(body.messages) ? body.messages.slice(-14) : [];
  if (!messages.length) return json({ error: 'Solicitud vacía.' }, 400);
  if (JSON.stringify(messages).length > 4_000_000) return json({ error: 'La foto es muy pesada.' }, 413);

  const lim = await overLimit(request, kind);
  if (lim.over) {
    const what = kind === 'scan' ? `los ${LIMITS.scan} escaneos` : kind === 'chat' ? `las ${LIMITS.chat} preguntas` : `las ${LIMITS.recommend} recomendaciones`;
    return json({ error: `Llegaste a ${what} de hoy. Mañana se renueva.` }, 429);
  }

  const msgs = toMessages(String(body.system || '').slice(0, 8000), messages);
  const maxTokens = kind === 'scan' ? 1400 : 900;
  let lastErr;
  for (const model of MODELS) {
    try {
      const text = (await run(env, model, msgs, maxTokens)).trim();
      if (text) return json({ text, model, used: lim.used, limit: LIMITS[kind] });
    } catch (e) {
      lastErr = e;
      if (/neuron|quota|limit|429|exceeded/i.test(String(e?.message || e))) {
        return json({ error: 'Brote ya usó todo su cupo gratuito de hoy. Vuelve a intentar mañana.' }, 429);
      }
    }
  }
  return json({ error: 'No se pudo analizar ahora. Intenta de nuevo en un momento.', detail: String(lastErr?.message || lastErr || '') }, 502);
}

export function onRequestGet() {
  return json({ ok: true, limits: LIMITS });
}
