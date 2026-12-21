// Experto en matas usando Gemini (plan gratuito de Google). La clave la pone cada persona
// en Ajustes y queda guardada solo en su celular.
import { db } from './db.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];

export async function getKey() { return (await db.setting('apiKey', '')) || ''; }

// Elige automáticamente el mejor modelo "flash" disponible para la clave.
async function candidateModels(key) {
  const saved = await db.setting('model', null);
  let list = [];
  try {
    const res = await fetch(`${API}/models?pageSize=200&key=${encodeURIComponent(key)}`);
    if (res.ok) {
      const data = await res.json();
      list = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace('models/', ''))
        .filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/(tts|live|image|audio|transcribe|translate|embedding|thinking|exp|-\d{3,}$)/.test(n));
      const ver = (n) => parseFloat(n.match(/gemini-([\d.]+)/)[1]);
      const score = (n) => ver(n) * 10 - (n.includes('lite') ? 3 : 0) - (n.includes('preview') ? 2 : 0);
      list.sort((a, b) => score(b) - score(a));
    } else if (res.status === 400 || res.status === 403) {
      throw keyError();
    }
  } catch (e) {
    if (e.code === 'key') throw e;
  }
  const ordered = [saved, ...list, ...FALLBACK_MODELS].filter(Boolean);
  return [...new Set(ordered)];
}

function keyError() {
  const e = new Error('La clave de Gemini no es válida. Revísala en Ajustes.');
  e.code = 'key';
  return e;
}

async function generate(parts, { json = false, system = '', history = [] } = {}) {
  const key = await getKey();
  if (!key) { const e = new Error('Falta tu clave gratuita de Gemini.'); e.code = 'nokey'; throw e; }
  if (!navigator.onLine) throw new Error('Sin internet. El análisis necesita conexión; lo demás funciona sin ella.');
  const body = {
    contents: [...history, { role: 'user', parts }],
    generationConfig: { temperature: 0.4, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  const models = await candidateModels(key);
  let lastErr;
  for (const model of models) {
    try {
      const res = await fetch(`${API}/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 400 || res.status === 403) {
        const t = await res.text();
        if (/API key|API_KEY|permission/i.test(t)) throw keyError();
        lastErr = new Error('El modelo rechazó la solicitud.');
        continue;
      }
      if (res.status === 404) { lastErr = new Error('Modelo no disponible'); continue; }
      if (res.status === 429) { lastErr = new Error('Llegaste al límite gratuito por ahora. Espera un minuto (o hasta mañana si es el límite diario).'); continue; }
      if (!res.ok) { lastErr = new Error('Gemini no respondió (' + res.status + ').'); continue; }
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (!text) { lastErr = new Error('Respuesta vacía. Intenta con otra foto.'); continue; }
      await db.set('model', model);
      return text;
    } catch (e) {
      if (e.code === 'key') throw e;
      lastErr = e.message === 'Failed to fetch' ? new Error('No hay conexión con Gemini.') : e;
    }
  }
  throw lastErr || new Error('No se pudo analizar.');
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch (e) { /* sigue */ }
  const m = text.match(/\{[\s\S]*\}/);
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

Analiza la foto y responde SOLO con un JSON con esta forma exacta:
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
    "levels": [0,1,2,3 según la luz que tolera; 0 sin luz, 1 poca, 2 indirecta, 3 sol directo],
    "style": "De piso" | "Vertical" | "Colgante",
    "easy": true,
    "detail": "una frase que la describa",
    "waterDays": 7,
    "feedDays": 30
  }
}
Si la mata está sana, "findings" puede ir vacío. Revisa en especial: exceso o falta de riego, quemaduras de sol, falta de luz, plagas (cochinilla, araña roja, mosca blanca, trips, pulgón), hongos, falta de nutrientes y problemas de raíz o maceta.
Si la foto no muestra una planta, responde {"isPlant": false, "summary": "qué se ve"}.`;

  const text = await generate([{ inline_data: { mime_type: 'image/jpeg', data: base64 } }, { text: prompt }], { json: true, system: EXPERT });
  return parseJSON(text);
}

export async function askAssistant(history, question, imageB64, gardenContext) {
  const system = `${EXPERT}
Responde breve (máximo 8 frases o una lista corta), con pasos concretos. Usa negritas con **asteriscos** solo para lo clave.
Jardín de la persona:
${gardenContext || 'Aún no tiene matas registradas.'}`;
  const parts = [];
  if (imageB64) parts.push({ inline_data: { mime_type: 'image/jpeg', data: imageB64 } });
  parts.push({ text: question });
  const hist = history.slice(-12).map((m) => ({ role: m.role === 'me' ? 'user' : 'model', parts: [{ text: m.text }] }));
  return generate(parts, { system, history: hist });
}

export async function recommend(description) {
  const prompt = `La persona describe su espacio así: "${description}".
Recomienda 4 matas que funcionen ahí. Responde SOLO con JSON:
{"items":[{"commonName":"","latin":"","why":"una frase","care":"riego y luz en una frase","easy":true,"toxic":false}]}`;
  return parseJSON(await generate([{ text: prompt }], { json: true, system: EXPERT }));
}
