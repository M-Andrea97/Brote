// Experto en matas de Brote. El análisis corre en el servidor de Brote (IA gratuita de Cloudflare):
// nadie tiene que poner claves. Las fotos solo viajan en el momento de analizarlas.

function deviceId() {
  try {
    let id = localStorage.getItem('broteDevice');
    if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()) + Date.now()).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 32); localStorage.setItem('broteDevice', id); }
    return id;
  } catch (e) { return ''; }
}
const HEADERS = () => ({ 'Content-Type': 'application/json', 'x-brote-device': deviceId() });

function saveUsage(kind, data) {
  if (data && data.used != null) try { localStorage.setItem(`uso-${kind}`, JSON.stringify({ day: new Date().toDateString(), used: data.used, limit: data.limit })); } catch (e) { /* */ }
}

async function askFull(kind, messages, { system = '', json = false, identify = false, plantnet = null } = {}) {
  if (!navigator.onLine) throw new Error('Sin internet. El análisis necesita conexión; lo demás funciona sin ella.');
  let res;
  try {
    res = await fetch('api/ai', {
      method: 'POST',
      headers: HEADERS(),
      body: JSON.stringify({ kind, system, messages, json, identify, ...(plantnet ? { plantnet } : {}) }),
    });
  } catch (e) {
    throw new Error('No hay conexión con Brote. Revisa tu internet.');
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* sigue */ }
  if (!res.ok) throw new Error(data.error || 'No se pudo analizar ahora. Intenta de nuevo.');
  saveUsage(kind, data);
  return data;
}

async function ask(kind, messages, opts) { return (await askFull(kind, messages, opts)).text || ''; }

export function usage(kind) {
  try {
    const u = JSON.parse(localStorage.getItem(`uso-${kind}`) || 'null');
    if (u && u.day === new Date().toDateString()) return u;
  } catch (e) { /* */ }
  return null;
}

function parseJSON(text) {
  const clean = text.replace(/```json|```/g, '').trim();
  try { return JSON.parse(clean); } catch (e) { /* sigue */ }
  const m = clean.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) { /* sigue */ } }
  throw new Error('No entendí la respuesta del análisis. Intenta de nuevo.');
}

const EXPERT = `Eres "Brote", un experto en botánica y cuidado de plantas de interior y exterior, con experiencia en climas de altura como Bogotá (Colombia).
Hablas en español de Colombia, cálido, claro y práctico. Llamas "matas" a las plantas.
Eres honesto: si la foto no permite asegurar algo, lo dices y propones cómo confirmarlo.
No inventas especies: si no estás seguro, das la más probable con su nivel de confianza.`;

export async function identifyPhoto(images) {
  try {
    const d = await askFull('identify', [{ role: 'user', text: '', images: Array.isArray(images) ? images : [images] }]);
    return d.plantnet || [];
  } catch (e) { return null; }
}

