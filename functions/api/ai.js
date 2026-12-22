// Brote · IA en el servidor. Nadie necesita clave dentro de la app.
// 1) Pl@ntNet identifica la especie (si existe PLANTNET_KEY).
// 2) Gemini hace el diagnóstico (si existe GEMINI_KEY); si no, la IA gratuita de Cloudflare.
const CF_MODELS = ['@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.2-11b-vision-instruct'];
const GEMINI_FALLBACK = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'];
const LIMITS = { scan: 100, identify: 300, chat: 100, recommend: 30 };
const IP_CAP = 600; // tope por red al día, para evitar abusos // por persona (IP) y por día
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

// Día según la hora de Colombia, para que el conteo se renueve a medianoche local.
const today = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
async function bump(key, max) {
  const req = new Request(key);
  const hit = await caches.default.match(req);
  const used = hit ? parseInt(await hit.text(), 10) || 0 : 0;
  if (used >= max) return { over: true, used };
  await caches.default.put(req, new Response(String(used + 1), { headers: { 'cache-control': 'max-age=90000' } }));
  return { over: false, used: used + 1 };
}
async function overLimit(request, kind) {
  const ip = request.headers.get('cf-connecting-ip') || 'anon';
  const dev = (request.headers.get('x-brote-device') || '').toLowerCase();
  const who = /^[a-z0-9]{8,40}$/.test(dev) ? `d-${dev}` : `ip-${ip}`;
  const day = today();
  const net = await bump(`https://brote-limits.internal/net/${kind}/${day}/${encodeURIComponent(ip)}`, kind === 'scan' ? IP_CAP : IP_CAP * 2);
  if (net.over) return { over: true, used: LIMITS[kind] };
  return bump(`https://brote-limits.internal/${kind}/${day}/${encodeURIComponent(who)}`, LIMITS[kind]);
}

const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// ---------- Pl@ntNet ----------
async function plantnet(env, images) {
  if (!env.PLANTNET_KEY || !images.length) return null;
  const form = new FormData();
  images.slice(0, 5).forEach((b64, i) => {
    form.append('images', new Blob([b64ToBytes(b64)], { type: 'image/jpeg' }), `foto${i + 1}.jpg`);
    form.append('organs', 'auto');
  });
  const url = `https://my-api.plantnet.org/v2/identify/all?api-key=${encodeURIComponent(env.PLANTNET_KEY)}&lang=es&nb-results=4&include-related-images=false`;
  try {
    const res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(12000) });
    if (res.status === 404) return { results: [], notFound: true };
    if (!res.ok) return null;
    const data = await res.json();
    return {
      results: (data.results || []).map((r) => ({
        score: r.score,
        latin: r.species?.scientificNameWithoutAuthor || '',
        commonNames: r.species?.commonNames || [],
        family: r.species?.family?.scientificNameWithoutAuthor || '',
      })),
      remaining: data.remainingIdentificationRequests,
    };
  } catch (e) {
    return null;
  }
}

// ---------- Gemini ----------
let modelCache = null;
async function geminiModels(env) {
  if (modelCache && Date.now() - modelCache.t < 3600_000) return modelCache.list;
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': env.GEMINI_KEY }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return GEMINI_FALLBACK;
    const data = await res.json();
    const list = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace('models/', ''))
      .filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/(tts|live|image|audio|transcribe|embedding|exp|-\d{3,}$)/.test(n));
    const ver = (n) => parseFloat(n.match(/gemini-([\d.]+)/)[1]);
    const score = (n) => ver(n) * 10 - (n.includes('lite') ? 3 : 0) - (n.includes('preview') ? 2 : 0);
    list.sort((a, b) => score(b) - score(a));
    const fulls = list.filter((m) => !m.includes('lite')).slice(0, 3);
    const lites = list.filter((m) => m.includes('lite')).slice(0, 2);
    const out = [...new Set([...fulls, ...lites, ...GEMINI_FALLBACK])];
    modelCache = { t: Date.now(), list: out };
    return out;
  } catch (e) {
    return GEMINI_FALLBACK;
  }
}

