// Experto en matas de Brote. El análisis corre en el servidor de Brote (IA gratuita de Cloudflare):
// nadie tiene que poner claves. Las fotos solo viajan en el momento de analizarlas.

async function ask(kind, messages, { system = '' } = {}) {
  if (!navigator.onLine) throw new Error('Sin internet. El análisis necesita conexión; lo demás funciona sin ella.');
  let res;
  try {
    res = await fetch('api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, system, messages }),
    });
  } catch (e) {
    throw new Error('No hay conexión con Brote. Revisa tu internet.');
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* sigue */ }
  if (!res.ok) throw new Error(data.error || 'No se pudo analizar ahora. Intenta de nuevo.');
  if (data.used != null) try { localStorage.setItem(`uso-${kind}`, JSON.stringify({ day: new Date().toDateString(), used: data.used, limit: data.limit })); } catch (e) { /* */ }
  return data.text || '';
}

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

export async function analyzePhoto(base64, { plant, species, recent = [], knownSpecies = [] } = {}) {
  const context = [];
  if (plant) {
    context.push(`Esta foto es de una mata que la persona ya registró: "${plant.name}"${species ? ` (especie registrada: ${species.name}, ${species.latin})` : ''}.`);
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
  if (knownSpecies.length) context.push(`Especies que ya tiene guardadas (usa el mismo nombre común si coincide): ${knownSpecies.join(', ')}.`);

  const prompt = `${context.join('\n')}

Analiza la foto y responde SOLO con un JSON válido (sin texto antes ni después) con esta forma exacta:
{
  "isPlant": true,
  "commonName": "nombre común en Colombia",
  "latin": "Género especie",
  "confidence": "alta" | "media" | "baja",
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
"levels" indica la luz que tolera (0 sin luz, 1 poca, 2 indirecta, 3 sol directo). "style" es "De piso", "Vertical" o "Colgante".
Si la mata está sana, "findings" puede ir vacío. Revisa en especial: exceso o falta de riego, quemaduras de sol, falta de luz, plagas (cochinilla, araña roja, mosca blanca, trips, pulgón), hongos, falta de nutrientes y problemas de raíz o maceta.
Si la foto no muestra una planta, responde {"isPlant": false, "summary": "qué se ve"}.`;

  const text = await ask('scan', [{ role: 'user', text: prompt, image: base64 }], { system: EXPERT });
  return parseJSON(text);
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