export async function analyzePhoto(images, { onSpecies, guides,  plant, species, recent = [], knownSpecies = [] } = {}) {
  const context = [];
  if (plant) {
    context.push(`Esta foto es de una mata que la persona ya registró como "${plant.name}"${species ? ` (la tiene anotada como ${species.name}${species.latin ? ', ' + species.latin : ''}; puede estar mal anotada, verifícalo con lo que ves)` : ''}.`);
    context.push(`Ubicación: ${plant.location || 'sin dato'}. Riego programado cada ${plant.waterEvery} días.`);
    if (plant.lastWatered) context.push(`Último riego: hace ${Math.round((Date.now() - plant.lastWatered) / 864e5)} días.`);
    if (recent.length) {
      context.push('Revisiones anteriores (de la más reciente a la más antigua):');
      recent.forEach((r) => context.push(`- ${new Date(r.date).toLocaleDateString('es-CO')}: ${r.data?.status || ''}. ${r.data?.summary || ''}`));
      context.push('Compara con esas revisiones y di si mejora, sigue igual o empeora.');
    }
  } else {
    context.push('La persona aún no ha dicho qué mata es. Identifícala.');
  }
  if (knownSpecies.length) context.push(`Para nombrarlas igual: la persona tiene estas especies en su jardín: ${knownSpecies.join(', ')}. NO elijas una de ellas solo porque está en la lista; úsala solo si los rasgos de la foto coinciden claramente.`);

  const prompt = `${context.join('\n')}

Cómo identificar (muy importante, la persona se queja de identificaciones erradas):
1. Primero describe en "features" los rasgos que SÍ se ven: forma y tamaño de la hoja, borde, textura (carnosa, coriácea, fina), nervaduras, manchas o variegado, cómo nacen las hojas (roseta, tallo, desde la tierra), tallos, flores.
2. Compara esos rasgos con las especies posibles y elige la que mejor coincide. Desconfía de las confusiones típicas: lengua de suegra vs. dracena/palo de agua vs. aloe vs. bromelia; potus vs. filodendro corazón vs. singonio; monstera vs. filodendro; cinta vs. pasto ornamental; zamioculca vs. palma; calathea vs. maranta.
3. "confidence" es "alta" solo si los rasgos son inconfundibles. Si la foto es lejana, borrosa o solo muestra parte de la mata, usa "media" o "baja".
4. Pon en "alternatives" hasta 2 especies que también podrían ser, distintas de la principal.

Responde SOLO con un JSON válido (sin texto antes ni después) con esta forma exacta:
{
  "isPlant": true,
  "features": "rasgos observados, en una o dos frases",
  "commonName": "nombre común en Colombia",
  "latin": "Género especie",
  "confidence": "alta" | "media" | "baja",
  "alternatives": [ { "commonName": "", "latin": "" } ],
  "status": "Sana" | "Necesita atención" | "Grave",
  "summary": "2-3 frases sobre cómo se ve la mata",
  "trend": "mejora" | "igual" | "empeora" | "",
  "findings": [ { "issue": "problema (p. ej. exceso de riego)", "evidence": "qué se ve en la foto", "action": "qué hacer, concreto" } ],
  "nextSteps": ["acción corta 1", "acción corta 2"],
  "care": {
    "light": "", "water": "", "humidity": "", "soil": "", "feed": "",
    "toxic": true, "toxicNote": "toxicidad para perros y gatos",
    "problems": ["problema común: causa"],
    "levels": [1, 2],
    "style": "De piso",
    "easy": true,
    "detail": "una frase que la describa",
    "waterDays": 7,
    "feedDays": 30
  }
}
Máximo 3 hallazgos y 3 pasos, con frases cortas y concretas.
"levels" indica la luz que tolera (0 sin luz, 1 poca, 2 indirecta, 3 sol directo). "style" es "De piso", "Vertical" o "Colgante".
Si la mata está sana, "findings" puede ir vacío. Revisa en especial: exceso o falta de riego, quemaduras de sol, falta de luz, plagas (cochinilla, araña roja, mosca blanca, trips, pulgón), hongos, falta de nutrientes y problemas de raíz o maceta.
Si la foto no muestra una planta, responde {"isPlant": false, "summary": "qué se ve"}.`;

  const imgs = Array.isArray(images) ? images : [images];
  const extra = imgs.length > 1 ? '\nLa primera foto muestra la mata completa y la segunda un acercamiento a la parte que preocupa; usa la segunda para el diagnóstico.' : '';
  // Un solo envío de fotos: el servidor responde primero la especie (Pl@ntNet) y luego el diagnóstico (Gemini).
  if (!navigator.onLine) throw new Error('Sin internet. El análisis necesita conexión; lo demás funciona sin ella.');
  let res;
  try {
    res = await fetch('api/ai', { method: 'POST', headers: HEADERS(), body: JSON.stringify({ kind: 'scan', stream: true, json: true, system: EXPERT, guides: guides || [], messages: [{ role: 'user', text: prompt + extra, images: imgs }] }) });
  } catch (e) { throw new Error('No hay conexión con Brote. Revisa tu internet.'); }
  if (!res.ok) { let d = {}; try { d = await res.json(); } catch (e) { /* */ } throw new Error(d.error || 'No se pudo analizar ahora. Intenta de nuevo.'); }
  let data = null; let buf = '';
  const handle = (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.t === 'species' && msg.plantnet && msg.plantnet.length && onSpecies) onSpecies(msg.plantnet[0]);
    if (msg.t === 'error') throw new Error(msg.error);
    if (msg.t === 'result') data = msg;
  };
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader(); const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); handle(line); }
    }
    handle(buf);
  } else { (await res.text()).split('\n').forEach(handle); }
  if (!data) throw new Error('No se pudo analizar ahora. Intenta de nuevo.');
  saveUsage('scan', data);
  const r = parseJSON(data.text || '');
  const pn = (data.plantnet || []).filter((x) => x.latin);
  if (r.isPlant !== false && pn.length && pn[0].score >= 0.2) {
    const top = pn[0];
    r.geminiLatin = r.latin || '';
    const same = (r.latin || '').toLowerCase().trim() === top.latin.toLowerCase();
    r.agree = (r.latin || '').toLowerCase().split(' ')[0] === top.latin.toLowerCase().split(' ')[0];
    const sameGenus = (r.latin || '').toLowerCase().split(' ')[0] === top.latin.toLowerCase().split(' ')[0];
    if (!same) {
      // El nombre común de Gemini (pensado para Colombia) suele ser mejor que el de Pl@ntNet si es el mismo género.
      if (!(sameGenus && r.commonName)) r.commonName = top.commonNames[0] || top.latin;
      r.latin = top.latin;
    }
    r.confidence = top.score >= 0.6 ? 'alta' : top.score >= 0.3 ? 'media' : 'baja';
    r.idSource = 'Pl@ntNet';
    r.idScore = Math.round(top.score * 100);
    r.alternatives = pn.slice(1, 3).map((x) => ({ commonName: x.commonNames[0] || x.latin, latin: x.latin, score: Math.round(x.score * 100) }));
  }
  return r;
}