async function gemini(env, system, messages, wantJSON, log = [], level = 'low') {
  const contents = messages.map((m) => {
    const parts = [];
    for (const img of m.images || (m.image ? [m.image] : [])) parts.push({ inline_data: { mime_type: 'image/jpeg', data: img } });
    parts.push({ text: m.text || '' });
    return { role: m.role === 'assistant' || m.role === 'model' ? 'model' : 'user', parts };
  });
  const body = { contents, generationConfig: { temperature: 0.3, maxOutputTokens: 2048, ...(wantJSON ? { responseMimeType: 'application/json' } : {}) } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  const tryModel = async (model, timeout) => {
    const think = /gemini-2\./.test(model) ? { thinkingConfig: { thinkingBudget: level === 'minimal' ? 0 : 1024 } } : { thinkingConfig: { thinkingLevel: level } };
    const call = (extra) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
      body: JSON.stringify({ ...body, generationConfig: { ...body.generationConfig, ...extra } }),
      signal: AbortSignal.timeout(timeout),
    }).catch((e) => ({ ok: false, status: e.name === 'TimeoutError' ? 504 : 599 }));
    const t0 = Date.now();
    let res = await call(think);
    if (res.status === 400) res = await call({});
    log.push(`${model}:${res.status}:${Date.now() - t0}`);
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    if (!text) throw new Error('vacío');
    return { text, model };
  };

  const models = await geminiModels(env);
  const full = models.filter((m) => !m.includes('lite'));
  const lite = models.filter((m) => m.includes('lite'));
  const primary = full[0] || models[0];
  const backup = lite[0] || full[1];
  // Pedido "con respaldo": si el modelo principal tarda o está saturado, arranca otro en paralelo y gana el primero.
  const winner = await new Promise((resolve) => {
    let pending = 0; let done = false; let backupStarted = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const start = (m, t) => { pending++; tryModel(m, t).then(finish).catch(() => { pending--; if (!backupStarted) startBackup(); else if (pending === 0) finish(null); }); };
    const startBackup = () => { if (backupStarted || done) return; backupStarted = true; if (backup && backup !== primary) start(backup, 20000); else if (pending === 0) finish(null); };
    start(primary, 25000);
    setTimeout(startBackup, 9000);
  });
  if (winner) {
    if (modelCache) modelCache.list = [winner.model, ...modelCache.list.filter((m) => m !== winner.model)];
    return winner;
  }
  // Último intento con otros modelos, rápido.
  for (const m of models.filter((x) => x !== primary && x !== backup).slice(0, 2)) {
    try { return await tryModel(m, 12000); } catch (e) { /* sigue */ }
  }
  return null;
}

