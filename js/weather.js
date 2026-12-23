// Clima gratis con Open-Meteo (sin clave ni cuenta). Se guarda 3 horas en el celular.
const KEY = 'broteClima';
let cache = null;
try { cache = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { cache = null; }

export const PLACES = [
  ['interior', 'Interior'],
  ['oficina', 'Oficina con aire'],
  ['balcon', 'Balcón'],
  ['exterior', 'Jardín exterior'],
];
export const isOutside = (p) => p && (p.place === 'balcon' || p.place === 'exterior');
export const getsRain = (p) => isOutside(p) && p.rain !== 'no';

// Deduce el tipo de lugar a partir de lo que la persona escribió en "¿Dónde está?".
export function guessPlace(location = '') {
  const t = location.toLowerCase();
  if (/balc|terraz/.test(t)) return 'balcon';
  if (/patio|jard[ií]n|exterior|antejard|huerta/.test(t)) return 'exterior';
  if (/oficina/.test(t)) return 'oficina';
  return 'interior';
}

export async function searchCity(q) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=es&format=json`);
  const d = await r.json();
  return (d.results || []).map((x) => ({ name: x.name, admin: x.admin1 || '', country: x.country || '', lat: x.latitude, lon: x.longitude }));
}

export function cached() { return cache && cache.data ? cache.data : null; }

export async function loadWeather(city, force = false) {
  if (!city) return null;
  const same = cache && cache.city === `${city.lat},${city.lon}`;
  if (!force && same && Date.now() - cache.at < 3 * 3600e3) return cache.data;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}`
      + '&current=temperature_2m,relative_humidity_2m,precipitation,cloud_cover,weather_code'
      + '&daily=precipitation_sum,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,cloud_cover_mean'
      + '&past_days=3&forecast_days=3&timezone=auto';
    const d = await (await fetch(url, { signal: AbortSignal.timeout(8000) })).json();
    if (!d.daily) throw new Error('sin datos');
    const days = d.daily.time.map((t, i) => ({
      date: t, rain: d.daily.precipitation_sum[i] || 0, tmax: d.daily.temperature_2m_max[i], tmin: d.daily.temperature_2m_min[i],
      hum: d.daily.relative_humidity_2m_mean?.[i] ?? null, cloud: d.daily.cloud_cover_mean?.[i] ?? null,
    }));
    const today = days.findIndex((x) => x.date === localISO());
    const data = {
      city: city.name, at: Date.now(), days, today: today < 0 ? 3 : today,
      now: { temp: d.current?.temperature_2m, hum: d.current?.relative_humidity_2m, rain: d.current?.precipitation, cloud: d.current?.cloud_cover, code: d.current?.weather_code },
    };
    cache = { city: `${city.lat},${city.lon}`, at: Date.now(), data };
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* */ }
    return data;
  } catch {
    return same ? cache.data : null;
  }
}

function localISO(t = Date.now()) {
  const d = new Date(t); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function sky(w) {
  if (!w) return null;
  const c = w.now.code ?? 0;
  if (c >= 95) return { icon: '⛈️', txt: 'tormenta' };
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { icon: '🌧️', txt: 'lluvia' };
  if (c === 45 || c === 48) return { icon: '🌫️', txt: 'neblina' };
  if ((w.now.cloud ?? 0) >= 70 || c === 3) return { icon: '☁️', txt: 'nublado' };
  if ((w.now.cloud ?? 0) >= 30 || c === 2) return { icon: '⛅', txt: 'parcialmente nublado' };
  return { icon: '☀️', txt: 'soleado' };
}

// Último día con lluvia fuerte (≥ 5 mm) en los últimos 3 días: para matas de afuera cuenta como riego.
export function lastRain(w, min = 5) {
  if (!w) return null;
  for (let i = w.today; i >= 0; i--) if (w.days[i] && w.days[i].rain >= min) return new Date(w.days[i].date + 'T12:00:00').getTime();
  return null;
}

// Consejo del día para una mata según el clima y dónde está.
export function adviceFor(p, w, spName = 'tu mata') {
  if (!w) return null;
  const t = w.days[w.today] || {}; const y = w.days[w.today - 1] || {};
  const name = spName.toLowerCase();
  if (isOutside(p)) {
    if (p.rain !== 'no' && (y.rain || 0) + (t.rain || 0) >= 5) return { icon: '🌧️', text: `Llovió en ${w.city} (${Math.round((y.rain || 0) + (t.rain || 0))} mm): no hace falta regar ${name} hoy.` };
    const next = w.days[w.today + 1] || {};
    if (p.rain !== 'no' && (next.rain || 0) >= 5) return { icon: '🌦️', text: `Mañana se espera lluvia en ${w.city}. Si la tierra no está seca, espera.` };
    if ((t.tmax || 0) >= 28) return { icon: '🔥', text: `Hace calor en ${w.city} (${Math.round(t.tmax)}°). Revisa la tierra: puede secarse antes.` };
    if ((t.tmin ?? 10) <= 4) return { icon: '🥶', text: `Noche fría en ${w.city} (${Math.round(t.tmin)}°). Si es delicada, entra la maceta o cúbrela.` };
  }
  if (p.place === 'oficina') return { icon: '❄️', text: 'El aire acondicionado seca el ambiente. Revisa la tierra y rocía las hojas si se ven secas.' };
  if ((t.cloud ?? 0) >= 70 || (w.now.cloud ?? 0) >= 80) return { icon: '☁️', text: `Hoy ha estado bastante nublado en ${w.city}. Revisa la humedad de la tierra antes de regar ${name}.` };
  if ((t.hum ?? 60) < 45) return { icon: '💨', text: `El aire está seco en ${w.city} (${Math.round(t.hum)} %). Si tiene hojas finas, rocíalas o agrúpala con otras.` };
  if ((t.tmax || 0) >= 27) return { icon: '☀️', text: `Día caluroso en ${w.city}. Revisa la tierra antes de la fecha de riego.` };
  return null;
}