export async function askAssistant(history, question, imageB64, gardenContext) {
  const system = `${EXPERT}
Responde breve (máximo 8 frases o una lista corta), con pasos concretos. Usa negritas con **asteriscos** solo para lo clave.
Jardín de la persona:
${gardenContext || 'Aún no tiene matas registradas.'}`;
  const msgs = history.slice(-12).map((m) => ({ role: m.role === 'me' ? 'user' : 'assistant', text: m.text }));
  msgs.push({ role: 'user', text: question, ...(imageB64 ? { image: imageB64 } : {}) });
  return ask(imageB64 ? 'scan' : 'chat', msgs, { system });
}

export async function recommend(description) {
  const prompt = `La persona describe su espacio así: "${description}".
Recomienda 4 matas que funcionen ahí. Responde SOLO con JSON válido:
{"items":[{"commonName":"","latin":"","why":"una frase","care":"riego y luz en una frase","easy":true,"toxic":false}]}`;
  return parseJSON(await ask('recommend', [{ role: 'user', text: prompt }], { system: EXPERT }));
}

export async function careFor(commonName, latin) {
  const prompt = `Da los cuidados de la mata "${commonName}"${latin ? ` (${latin})` : ''} para interior en Bogotá. Responde SOLO con JSON válido:
{"commonName":"","latin":"","light":"","water":"","humidity":"","soil":"","feed":"","toxic":true,"toxicNote":"","problems":["problema común: causa"],"levels":[1,2],"style":"De piso","easy":true,"detail":"una frase","waterDays":7,"feedDays":30}`;
  return parseJSON(await ask('recommend', [{ role: 'user', text: prompt }], { system: EXPERT }));
}