// ---------- Cloudflare Workers AI ----------
function cfMessages(system, messages) {
  const out = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    const role = m.role === 'model' || m.role === 'assistant' ? 'assistant' : 'user';
    const imgs = m.images || (m.image ? [m.image] : []);
    if (imgs.length) {
      out.push({ role, content: [...imgs.map((img) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img}` } })), { type: 'text', text: m.text || '' }] });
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

async function cloudflare(env, system, messages, maxTokens) {
  if (!env.AI) return null;
  const msgs = cfMessages(system, messages);
  for (const model of CF_MODELS) {
    const opts = { messages: msgs, max_tokens: maxTokens, temperature: 0.3 };
    try {
      let r;
      try { r = await env.AI.run(model, opts); } catch (e) {
        if (/agree/i.test(String(e?.message || e))) { await env.AI.run(model, { prompt: 'agree' }); r = await env.AI.run(model, opts); } else throw e;
      }
      const text = textOf(r).trim();
      if (text) return { text, model };
    } catch (e) {
      if (/neuron|quota|exceeded/i.test(String(e?.message || e))) return { quota: true };
    }
  }
  return null;
}

function plantnetContext(pn) {
  if (!pn) return '';
  if (pn.notFound) return '\n\nNota: el identificador especializado Pl@ntNet no reconoció una planta clara en las fotos.';
  if (!pn.results.length) return '';
  const lines = pn.results.slice(0, 4).map((r) => `- ${r.latin}${r.commonNames.length ? ` (${r.commonNames.slice(0, 3).join(', ')})` : ''}: ${Math.round(r.score * 100)}%`);
  return `\n\nIdentificación del sistema especializado Pl@ntNet (muy confiable para la especie):\n${lines.join('\n')}\nUsa la primera como especie salvo que la foto la contradiga claramente; si su porcentaje es bajo (<30%), dilo y baja la confianza. Para "commonName" usa el nombre común más usado en Colombia. Pon las otras como "alternatives".`;
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: 'Origen no permitido.' }, 403);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Solicitud inválida.' }, 400); }
  const kind = LIMITS[body.kind] ? body.kind : 'chat';
  const messages = Array.isArray(body.messages) ? body.messages.slice(-14) : [];
  if (!messages.length) return json({ error: 'Solicitud vacía.' }, 400);
  if (JSON.stringify(messages).length > 8_000_000) return json({ error: 'Las fotos son muy pesadas.' }, 413);

  const lim = await overLimit(request, kind);
  if (lim.over) {
    const what = kind === 'scan' || kind === 'identify' ? `los ${LIMITS.scan} escaneos` : kind === 'chat' ? `las ${LIMITS.chat} preguntas` : `las ${LIMITS.recommend} recomendaciones`;
    return json({ error: `Llegaste a ${what} de hoy. Mañana se renueva.` }, 429);
  }

  if (kind === 'identify') {
    const last = messages[messages.length - 1];
    const pnOnly = await plantnet(env, last.images || (last.image ? [last.image] : []));
    return json({ plantnet: pnOnly ? pnOnly.results : null, notFound: !!pnOnly?.notFound, used: lim.used, limit: LIMITS.identify });
  }

  let system = String(body.system || '').slice(0, 8000);
  const wantJSON = !!body.json;
  const level = ['minimal', 'low', 'medium'].includes(body.think) ? body.think : 'low';

  // Escaneo en un solo envío: primero llega la especie (Pl@ntNet) y luego el diagnóstico (Gemini).
  if (kind === 'scan' && body.stream) {
    const enc = new TextEncoder();
    const { readable, writable } = new TransformStream();
    const w = writable.getWriter();
    const send = (obj) => w.write(enc.encode(JSON.stringify(obj) + '\n'));
    (async () => {
      try {
        const last = messages[messages.length - 1];
        const pn2 = await plantnet(env, last.images || (last.image ? [last.image] : []));
        await send({ t: 'species', plantnet: pn2 ? pn2.results : null });
        if (pn2) last.text = (last.text || '') + plantnetContext(pn2);
        const top = pn2?.results?.[0];
        const guides = Array.isArray(body.guides) ? body.guides : [];
        if (top && top.score >= 0.3 && guides.includes(top.latin.toLowerCase())) {
          last.text = last.text.replace(/,\n  "care": \{[\s\S]*?\n  \}\n\}/, '\n}') + '\nNo incluyas "care": ya tengo la guía de cuidados de esa especie.';
        }
        let out = env.GEMINI_KEY ? await gemini(env, system, messages, wantJSON, [], level) : null;
        if (!out) out = await cloudflare(env, system, messages, 1600);
        if (out?.quota || !out) await send({ t: 'error', error: out?.quota ? 'Brote ya usó todo su cupo gratuito de hoy. Vuelve a intentar mañana.' : 'No se pudo analizar ahora. Intenta de nuevo en un momento.' });
        else await send({ t: 'result', text: out.text, model: out.model, plantnet: pn2 ? pn2.results : null, used: lim.used, limit: LIMITS.scan });
      } catch (e) {
        await send({ t: 'error', error: 'No se pudo analizar ahora. Intenta de nuevo.' });
      } finally { await w.close(); }
    })();
    return new Response(readable, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
  }

  let pn = null;
  if (Array.isArray(body.plantnet)) {
    pn = { results: body.plantnet.slice(0, 4).map((r) => ({ score: Number(r.score) || 0, latin: String(r.latin || '').slice(0, 80), commonNames: (r.commonNames || []).slice(0, 3).map((x) => String(x).slice(0, 60)), family: '' })) };
    const last = messages[messages.length - 1];
    last.text = (last.text || '') + plantnetContext(pn);
  } else if (body.identify) {
    const last = messages[messages.length - 1];
    pn = await plantnet(env, last.images || (last.image ? [last.image] : []));
    if (pn) last.text = (last.text || '') + plantnetContext(pn);
  }

  const log = [];
  let out = env.GEMINI_KEY ? await gemini(env, system, messages, wantJSON, log, level) : null;
  if (!out) out = await cloudflare(env, system, messages, kind === 'scan' ? 1600 : 900);
  if (out?.quota) return json({ error: 'Brote ya usó todo su cupo gratuito de hoy. Vuelve a intentar mañana.' }, 429);
  if (!out) return json({ error: 'No se pudo analizar ahora. Intenta de nuevo en un momento.' }, 502);
  return json({ text: out.text, model: out.model, log, plantnet: pn ? pn.results : null, used: lim.used, limit: LIMITS[kind] });
}

export function onRequestGet({ env }) {
  return json({ ok: true, limits: LIMITS, plantnet: !!env.PLANTNET_KEY, gemini: !!env.GEMINI_KEY, cloudflare: !!env.AI });
}
