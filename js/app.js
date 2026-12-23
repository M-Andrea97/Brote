import { CATALOG, LIGHT_LEVELS, SHAPES, ncsuLink, speciesTags, FINDER_TAGS } from './catalog.js';
import { db, uid, savePhoto, photoURL, photoBase64, blobToBase64, exportAll, importAll, wipeAll, askPersistence, onLocalChange, DEMO } from './db.js';
import { seedShowcase } from './demo.js';
import { tidy, identifyPhoto, analyzePhoto, askAssistant, recommend, usage, careFor } from './ai.js';
import { LOGO, HERO, plantArt, hashCode, I, mascot } from './art.js';
import { PLACES, isOutside, guessPlace, searchCity, cached as wxCached, loadWeather, sky, lastRain, adviceFor } from './weather.js';
import { cloudConfig, isConnected, startAnonymous, useLinkCode, googleLogin, createLinkCode, refreshInfo, logout as cloudLogout, syncNow } from './sync.js';

const DAY = 864e5;
const $view = document.getElementById('view');
// La cámara se pide una sola vez: al salir del escáner solo se pausa y se reutiliza al volver.
let camStream = null;
let camTimer = null;
const camAlive = () => camStream && camStream.getVideoTracks().some((t) => t.readyState === 'live');
function pauseCamera() {
  if (!camStream) return;
  camStream.getTracks().forEach((t) => { t.enabled = false; });
  clearTimeout(camTimer);
  camTimer = setTimeout(stopCamera, 10 * 60 * 1000); // se apaga del todo tras 10 min sin usarla
}
function stopCamera() { clearTimeout(camTimer); if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; } }
async function getCamera() {
  if (camAlive()) { clearTimeout(camTimer); camStream.getTracks().forEach((t) => { t.enabled = true; }); return camStream; }
  camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
  return camStream;
}
const state = { scan: null, pendingScan: null, finder: { level: 2, shape: 'Todas', easy: false, fav: false, q: '', tags: [] }, guideTab: 'mine', chatImage: null };

// ---------------- Utilidades ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const startOfDay = (ts = Date.now()) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysFromToday = (ts) => Math.round((startOfDay(ts) - startOfDay()) / DAY);
const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const fmtDate = (ts, opts = { day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat('es-CO', opts).format(ts);
const todayLabel = () => cap(new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }).format(Date.now()));
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function relDays(ts) {
  const d = daysFromToday(ts);
  if (d === 0) return 'hoy';
  if (d === -1) return 'ayer';
  if (d === 1) return 'mañana';
  if (d < 0) return `hace ${-d} días`;
  return `en ${d} días`;
}

function dueLabel(days) {
  // Tono acompañante: "revisar" en vez de "atrasado".
  if (days < 0) return days >= -2 ? { text: 'Hoy le toca', cls: 'warn' } : { text: `Te espera hace ${-days} días`, cls: 'danger' };
  if (days === 0) return { text: 'Hoy le toca', cls: 'warn' };
  if (days === 1) return { text: 'Mañana', cls: '' };
  return { text: `En ${days} días`, cls: '' };
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 2600);
}

function md(text) {
  const lines = esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split('\n');
  let html = '', inList = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (/^[-*•]\s+/.test(l)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${l.replace(/^[-*•]\s+/, '')}</li>`;
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      if (l) html += `<p>${l}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return `<div class="md">${html}</div>`;
}

// ---------------- Hojas inferiores ----------------
function sheet(html, onMount) {
  const root = document.getElementById('sheet-root');
  root.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div><button class="sheet-x" aria-label="Cerrar">${I.x || '✕'}</button>${html}</div>`;
  const close = () => { root.innerHTML = ''; };
  root.querySelector('.sheet-backdrop').onclick = close;
  root.querySelector('.sheet-x').onclick = close;
  // Deslizar hacia abajo desde arriba de la ventana también la cierra.
  const sh = root.querySelector('.sheet'); let y0 = null, dy = 0;
  sh.addEventListener('touchstart', (e) => { y0 = sh.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  sh.addEventListener('touchmove', (e) => { if (y0 === null) return; dy = e.touches[0].clientY - y0; if (dy > 0) sh.style.transform = `translate(-50%, ${dy}px)`; }, { passive: true });
  sh.addEventListener('touchend', () => { if (y0 === null) return; if (dy > 110) close(); else sh.style.transform = ''; y0 = null; });
  onMount && onMount(root.querySelector('.sheet'), close);
  return close;
}

function confirmSheet(title, text, ok = 'Sí', danger = false) {
  return new Promise((resolve) => {
    sheet(`<h2>${esc(title)}</h2><p class="lead">${esc(text)}</p>
      <div class="stack"><button class="btn btn-block ${danger ? 'btn-danger' : 'btn-dark'}" data-ok>${esc(ok)}</button>
      <button class="btn btn-block btn-soft" data-no>Cancelar</button></div>`, (el, close) => {
      el.querySelector('[data-ok]').onclick = () => { close(); resolve(true); };
      el.querySelector('[data-no]').onclick = () => { close(); resolve(false); };
    });
  });
}

function pickPhoto() {
  return new Promise((resolve) => {
    const cam = document.getElementById('file-camera');
    const gal = document.getElementById('file-gallery');
    const handle = (input) => {
      input.value = '';
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    };
    sheet(`<h2>Agregar foto</h2><p class="lead">Busca buena luz y que se vean bien las hojas.</p>
      <div class="stack"><button class="btn btn-dark btn-block" data-cam>${I.camera} Tomar foto</button>
      <button class="btn btn-soft btn-block" data-gal>${I.image} Elegir de la galería</button></div>`, (el, close) => {
      el.querySelector('[data-cam]').onclick = () => { close(); handle(cam); };
      el.querySelector('[data-gal]').onclick = () => { close(); handle(gal); };
    });
  });
}

// ---------------- Datos ----------------
async function allSpecies() {
  const custom = await db.all('species');
  const map = new Map(CATALOG.map((s) => [s.id, { ...s, source: 'catalog' }]));
  for (const s of custom) map.set(s.id, { ...(map.get(s.id) || {}), ...s });
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

async function speciesById(id) {
  if (!id) return null;
  return (await db.get('species', id)) || CATALOG.find((s) => s.id === id) || null;
}

async function findSpecies(latin, name) {
  const list = await allSpecies();
  const l = (latin || '').toLowerCase().trim();
  const n = (name || '').toLowerCase().trim();
  const genus = l.split(' ')[0];
  return list.find((s) => s.latin.toLowerCase() === l)
    || list.find((s) => n && s.name.toLowerCase() === n)
    || (l.split(' ').length > 1 ? null : list.find((s) => genus && s.latin.toLowerCase().startsWith(genus + ' ')))
    || null;
}

async function ensureSpeciesFromScan(r) {
  const found = await findSpecies(r.latin, r.commonName);
  if (found) return found;
  const c = r.care || {};
  const sp = {
    id: slug(r.latin || r.commonName) || uid(),
    name: cap(r.commonName || r.latin),
    latin: r.latin || '',
    levels: Array.isArray(c.levels) && c.levels.length ? c.levels.filter((n) => n >= 0 && n <= 3) : [2],
    easy: !!c.easy,
    style: SHAPES.includes(c.style) && c.style !== 'Todas' ? c.style : 'De piso',
    detail: c.detail || '',
    light: c.light || '', water: c.water || '', humidity: c.humidity || '', soil: c.soil || '', feed: c.feed || '',
    toxic: !!c.toxic, toxicNote: c.toxicNote || '',
    problems: Array.isArray(c.problems) ? c.problems : [],
    waterDays: clampDays(c.waterDays, 7), feedDays: clampDays(c.feedDays, 30),
    source: 'ia', created: Date.now(), ncsu: false,
  };
  await db.put('species', sp);
  return sp;
}

// Riego recomendado según la especie, ajustado por la luz que recibe.
function recommendedWater(sp, light) {
  if (!sp) return null;
  let d = sp.waterDays || 7;
  const max = Math.max(...(sp.levels && sp.levels.length ? sp.levels : [2]));
  if (light === 3 && max < 3) d = d * 0.8;      // más sol del que suele tener: se seca antes
  if (light <= 1 && max >= 2) d = d * 1.25;    // poca luz: tarda más en secarse
  return Math.max(1, Math.round(d));
}
function lightNote(sp, light) {
  if (!sp) return '';
  const max = Math.max(...(sp.levels && sp.levels.length ? sp.levels : [2]));
  if (light === 3 && max < 3) return ' Ajustado un poco porque recibe sol directo.';
  if (light <= 1 && max >= 2) return ' Ajustado porque recibe poca luz.';
  return '';
}

function clampDays(v, def) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 && n < 400 ? n : def;
}

async function plants() {
  return (await db.all('plants')).sort((a, b) => a.created - b.created);
}

function nextDue(p, kind) {
  const every = kind === 'water' ? p.waterEvery : p.feedEvery;
  if (!every) return null;
  let base = kind === 'water' ? p.lastWatered : (p.lastFed || p.created);
  // Matas de balcón o exterior: una lluvia fuerte cuenta como riego.
  // Solo si recibe la lluvia directamente (un balcón cubierto no cuenta).
  if (kind === 'water' && isOutside(p) && p.rain !== 'no') { const r = lastRain(wxCached(), p.rain === 'aveces' ? 10 : 5); if (r && (!base || r > base)) base = r; }
  let due = base ? startOfDay(base) + every * DAY : startOfDay();
  if (kind === 'water' && p.snoozeWater && p.snoozeWater > due) due = startOfDay(p.snoozeWater);
  return due;
}

async function tasks(horizon = 0) {
  const out = [];
  for (const p of await plants()) {
    for (const kind of ['water', 'feed']) {
      const due = nextDue(p, kind);
      if (due === null) continue;
      const days = daysFromToday(due);
      if (days <= horizon) out.push({ plant: p, kind, due, days });
    }
  }
  return out.sort((a, b) => a.due - b.due || (a.kind === 'water' ? -1 : 1));
}

async function lastScan(plantId) {
  const ev = await db.eventsFor(plantId);
  return ev.find((e) => e.type === 'scan') || null;
}

async function logCare(plant, kind, when = Date.now()) {
  const p = await db.get('plants', plant.id);
  if (kind === 'water') { p.lastWatered = when; p.snoozeWater = null; }
  if (kind === 'feed') p.lastFed = when;
  await db.put('plants', p);
  await db.put('events', { id: uid(), plantId: p.id, type: kind, date: when });
  updateBadge();
  if (when > Date.now() - 60000) cheer(kind === 'water' ? ['¡Qué buena mano! 💧', `${p.name}: ¡gracias por regarme! 💧`, '¡Gracias por el agüita! 💧'][Math.floor(Math.random() * 3)] : `${p.name}: ¡gracias por el abono! 🌱`);
  if (kind === 'water') await learnDrying(p);
  return p;
}

// Brote aprende cuánto tarda en secarse la tierra de cada mata en tu casa (riegos + revisiones "aún húmeda").
async function learnDrying(p) {
  const ws = (await db.eventsFor(p.id)).filter((e) => e.type === 'water').map((e) => e.date).sort((a, b) => a - b);
  if (ws.length < 4) return;
  const gaps = ws.slice(-5).map((t, i, a) => (i ? (t - a[i - 1]) / DAY : null)).filter((g) => g && g > 0.5 && g < 60);
  if (gaps.length < 3) return;
  const avg = Math.round(gaps.reduce((x, y) => x + y, 0) / gaps.length);
  const pl = await db.get('plants', p.id);
  pl.learnedEvery = Math.abs(avg - pl.waterEvery) >= 2 ? avg : null;
  await db.put('plants', pl);
}

// ¿Cómo encontraste la tierra?
async function soilSheet(plant, done) {
  const p = await db.get('plants', plant.id);
  const sp = await speciesById(p.speciesId);
  const since = p.lastWatered ? Math.floor((Date.now() - p.lastWatered) / DAY) : null;
  sheet(`<div class="soil-img">${await plantImg(p)}</div>
    <h2 class="center">🌿 Revisemos a ${esc(p.name)}</h2>
    <p class="lead center">${since !== null ? `Han pasado ${plural(since, 'día', 'días')} desde su último riego. ` : ''}¿Cómo sientes la tierra?</p>
    <p class="hint center" style="margin:-6px 0 14px">Toca la tierra con un dedo, unos 2–3 cm hacia adentro.</p>
    <div class="soil-opts">
      <button data-s="wet"><span>💧</span><b>Todavía está húmeda</b><small>Te recuerdo revisarla en unos días</small></button>
      <button data-s="dry"><span>🌱</span><b>Está seca</b><small>Te digo cómo regarla</small></button>
      <button data-s="done"><span>✅</span><b>Ya la regué</b><small>Lo anoto en su historial</small></button>
      <button data-s="later"><span>⏰</span><b>La reviso después</b><small>Te la recuerdo mañana</small></button>
    </div>`, (el, close) => {
    el.querySelectorAll('[data-s]').forEach((b) => b.onclick = async () => {
      const k = b.dataset.s;
      const pl = await db.get('plants', p.id);
      if (k === 'wet') {
        const n = Math.max(1, Math.round((pl.waterEvery || 7) * 0.3));
        pl.snoozeWater = startOfDay() + n * DAY; await db.put('plants', pl);
        await db.put('events', { id: uid(), plantId: p.id, type: 'check', date: Date.now(), note: 'La tierra seguía húmeda.' });
        close(); cheer(`${p.name}: ¡todavía tengo agüita! Vuelve en ${plural(n, 'día', 'días')} 💧`); updateBadge(); done && done(); return;
      }
      if (k === 'later') { pl.snoozeWater = startOfDay() + DAY; await db.put('plants', pl); close(); toast(`${p.name}: te espero mañana ⏰`); updateBadge(); done && done(); return; }
      if (k === 'done') { close(); await logCare(pl, 'water'); done && done(); return; }
      // Seca: recomendación de riego de su especie
      el.innerHTML = `<div class="grab"></div><h2>💧 Hora de regar a ${esc(p.name)}</h2>
        <p class="lead">${esc(sp?.water || 'Riega despacio hasta que salga un poco de agua por los huecos de la maceta.')}</p>
        ${pl.drainage === 'no' ? '<div class="banner danger-soft">⚠️ <span>Su maceta no tiene huecos: riega poco y bota el agua que quede abajo para que no se pudran las raíces.</span></div>' : '<p class="small">Bota el agua que quede en el plato después de 15 minutos.</p>'}
        <button class="btn btn-dark btn-block" data-ok style="margin-top:12px">${I.check} Listo, la regué</button>`;
      el.querySelector('[data-ok]').onclick = async () => { close(); await logCare(pl, 'water'); done && done(); };
    });
  });
}

async function updateBadge() {
  const due = await agendaItems(0);
  document.querySelector('.tab-dot').hidden = due.length === 0;
}

const TASK_TEXT = { water: 'Revisar', feed: 'Abonar' };
const EVENT = {
  water: { label: 'Riego', icon: I.water },
  feed: { label: 'Abono', icon: I.feed },
  turn: { label: 'Giraste la maceta', icon: I.turn },
  scan: { label: 'Revisión con escáner', icon: I.scan },
  note: { label: 'Nota', icon: I.note },
  photo: { label: 'Foto nueva', icon: I.camera },
  leaf: { label: '¡Hoja nueva! 🌿', icon: I.sprout },
  height: { label: 'Altura', icon: I.trend },
  check: { label: 'Revisión de tierra', icon: I.water },
  flower: { label: 'Floración 🌸', icon: I.sprout },
  created: { label: 'Llegó a tu jardín', icon: I.sprout },
};

function statusCls(status) {
  if (!status) return '';
  if (/grave/i.test(status)) return 'danger';
  if (/atenci/i.test(status)) return 'warn';
  return 'ok';
}

async function plantImg(p) {
  const url = await photoURL(p.photoId);
  if (url) return `<img src="${url}" alt="${esc(p.name)}" loading="lazy">`;
  const sp = await speciesById(p.speciesId);
  return plantArt(sp?.style, hashCode(p.id));
}

async function speciesImg(sp) {
  const mine = (await plants()).find((p) => p.speciesId === sp.id && p.photoId);
  if (mine) return `<img src="${await photoURL(mine.photoId)}" alt="">`;
  return sp.latin ? wikiSlot(sp.latin, sp.style, hashCode(sp.id)) : plantArt(sp.style, hashCode(sp.id));
}

// ---------------- Fotos de referencia (Wikipedia) ----------------
const WIKI_KEY = 'wikiFotos2';
let wikiCache = {};
try { wikiCache = JSON.parse(localStorage.getItem(WIKI_KEY) || '{}'); } catch (e) { wikiCache = {}; }
async function wikiPhoto(latin) {
  const name = (latin || '').trim();
  if (!name) return null;
  if (name in wikiCache) return wikiCache[name];
  // Foto concreta de Wikimedia Commons (cuando el artículo de Wikipedia no trae foto).
  if (name.startsWith('File:')) {
    try {
      const d = await (await fetch(`https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&titles=${encodeURIComponent(name)}&prop=imageinfo&iiprop=url&iiurlwidth=640`)).json();
      const u = Object.values(d.query?.pages || {})[0]?.imageinfo?.[0]?.thumburl || null;
      wikiCache[name] = u; return u;
    } catch { return null; }
  }
  let url = null;
  for (const lang of ['en', 'es']) {
    try {
      const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.replace(/ /g, '_'))}`);
      if (!res.ok) continue;
      const d = await res.json();
      const src = d.thumbnail?.source || d.originalimage?.source;
      if (src) { url = src; break; }
    } catch (e) { /* sin internet */ return null; }
  }
  wikiCache[name] = url;
  try { localStorage.setItem(WIKI_KEY, JSON.stringify(wikiCache)); } catch (e) { /* */ }
  return url;
}
const wikiSlot = (latin, style, seed) => `<div class="wimg" data-latin="${esc(latin || '')}">${plantArt(style, seed)}</div>`;
// Las fotos de referencia se cargan solo cuando la tarjeta aparece en pantalla (con 600+ especies, no todas de golpe).
async function loadWikiInto(el) {
  if (el.dataset.done) return;
  el.dataset.done = '1';
  const url = await wikiPhoto(el.dataset.latin);
  if (!url) return;
  const img = new Image();
  img.alt = ''; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
  img.onload = () => { el.innerHTML = ''; el.appendChild(img); el.classList.add('has-photo'); };
  const big = /\/\d+px-/.test(url) ? url.replace(/\/\d+px-/, '/500px-') : url;
  img.onerror = () => { if (img.src !== url) img.src = url; };
  img.src = big;
}
const wikiObserver = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { wikiObserver.unobserve(e.target); loadWikiInto(e.target); }
}, { rootMargin: '300px 0px' }) : null;
function hydrateWiki(root = $view) {
  root.querySelectorAll('.wimg[data-latin]:not([data-done])').forEach((el) => { if (wikiObserver) wikiObserver.observe(el); else loadWikiInto(el); });
}

// ---------------- Recomendaciones según tu jardín ----------------
async function recommendForMe(limit = 8) {
  const mine = await plants();
  if (!mine.length) return [];
  const all = await allSpecies();
  const byId = new Map(all.map((x) => [x.id, x]));
  const owned = mine.map((p) => ({ p, sp: byId.get(p.speciesId) })).filter((x) => x.sp);
  const ownedIds = new Set(owned.map((x) => x.sp.id));
  const lights = mine.map((p) => p.light ?? 2);
  const easyShare = owned.length ? owned.filter((x) => x.sp.easy).length / owned.length : 0.5;
  const petSafe = owned.length && owned.every((x) => !x.sp.toxic);
  const styles = {};
  owned.forEach((x) => { styles[x.sp.style] = (styles[x.sp.style] || 0) + 1; });
  const favStyle = Object.entries(styles).sort((a, b) => b[1] - a[1])[0]?.[0];
  const pr = await getProfile();
  const out = [];
  for (const sp of all) {
    if (ownedIds.has(sp.id) || !sp.latin) continue;
    if ((hasPets(pr) || pr.kids) && sp.toxic) continue; // hogar con mascotas o niños: solo seguras
    let score = 0; let reason = '';
    const lightMatch = owned.find((x) => (sp.levels || []).includes(x.p.light ?? 2));
    if (lightMatch) { score += 3; reason = `Aguanta la misma luz que tu ${lightMatch.p.name}.`; }
    else if (lights.some((l) => (sp.levels || []).includes(l))) score += 2;
    else score -= 3;
    const genus = sp.latin.split(' ')[0];
    const relative = owned.find((x) => x.sp.latin && x.sp.latin.split(' ')[0] === genus);
    if (relative) { score += 2; reason = `Es pariente de tu ${relative.p.name}: se cuida parecido.`; }
    if (favStyle && sp.style === favStyle) score += 1;
    if (easyShare >= 0.6 && sp.easy) { score += 1.5; if (!reason) reason = 'Fácil de cuidar, como las que ya tienes.'; }
    if (easyShare < 0.4 && !sp.easy) score += 0.5;
    if (pr.exp === 'principiante' && sp.easy) score += 1;
    if (pr.time === 'poco' && (sp.waterDays || 7) >= 10) { score += 1; if (!reason) reason = 'Pide poco tiempo: riego cada 10 días o más.'; }
    if ((hasPets(pr) || pr.kids) && !reason) reason = `Segura para tus ${petWho(pr)}.`;
    if (petSafe) { if (sp.toxic) score -= 2; else { score += 1; if (!relative) reason = reason ? reason.replace(/\.$/, '') + ' y es segura con mascotas.' : 'Segura con mascotas, como tus matas.'; } }
    score += ((hashCode(sp.id + new Date().toDateString()) >>> 0) % 100) / 400; // variedad diaria
    out.push({ sp, score, reason: reason || 'Encaja con tu espacio.' });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

async function recoStrip(limit = 8) {
  const recs = await recommendForMe(limit);
  if (!recs.length) return '';
  return `<div class="reco">${recs.map((r) => `<a class="reco-card" href="#/guia/${r.sp.id}"><div class="ph">${wikiSlot(r.sp.latin, r.sp.style, hashCode(r.sp.id))}</div><div class="b"><h3>${esc(r.sp.name)}</h3><p>${esc(r.reason)}</p></div></a>`).join('')}</div>`;
}

// ---------------- Router ----------------
const routes = [
  [/^\/?$/, viewGarden],
  [/^\/agenda$/, viewAgenda],
  [/^\/escanear$/, viewScan],
  [/^\/guias$/, viewGuides],
  [/^\/guia\/(.+)$/, viewGuide],
  [/^\/mata\/(.+)$/, viewPlant],
  [/^\/nueva$/, (q) => viewForm(null, q)],
  [/^\/editar\/(.+)$/, (q, id) => viewForm(id, q)],
  [/^\/encuentra$/, viewFinder],
  [/^\/asistente$/, viewAssistant],
  [/^\/ajustes$/, viewSettings],
  [/^\/comparar\/(.+)$/, viewCompare],
  [/^\/sos$/, viewSOS],
  [/^\/logros$/, viewAchievements],
  [/^\/crecimiento\/(.+)$/, viewGrowth],
  [/^\/vacaciones$/, viewVacation],
  [/^\/luz$/, viewLight],
  [/^\/album$/, viewAlbum],
  [/^\/explorar$/, viewExplore],
  [/^\/perfil$/, viewProfile],
  [/^\/vivero$/, viewNursery],
  [/^\/resumen$/, viewSummary],
  [/^\/clinica$/, viewClinic],
  [/^\/mellevo$/, viewTakeHome],
  [/^\/clinica\/(.+)$/, viewPest],
  [/^\/vivero\/(.+)$/, viewCutting],
  [/^\/hallazgo\/(.+)$/, viewSighting],
];

async function router() {
  pauseCamera();
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = hash.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const tab = path.startsWith('/agenda') ? 'agenda' : (path.startsWith('/escanear') || path.startsWith('/mellevo')) ? 'escanear'
    : /^\/(explorar|guia|encuentra|album|hallazgo|clinica|luz)/.test(path) ? 'explorar'
    : /^\/(perfil|ajustes|logros|resumen|vivero|vacaciones)/.test(path) ? 'perfil'
    : (path === '/' || /^\/(mata|nueva|editar|comparar|crecimiento|sos)/.test(path)) ? 'jardin' : '';
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  const fab = document.getElementById('fab');
  if (fab) {
    fab.hidden = /^\/(asistente|nueva|editar|escanear|ajustes|comparar|sos|luz|vacaciones|crecimiento|album|hallazgo)/.test(path);
    const pm = path.match(/^\/mata\/([^/?]+)/);
    fab.setAttribute('href', pm ? `#/asistente?plant=${pm[1]}` : '#/asistente');
    fab.setAttribute('aria-label', pm ? 'Pregúntale a Brote sobre esta mata' : 'Pregúntale al asistente de Brote');
  }
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      try { await fn(query, ...m.slice(1).map(decodeURIComponent)); }
      catch (e) { console.error(e); $view.innerHTML = `<div class="empty"><h3>Algo salió mal</h3><p>${esc(e.message)}</p><a class="btn btn-soft" href="#/">Volver al jardín</a></div>`; }
      window.scrollTo(0, 0);
      return;
    }
  }
  location.hash = '#/';
}

function render(html) {
  $view.innerHTML = html;
  setTimeout(() => hydrateWiki($view), 0);
  $view.style.animation = 'none'; void $view.offsetWidth; $view.style.animation = '';
}

const backBar = (href = '#/', right = '') => `<div class="topbar"><a class="back" href="${href}" data-back>${I.back} Volver</a>${right}</div>`;

function wireBack() { /* los botones Volver usan su enlace directo */ }

// ---------------- Jardín ----------------
async function viewGarden() {
  const list = await plants();
  const due = await tasks(0);
  const hasDemo = list.some((p) => p.demo);

  let heroTitle = 'Aquí empieza tu jardín';
  let heroTasks = '';
  if (list.length) {
    if (due.length) {
      const names = [...new Set(due.map((t) => t.plant.id))].length;
      heroTitle = `Hoy toca cuidar ${plural(names, 'mata', 'matas')}`;
      heroTasks = `<div class="hero-tasks">${due.slice(0, 3).map((t) => `<a href="#/mata/${t.plant.id}">${t.kind === 'water' ? '💧' : '🌱'} ${TASK_TEXT[t.kind]} ${esc(t.plant.name)} →</a>`).join('')}${due.length > 3 ? `<span>y ${due.length - 3} más…</span>` : ''}</div>`;
    } else {
      heroTitle = 'Tu jardín está al día';
    }
  }

  // Mi casa verde: espacios y filtros del jardín
  const spaceOf = (p) => (p.location || 'Sin espacio').trim().replace(/^\w/, (c) => c.toUpperCase());
  const todayItems = await agendaItems(0);
  const scans = {}; for (const p of list) scans[p.id] = await lastScan(p.id);
  const needs = (p) => todayItems.some((t) => t.plant && t.plant.id === p.id);
  const sickP = (p) => scans[p.id] && statusCls(scans[p.id].data?.status) !== 'ok';
  const spaces = {};
  for (const p of list) { const k = spaceOf(p); (spaces[k] ||= []).push(p); }
  const gf = state.gardenFilter || 'all';
  const shown = list.filter((p) => gf === 'all' ? true : gf === 'check' ? needs(p) : gf === 'rec' ? (p.recovery && !p.recovery.done) || sickP(p) : gf === 'fav' ? p.fav : spaceOf(p) === gf);
  const spaceIcon = (k) => /sala/i.test(k) ? '🛋️' : /balc|terraz/i.test(k) ? '☀️' : /cuarto|habita|dormi|alcoba/i.test(k) ? '🛏️' : /estudio|oficina/i.test(k) ? '💻' : /cocina/i.test(k) ? '🍳' : /baño/i.test(k) ? '🛁' : /jard|patio/i.test(k) ? '🌳' : /ventana/i.test(k) ? '🪟' : '🏠';
  const spaceStrip = Object.keys(spaces).length > 1 ? `<div class="section-title"><h2 style="font-size:22px">Mi casa verde</h2></div><div class="spaces">${Object.entries(spaces).map(([k, ps]) => { const n = ps.filter(needs).length, r = ps.filter((x) => x.recovery && !x.recovery.done).length; return `<button class="space ${gf === k ? 'on' : ''}" data-gf="${esc(k)}"><span>${spaceIcon(k)}</span><b>${esc(k)}</b><small>${plural(ps.length, 'mata', 'matas')}</small><em class="${r ? 'rec' : n ? 'chk' : 'ok'}">${r ? `${r} en recuperación` : n ? `${n} por revisar` : 'Todas al día'}</em></button>`; }).join('')}</div>` : '';
  const filterChips = list.length > 2 ? `<div class="gfilters">${[['all', 'Todas'], ['check', 'Por revisar'], ['rec', 'Necesitan atención'], ['fav', '♥ Favoritas']].map(([k, l]) => `<button data-gf="${k}" class="${gf === k ? 'on' : ''}">${l}</button>`).join('')}${!['all', 'check', 'rec', 'fav'].includes(gf) ? `<button class="on" data-gf="all">${esc(gf)} ✕</button>` : ''}</div>` : '';
  let cards = '';
  for (const p of shown) {
    const sp = await speciesById(p.speciesId);
    const w = nextDue(p, 'water');
    const lab = w !== null ? dueLabel(daysFromToday(w)) : null;
    const scan = scans[p.id];
    cards += `<a class="pcard" href="#/mata/${p.id}">
      <div class="ph">${await plantImg(p)}${p.recovery && !p.recovery.done ? '<span class="chip status-dot warn">🩺 En recuperación</span>' : scan ? `<span class="chip status-dot ${statusCls(scan.data?.status)}">${esc(scan.data?.status || '')}</span>` : ''}${p.fav ? '<span class="fav-dot">♥</span>' : ''}${p.demo ? '<span class="demo-tag">Ejemplo</span>' : ''}</div>
      <div class="body"><h3>${esc(p.name)}</h3><p>${esc(sp?.name || 'Especie por descubrir')}${p.location ? ' · ' + esc(p.location) : ''}</p>
      ${lab ? `<span class="chip ${lab.cls}">${I.water} ${lab.text}</span>` : ''}</div></a>`;
  }

  const connected = await isConnected();
  const empty = !list.length;
  const wx = wxCached();
  const wxNow = wx && sky(wx) ? { ...sky(wx), temp: wx.now.temp, city: wx.city } : null;
  let homeTip = null;
  if ((await getRem()).weather) for (const t of due) { if (t.kind !== 'water') continue; const sp = await speciesById(t.plant.speciesId); homeTip = adviceFor(t.plant, wx, sp?.name || t.plant.name); if (homeTip) break; }
  const city = await db.setting('city', null);
  const sickList = [];
  for (const p of list) { const sc = await lastScan(p.id); if (sc && statusCls(sc.data?.status) !== 'ok') sickList.push({ p, cls: statusCls(sc.data?.status) }); }
  sickList.sort((a, b) => (a.cls === 'danger' ? 0 : 1) - (b.cls === 'danger' ? 0 : 1));
  const sick = sickList.length;
  const ms = await mascotState({ list, due, sickList, empty });
  const mood = ms.mood, phrase = ms.text;
  const sos = await sosTasks();
  const pr = await getProfile();
  const hr = new Date().getHours();
  const greet = hr < 12 ? 'Buenos días' : hr < 19 ? 'Buenas tardes' : 'Buenas noches';
  const showAll = state.showAllPlants || list.length <= 8;
  const todayHTML = await (async () => {
    if (empty) return '';
    const rows = await Promise.all(todayItems.slice(0, 4).map(async (t) => `<div class="row"><div class="thumb">${t.plant ? await plantImg(t.plant) : t.cutting ? await cuttingImg(t.cutting) : ''}</div><div class="grow"><div class="title">${t.icon} ${esc(t.title)}</div><div class="sub">${esc(t.sub)}</div></div><button class="done-btn" data-ti="${todayItems.indexOf(t)}" aria-label="Hacer: ${esc(t.title)}">${I.check}</button></div>`));
    const rec = await emotionalCards(list, 'rec');
    return `<div class="section-title"><h2 style="font-size:22px">Tu jardín hoy</h2>${todayItems.length ? '<span class="spacer"></span><a class="btn btn-sm btn-ghost" href="#/agenda">Ver agenda</a>' : ''}</div>
      ${todayItems.length ? `<div class="list">${rows.join('')}</div>${todayItems.length > 4 ? `<a class="more-link" href="#/agenda">y ${todayItems.length - 4} más en la agenda →</a>` : ''}` : '<div class="calm">🌿 <span><b>Hoy no te piden nada.</b> Buen día para mirarlas un rato.</span></div>'}
      ${rec}`;
  })();
  render(`
    <div class="topbar"><a class="brand" href="#/">${LOGO}<b>Brote</b></a>
      <div style="display:flex;gap:8px;align-items:center">${wxNow ? `<span class="wx-chip">${wxNow.icon} ${Math.round(wxNow.temp)}° ${esc(wxNow.city)}</span>` : ''}</div></div>
    <section class="hero${empty ? ' hero-first' : ''}">
      <div class="hero-date">${I.cal} ${todayLabel()}</div>
      <h1>${empty ? 'Aquí empieza tu jardín' : `${greet}${pr.name ? `, ${esc(pr.name)}` : ''} 🌱`}</h1>
      ${empty ? '<p class="hero-lead">Identifica tus matas y descubre cómo cuidarlas con recomendaciones personalizadas.</p><a class="btn btn-dark" href="#/escanear">' + I.scan + ' Escanear mi primera mata</a>'
        : `<p class="hero-lead">${plural(list.length, 'mata', 'matas')} en tu hogar · ${todayItems.length ? `${plural(todayItems.length, 'cosa', 'cosas')} para hoy` : 'todo al día'}${wxNow ? ` · ${wxNow.txt} en ${esc(wxNow.city)}` : ''}</p>`}
      ${ms.link ? `<a class="hero-mascot tap" href="${ms.link}" aria-label="${esc(phrase)}">${mascot(mood)}<span class="bubble ${mood === 'worried' ? 'alert' : ''}">${esc(phrase)}</span></a>` : `<div class="hero-mascot">${mascot(mood)}<span class="bubble">${esc(phrase)}</span></div>`}
    </section>
    ${installHint()}
    ${!empty && homeTip ? `<div class="wx-tip"><span>${homeTip.icon}</span><p>${esc(homeTip.text)}</p></div>` : ''}
    ${!empty && !city ? `<button class="wx-ask" data-city><span>🌦️</span><span><b>¿En qué ciudad están tus matas?</b>Brote ajusta el riego con el clima de cada día.</span></button>` : ''}
    ${empty ? `
      <div class="first-steps">
        <a href="#/nueva">${I.plus}<span><b>Agregarla a mano</b>Si ya sabes qué mata es</span></a>
        <a href="#/encuentra">${I.sprout}<span><b>Encuentra tu mata</b>Ideas según tu espacio</span></a>
      </div>
      <p class="center small muted" style="margin-top:14px">¿Quieres ver cómo funciona? <button class="link-btn" data-demo>Mira un jardín de ejemplo</button></p>
      <p class="tagline">Todos podemos tener buena mano para las matas. 🌱</p>` : `
    ${todayHTML}
    <div class="quick4">
      <a href="#/escanear"><span>${I.scan}</span><b>Escanear</b></a>
      <a href="#/sos"><span>🩺</span><b>SOS</b></a>
      <a href="#/nueva"><span>${I.plus}</span><b>Añadir</b></a>
      <a href="#/luz"><span>☀️</span><b>Medir luz</b></a>
    </div>
    <div class="section-title"><h2>Mis matas</h2><span class="count">${list.length}</span></div>
    ${spaceStrip.replace(/<div class="section-title">.*?<\/div>/, '')}
    ${filterChips}
    ${hasDemo ? `<div class="banner">Estás viendo un jardín de ejemplo.<button class="btn btn-sm btn-soft" data-cleardemo>Quitar</button></div><div style="height:12px"></div>` : ''}
    <div class="grid">${(showAll || gf !== 'all' ? cards : cards.split('<a class="pcard"').slice(0, 9).join('<a class="pcard"')) || '<p class="muted" style="grid-column:1/-1">Por aquí no hay matas con este filtro.</p>'}</div>
    ${!showAll && gf === 'all' ? `<button class="btn btn-soft btn-block" data-showall style="margin-top:12px">Ver todas mis matas (${list.length})</button>` : ''}
    ${!connected && !hasDemo && !DEMO ? `<a class="banner green" href="#/ajustes" style="text-decoration:none;margin-top:14px"><span>☁️ <b>Protege tu jardín:</b> guárdalo gratis en la nube para no perderlo si cambias de celular.</span><span class="btn btn-sm btn-dark">Activar</span></a>` : ''}
    <div class="section-title"><h2 style="font-size:22px">Momentos de tu jardín</h2></div>
    ${await dailyCard(list)}
    ${await emotionalCards(list, 'moments')}
    <div class="section-title"><h2 style="font-size:22px">Descubre</h2><span class="spacer"></span><a class="btn btn-sm btn-ghost" href="#/explorar">Explorar</a></div>
    ${await recoStrip(6) || ''}
    <div class="btn-row" style="margin-top:8px"><a class="btn btn-soft" href="#/encuentra">${I.sprout} Encuentra tu mata</a><a class="btn btn-soft" href="#/guias">📚 Guías</a></div>
    ${!(await db.setting('profile', null)) && !hasDemo ? `<button class="wx-ask home-ask" data-home><span>🏡</span><span><b>Cuéntale a Brote de tu hogar</b>¿Cómo te llamas, tienes mascotas, cuánto tiempo tienes? Así te acompaña mejor.</span></button>` : ''}
    <div class="section-title"><h2 style="font-size:22px">Más herramientas</h2></div>
    <div class="tools">
      <a href="#/vacaciones"><span>✈️</span><b>Vacaciones</b><small>Plan para quien las cuide</small></a>
      <a href="#/album"><span>🔎</span><b>Exploración</b><small>Tu pasaporte botánico</small></a>
      <a href="#/logros"><span>🏆</span><b>Mis logros</b><small>Lo que has cultivado</small></a>
      <a href="#/vivero"><span>🌱</span><b>Mi vivero</b><small>Esquejes e hijitos</small></a>
      <a href="#/clinica"><span>🐛</span><b>Clínica de plagas</b><small>Identifica qué le pasa</small></a>
      <a href="#/resumen"><span>📊</span><b>Mi año en Brote</b><small>Tu resumen para compartir</small></a>
    </div>`}`);
  $view.querySelectorAll('[data-ti]').forEach((b) => b.onclick = () => doAgendaItem(todayItems[Number(b.dataset.ti)], () => setTimeout(router, 300)));
  const sa = $view.querySelector('[data-showall]'); if (sa) sa.onclick = () => { state.showAllPlants = true; const y = window.scrollY; router().then(() => window.scrollTo(0, y)); };
  wireDaily();

  const demo = $view.querySelector('[data-demo]');
  if (demo) demo.onclick = loadDemo;
  const cb = $view.querySelector('[data-city]');
  if (cb) cb.onclick = () => citySheet(() => router());
  const hb = $view.querySelector('[data-home]');
  if (hb) hb.onclick = () => homeSheet(() => router());
  $view.querySelectorAll('[data-gf]').forEach((b) => b.onclick = () => { const k = b.dataset.gf; state.gardenFilter = state.gardenFilter === k ? 'all' : k; const y = window.scrollY; router().then(() => window.scrollTo(0, y)); });
  if (!empty && !hasDemo) setTimeout(checkAchievements, 700);
  const clear = $view.querySelector('[data-cleardemo]');
  if (clear) clear.onclick = async () => {
    for (const p of list.filter((x) => x.demo)) await deletePlant(p.id);
    toast('Listo, quitamos el ejemplo'); router();
  };
  wireInstall();
}

function installHint() {
  if (DEMO || isStandalone() || localStorage.getItem('hideInstall')) return '';
  const text = isIOS()
    ? `Toca <b>Compartir</b> <span style="display:inline-block;width:16px;vertical-align:-3px">${I.share}</span> y luego <b>Agregar a inicio</b> para tener Brote como app.`
    : 'Instálala para abrirla como app, con su ícono y sin conexión.';
  return `<div class="banner green" style="margin-top:12px"><span>${text}</span>${!isIOS() && deferredInstall ? '<button class="btn btn-sm btn-dark" data-install>Instalar</button>' : ''}<button class="btn btn-sm btn-ghost" data-hideinstall aria-label="Ocultar">✕</button></div>`;
}

function wireInstall() {
  const i = $view.querySelector('[data-install]');
  if (i) i.onclick = async () => { deferredInstall.prompt(); deferredInstall = null; };
  const h = $view.querySelector('[data-hideinstall]');
  if (h) h.onclick = () => { localStorage.setItem('hideInstall', '1'); h.closest('.banner').remove(); };
}

async function loadDemo() {
  const now = Date.now();
  const demo = [
    { name: 'Monstera de la sala', speciesId: 'monstera-deliciosa', location: 'Sala', light: 2, lastWatered: now - 9 * DAY },
    { name: 'Potus', speciesId: 'epipremnum-aureum', location: 'Repisa del estudio', light: 1, lastWatered: now - 3 * DAY },
    { name: 'Sábila', speciesId: 'aloe-vera', location: 'Ventana de la cocina', light: 3, lastWatered: now - 12 * DAY },
  ];
  for (const d of demo) {
    const sp = CATALOG.find((s) => s.id === d.speciesId);
    const p = { id: uid(), ...d, waterEvery: sp.waterDays, feedEvery: sp.feedDays, lastFed: now - 20 * DAY, created: now - 40 * DAY, notes: '', demo: true };
    await db.put('plants', p);
    await db.put('events', { id: uid(), plantId: p.id, type: 'created', date: p.created });
    await db.put('events', { id: uid(), plantId: p.id, type: 'water', date: p.lastWatered });
  }
  toast('Aquí tienes un jardín de ejemplo para curiosear');
  router(); updateBadge();
}

// ---------------- Alerta al abrir ----------------
async function openingAlert() {
  const today = startOfDay();
  if ((await db.setting('alertDay')) === today) return;
  const rem = await getRem();
  if (!rem.open) return;
  const due = (await tasks(0)).filter((t) => rem[t.kind] !== false);
  const sosT = rem.sos ? await sosTasks() : [];
  if (!due.length && !sosT.length) return;
  await db.set('alertDay', today);
  const late = due.filter((t) => t.days < 0).length;
  const rows = due.map((t, i) => `<div class="row">
      <span class="ico ${t.kind}">${t.kind === 'water' ? I.water : I.feed}</span>
      <div class="grow"><div class="title">${TASK_TEXT[t.kind]} ${esc(t.plant.name)}</div><div class="sub">${t.kind === 'water' && t.plant.lastWatered ? `Regada hace ${plural(Math.floor((Date.now() - t.plant.lastWatered) / DAY), 'día', 'días')} · ¿cómo está la tierra?` : t.days < 0 ? `Pendiente hace ${plural(-t.days, 'día', 'días')}` : 'Para hoy'}${t.plant.location ? ' · ' + esc(t.plant.location) : ''}</div></div>
      <button class="done-btn" data-i="${i}" aria-label="Marcar como hecho">${I.check}</button></div>`).join('');
  sheet(`<div class="sheet-art">${plantArt('De piso', 1)}</div>
    <h2 class="center">Hoy en tu jardín</h2>
    <p class="lead center">${plural(due.length + sosT.length, 'cuidado pendiente', 'cuidados pendientes')}${late ? `, ${late} ${late === 1 ? 'atrasado' : 'atrasados'}` : ''}. Toca el círculo cuando lo hagas.</p>
    <div class="list">${rows}${sosT.map((t) => `<a class="row" href="#/mata/${t.plant.id}" style="text-decoration:none;color:inherit"><span class="ico">🩺</span><div class="grow"><div class="title">${esc(t.plant.name)}: ${esc(t.step.t)}</div><div class="sub">Plan de recuperación · día ${t.step.d}</div></div></a>`).join('')}</div>
    <div style="height:14px"></div>
    <button class="btn btn-dark btn-block" data-close>Listo</button>`, (el, close) => {
    el.querySelectorAll('a.row').forEach((a) => a.addEventListener('click', close));
    el.querySelectorAll('.done-btn').forEach((b) => b.onclick = async () => {
      const tt = due[Number(b.dataset.i)];
      if (tt && tt.kind === 'water') { close(); return soilSheet(tt.plant, () => router()); }
      if (b.classList.contains('done')) return;
      const t = due[Number(b.dataset.i)];
      await logCare(t.plant, t.kind);
      b.classList.add('done');
    });
    el.querySelector('[data-close]').onclick = () => { close(); router(); };
  });
}

// ---------------- Formulario de mata ----------------
async function viewForm(id, q = {}) {
  const editing = id ? await db.get('plants', id) : null;
  if (id && !editing) { location.hash = '#/'; return; }
  const species = await allSpecies();
  const preSp = q.species ? species.find((s) => s.id === q.species) : null;
  const p = editing || {
    name: preSp ? preSp.name : '', speciesId: preSp?.id || '', location: '', light: preSp ? Math.max(...preSp.levels) : 2,
    waterEvery: preSp?.waterDays || 7, feedEvery: preSp?.feedDays || 30, notes: '', photoId: q.photo || state.pendingScan?.photoId || null,
  };
  let photoId = p.photoId;
  let lightSel = p.light ?? 2;
  let lastSel = editing ? null : 'today';

  const opts = species.map((s) => `<option value="${s.id}" ${s.id === p.speciesId ? 'selected' : ''}>${esc(s.name)} — ${esc(s.latin)}</option>`).join('');

  render(`${backBar(editing ? `#/mata/${id}` : '#/')}
    <h1 class="page-title">${editing ? 'Editar mata' : 'Nueva mata'}</h1>
    <p class="page-sub">${editing ? 'Ajusta lo que necesites.' : 'Cuéntame lo que sepas de ella; lo demás lo completamos con el tiempo.'}</p>
    <div class="field"><div class="photo-pick" data-photo>${photoId ? `<img src="${await photoURL(photoId)}" alt="">` : `<div class="ph-inner">${I.camera}<span>Agregar foto</span></div>`}</div></div>
    <div class="field"><label for="f-name">Nombre o apodo</label><input id="f-name" class="input" value="${esc(p.name)}" placeholder="Ej: La monstera de la sala" maxlength="60"></div>
    <div class="field"><label for="f-sp">Especie</label>
      <div class="ta"><div class="search" style="margin:0">${I.search}<input id="f-spq" class="input" placeholder="Escribe el nombre: monstera, potus, cactus…" autocomplete="off" value="${esc((species.find((x) => x.id === p.speciesId) || {}).name || '')}"></div><div class="ta-list" id="f-splist" hidden></div></div>
      <select id="f-sp" class="input" hidden><option value="">No sé / la escaneo después</option>${opts}<option value="__new">Otra especie…</option></select>
      <input id="f-spnew" class="input" placeholder="Nombre de la especie" hidden>
      <span class="hint" id="f-sphint"></span></div>
    <div class="field"><label for="f-loc">¿Dónde está?</label><input id="f-loc" class="input" list="locs" value="${esc(p.location || '')}" placeholder="Sala, balcón, ventana…" maxlength="40">
      <datalist id="locs"><option>Sala</option><option>Habitación</option><option>Balcón</option><option>Cocina</option><option>Baño</option><option>Estudio</option><option>Patio</option><option>Terraza</option></datalist></div>
    <div class="field"><span class="label">Tipo de lugar</span><div class="seg" id="f-place">${PLACES.map(([k, l]) => `<button type="button" data-v="${k}" class="${k === (p.place || guessPlace(p.location || '')) ? 'on' : ''}">${l}</button>`).join('')}</div><span class="hint">Brote ajusta los consejos con el clima de tu ciudad.</span></div>
    <div class="field" id="f-rainbox" ${['balcon', 'exterior'].includes(p.place || guessPlace(p.location || '')) ? '' : 'hidden'}><span class="label">¿Le cae la lluvia directamente?</span><div class="seg wrap" id="f-rain">${[['si', 'Sí, está expuesta'], ['aveces', 'Algunas veces'], ['no', 'No, está bajo techo']].map(([k, l]) => `<button type="button" data-v="${k}" class="${k === (p.rain || 'si') ? 'on' : ''}">${l}</button>`).join('')}</div><span class="hint">Si le cae, Brote cuenta la lluvia como riego. Un balcón cubierto no la recibe.</span></div>
    <details class="pot"><summary>Maceta y tierra <span class="muted">(opcional)</span></summary>
      <div class="field"><span class="label">¿La maceta tiene huecos abajo?</span><div class="seg" id="f-drain">${[['si', 'Sí'], ['no', 'No'], ['', 'No sé']].map(([k, l]) => `<button type="button" data-v="${k}" class="${k === (p.drainage || '') ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="field"><span class="label">Material</span><div class="seg wrap" id="f-pot">${[['plastico', 'Plástico'], ['barro', 'Barro'], ['ceramica', 'Cerámica'], ['otro', 'Otro']].map(([k, l]) => `<button type="button" data-v="${k}" class="${k === (p.pot || '') ? 'on' : ''}">${l}</button>`).join('')}</div><span class="hint">El barro se seca más rápido; el plástico y la cerámica guardan más humedad.</span></div>
      <div class="field"><span class="label">Sustrato</span><div class="seg wrap" id="f-soil">${[['universal', 'Tierra universal'], ['aireado', 'Con perlita o corteza'], ['cactus', 'Para cactus'], ['orquidea', 'Para orquídeas'], ['', 'No sé']].map(([k, l]) => `<button type="button" data-v="${k}" class="${k === (p.soil || '') ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    </details>
    <div id="f-lightwarn"></div>
    <div class="field"><span class="label">Luz que recibe</span><div class="seg" id="f-light">${LIGHT_LEVELS.map((l, i) => `<button type="button" data-v="${i}" class="${i === lightSel ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="field"><span class="label">Riego y abono</span>
      <div class="auto-care" id="f-auto"></div>
      <div class="two" id="f-manual" hidden>
        <div class="field"><span class="label">Regar cada</span><div class="stepper"><button type="button" data-step="w:-1">−</button><input id="f-w" inputmode="numeric" value="${p.waterEvery}"><button type="button" data-step="w:1">+</button></div><span class="hint">días</span></div>
        <div class="field"><span class="label">Abonar cada</span><div class="stepper"><button type="button" data-step="f:-5">−</button><input id="f-f" inputmode="numeric" value="${p.feedEvery || 0}"><button type="button" data-step="f:5">+</button></div><span class="hint">días (0 = no avisar)</span></div>
      </div></div>
    ${editing ? '' : `<div class="field"><span class="label">¿Cuándo la regaste por última vez?</span><div class="seg" id="f-last">
      <button type="button" data-v="today" class="on">Hoy</button><button type="button" data-v="3">Hace unos días</button><button type="button" data-v="week">Hace una semana o más</button><button type="button" data-v="none">No recuerdo</button></div></div>`}
    <div class="field"><label for="f-since">¿Desde cuándo la tienes?</label><input type="date" class="input" id="f-since" max="${new Date().toISOString().slice(0, 10)}" value="${(() => { const d = new Date(editing ? editing.created : Date.now()); const pd = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${pd(d.getMonth() + 1)}-${pd(d.getDate())}`; })()}"><span class="hint">La fecha en que llegó a tu jardín.</span></div>
    <div class="field"><label for="f-notes">Notas</label><textarea id="f-notes" class="input" placeholder="Ej: me la regaló mi mamá, la trasplanté en octubre…">${esc(p.notes || '')}</textarea></div>
    <button class="btn btn-dark btn-block" data-save>${editing ? 'Guardar cambios' : 'Guardar mata'}</button>
    ${editing ? `<div style="height:10px"></div><button class="btn btn-danger btn-block" data-del>${I.trash} Eliminar mata</button>` : ''}`);
  wireBack();

  const spSel = $view.querySelector('#f-sp');
  const spNew = $view.querySelector('#f-spnew');
  const hint = $view.querySelector('#f-sphint');
  const name = $view.querySelector('#f-name');
  const w = $view.querySelector('#f-w');
  const f = $view.querySelector('#f-f');
  let auto = editing ? editing.waterAuto !== false : true;
  const autoBox = $view.querySelector('#f-auto');
  const manualBox = $view.querySelector('#f-manual');
  const drawAuto = () => {
    const s = species.find((x) => x.id === spSel.value);
    const lw = $view.querySelector('#f-lightwarn'); if (lw) lw.innerHTML = lightMismatch({ light: lightSel }, s);
    manualBox.hidden = auto;
    if (auto && s) {
      w.value = recommendedWater(s, lightSel); f.value = s.feedDays || 30;
      autoBox.innerHTML = `<div class="ac-row"><span class="ico water">${I.water}</span><div><b>Regar cada ${w.value} días</b><span>Según lo que necesita ${esc(s.name.toLowerCase())}.${lightNote(s, lightSel)}</span></div></div>
        <div class="ac-row"><span class="ico feed">${I.feed}</span><div><b>Abonar cada ${f.value} días</b><span>${esc(s.feed || 'En temporada de crecimiento.')}</span></div></div>
        <button type="button" class="btn btn-sm btn-ghost" data-manual>Ajustar a mano</button>`;
    } else if (auto) {
      autoBox.innerHTML = `<div class="ac-row"><span class="ico">${I.scan}</span><div><b>Elige o escanea la especie</b><span>Brote pone solo los días de riego y abono que necesita. Mientras tanto avisará cada 7 días.</span></div></div>
        <button type="button" class="btn btn-sm btn-ghost" data-manual>Poner los días a mano</button>`;
      w.value = 7; f.value = 30;
    } else {
      autoBox.innerHTML = s ? `<button type="button" class="btn btn-sm btn-soft" data-auto>${I.sprout} Usar lo recomendado para ${esc(s.name.toLowerCase())} (cada ${recommendedWater(s, lightSel)} días)</button>` : '';
    }
    const m = autoBox.querySelector('[data-manual]'); if (m) m.onclick = () => { auto = false; drawAuto(); };
    const a = autoBox.querySelector('[data-auto]'); if (a) a.onclick = () => { auto = true; drawAuto(); };
  };
  const showHint = () => {
    const s = species.find((x) => x.id === spSel.value);
    spNew.hidden = true;
    hint.textContent = s ? `${s.easy ? 'Fácil de cuidar. ' : ''}${s.detail}` : '';
    drawAuto();
  };
  spSel.onchange = () => {
    const s = species.find((x) => x.id === spSel.value);
    if (s) {
      if (!name.value.trim()) name.value = s.name;
      const l = Math.max(...s.levels);
      lightSel = l;
      $view.querySelectorAll('#f-light button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === l));
    }
    showHint();
  };
  showHint();

  // Buscador de especies: coincidencias mientras escribes.
  const spq = $view.querySelector('#f-spq');
  const spl = $view.querySelector('#f-splist');
  const normT = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const pick = (val, label) => {
    spSel.value = val; spq.value = label; spl.hidden = true;
    spSel.dispatchEvent(new Event('change'));
  };
  const drawTA = () => {
    const q = normT(spq.value.trim());
    const rank = (x) => { const n = normT(x.name), l = normT(x.latin); return n.startsWith(q) ? 0 : n.split(/[\s(]+/).some((w) => w.startsWith(q)) ? 1 : l.startsWith(q) ? 2 : 3; };
    const items = q ? species.filter((x) => normT(x.name).includes(q) || normT(x.latin).includes(q)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, 8) : [];
    spl.innerHTML = items.map((x) => `<button type="button" data-id="${x.id}">${esc(x.name)} <i>${esc(x.latin)}</i></button>`).join('')
      + (q ? `<button type="button" data-new class="ta-new">${I.plus} Otra especie: “${esc(spq.value.trim())}”</button>` : '')
      + `<button type="button" data-none class="ta-none">No sé / la escaneo después</button>`;
    spl.hidden = false;
    spl.querySelectorAll('[data-id]').forEach((b) => b.onmousedown = b.ontouchstart = (e) => { e.preventDefault(); const x = species.find((y) => y.id === b.dataset.id); pick(x.id, x.name); });
    const nw = spl.querySelector('[data-new]'); if (nw) nw.onmousedown = nw.ontouchstart = (e) => { e.preventDefault(); const t = spq.value.trim(); pick('__new', t); spNew.value = t; spNew.hidden = true; hint.textContent = 'Se creará una guía nueva para esta especie. Escanéala después para completar sus cuidados.'; };
    const nn = spl.querySelector('[data-none]'); nn.onmousedown = nn.ontouchstart = (e) => { e.preventDefault(); pick('', ''); };
  };
  spq.oninput = drawTA;
  spq.onfocus = drawTA;
  spq.onblur = () => setTimeout(() => { spl.hidden = true; }, 150);

  $view.querySelector('[data-photo]').onclick = async () => {
    const file = await pickPhoto();
    if (!file) return;
    photoId = await savePhoto(file);
    $view.querySelector('[data-photo]').innerHTML = `<img src="${await photoURL(photoId)}" alt="">`;
  };
  const segVal = (id, init) => { let v = init; $view.querySelectorAll(`#${id} button`).forEach((b) => b.onclick = () => { v = b.dataset.v; $view.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle('on', x === b)); }); return () => v; };
  const rainVal = segVal('f-rain', p.rain || 'si'), drainVal = segVal('f-drain', p.drainage || ''), potVal = segVal('f-pot', p.pot || ''), soilVal = segVal('f-soil', p.soil || '');
  let placeSel = p.place || guessPlace(p.location || '');
  let placeTouched = !!p.place;
  const rainBox = () => { $view.querySelector('#f-rainbox').hidden = !['balcon', 'exterior'].includes(placeSel); };
  $view.querySelectorAll('#f-place button').forEach((b) => b.onclick = () => { placeSel = b.dataset.v; placeTouched = true; $view.querySelectorAll('#f-place button').forEach((x) => x.classList.toggle('on', x === b)); rainBox(); });
  $view.querySelector('#f-loc').addEventListener('input', (e) => { if (placeTouched) return; placeSel = guessPlace(e.target.value); $view.querySelectorAll('#f-place button').forEach((x) => x.classList.toggle('on', x.dataset.v === placeSel)); rainBox(); });
  $view.querySelectorAll('#f-light button').forEach((b) => b.onclick = () => {
    lightSel = Number(b.dataset.v);
    $view.querySelectorAll('#f-light button').forEach((x) => x.classList.toggle('on', x === b));
    drawAuto();
  });
  $view.querySelectorAll('#f-last button').forEach((b) => b.onclick = () => {
    lastSel = b.dataset.v;
    $view.querySelectorAll('#f-last button').forEach((x) => x.classList.toggle('on', x === b));
  });
  $view.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => {
    const [k, d] = b.dataset.step.split(':');
    const input = k === 'w' ? w : f;
    input.value = Math.max(k === 'w' ? 1 : 0, (parseInt(input.value, 10) || 0) + Number(d));
  });

  $view.querySelector('[data-save]').onclick = async () => {
    let speciesId = spSel.value;
    if (speciesId === '__new') {
      const n = spNew.value.trim();
      if (!n) { toast('Escribe el nombre de la especie'); return; }
      const existing = await findSpecies('', n);
      if (existing) speciesId = existing.id;
      else {
        speciesId = slug(n) + '-' + uid().slice(-4);
        await db.put('species', { id: speciesId, name: cap(n), latin: '', levels: [lightSel], easy: false, style: 'De piso', detail: 'Guía creada a mano. Escanéala para completar sus cuidados.', light: '', water: '', humidity: '', soil: '', feed: '', toxic: false, toxicNote: '', problems: [], waterDays: parseInt(w.value, 10) || 7, feedDays: parseInt(f.value, 10) || 30, source: 'manual', created: Date.now() });
      }
    }
    const nm = name.value.trim() || (species.find((s) => s.id === speciesId)?.name) || 'Mi mata';
    const now = Date.now();
    const sinceV = $view.querySelector('#f-since').value;
    const since = sinceV ? (() => { const [y, m, d] = sinceV.split('-').map(Number); return Math.min(now, new Date(y, m - 1, d, 12).getTime()); })() : now;
    const plant = {
      ...(editing || { id: uid(), created: now, lastFed: null }),
      name: nm, speciesId, location: $view.querySelector('#f-loc').value.trim(), light: lightSel, place: placeSel, rain: rainVal(), drainage: drainVal(), pot: potVal(), soil: soilVal(),
      waterEvery: Math.max(1, parseInt(w.value, 10) || 7), feedEvery: Math.max(0, parseInt(f.value, 10) || 0),
      notes: $view.querySelector('#f-notes').value.trim(), photoId, demo: false, waterAuto: auto,
      created: since,
    };
    if (!editing) {
      const map = { today: now, 3: now - 3 * DAY, week: now - 8 * DAY, none: null };
      plant.lastWatered = map[lastSel];
      plant.lastFed = now; // empieza a contar desde hoy
    }
    await db.put('plants', plant);
    if (!editing) {
      await db.put('events', { id: uid(), plantId: plant.id, type: 'created', date: since });
      if (plant.lastWatered) await db.put('events', { id: uid(), plantId: plant.id, type: 'water', date: plant.lastWatered });
      if (state.pendingScan) {
        await db.put('events', { id: uid(), plantId: plant.id, type: 'scan', date: now + 1, photoId: state.pendingScan.photoId, data: state.pendingScan.data });
        state.pendingScan = null;
      }
    } else {
      const ce = (await db.eventsFor(plant.id)).find((e) => e.type === 'created');
      if (ce && ce.date !== since) { ce.date = since; await db.put('events', ce); }
    }
    if (editing && editing.photoId !== photoId && photoId) {
      await db.put('events', { id: uid(), plantId: plant.id, type: 'photo', date: now, photoId });
    }
    updateBadge();
    toast(editing ? 'Cambios guardados' : `${nm} ya está en tu jardín 🌱`);
    location.hash = `#/mata/${plant.id}`;
  };

  const del = $view.querySelector('[data-del]');
  if (del) del.onclick = async () => {
    if (!(await confirmSheet('¿Eliminar esta mata?', 'Se borran su ficha, fotos e historial. La guía de su especie se queda.', 'Eliminar', true))) return;
    await deletePlant(id);
    toast('La quitamos de tu jardín');
    location.hash = '#/';
  };
}

async function syncCare(p, sp) {
  if (!p || !sp || p.waterAuto === false) return p;
  p.waterEvery = recommendedWater(sp, p.light ?? 2);
  p.feedEvery = sp.feedDays || p.feedEvery || 30;
  p.waterAuto = true;
  return p;
}

async function deletePlant(id) {
  const p = await db.get('plants', id);
  const ev = await db.eventsFor(id);
  for (const e of ev) { if (e.photoId) await db.del('photos', e.photoId); await db.del('events', e.id); }
  if (p?.photoId) await db.del('photos', p.photoId);
  await db.del('plants', id);
  updateBadge();
}

// ---------------- Detalle de mata ----------------
function confetti() {
  const box = document.createElement('div'); box.className = 'confetti';
  const colors = ['#FFC857', '#7BC47F', '#F4A6A0', '#7CC4E8', '#1A4D3B'];
  for (let i = 0; i < 40; i++) {
    const s = document.createElement('i');
    s.style.left = Math.random() * 100 + '%'; s.style.background = colors[i % colors.length];
    s.style.animationDelay = (Math.random() * 0.4) + 's'; s.style.transform = `rotate(${Math.random() * 360}deg)`;
    box.appendChild(s);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 2600);
}

function celebrate(p, leaves) {
  confetti();
  sheet(`<div class="center">${mascot('party', 'mascot big')}<h2>¡Hoja nueva!</h2>
    <p class="lead">${esc(p.name)} está creciendo contigo${leaves > 1 ? ` · ya van ${leaves} hojas nuevas` : ''}. Todos podemos tener buena mano para las matas. 🌱</p>
    <div class="stack"><button class="btn btn-dark btn-block" data-share>${I.share} Compartir</button><button class="btn btn-soft btn-block" data-x>Seguir</button></div></div>`, (el, close) => {
    el.querySelector('[data-x]').onclick = close;
    el.querySelector('[data-share]').onclick = async () => { close(); const sp = await speciesById(p.speciesId); shareCard(p, sp, await db.eventsFor(p.id), '¡Le salió una hoja nueva!'); };
  });
}

function loadImg(src) { return new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; }); }

// Tarjeta bonita (1080×1350) para compartir en redes o WhatsApp.
async function shareCard(p, sp, events, headline) {
  toast('Preparando tu tarjeta…');
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#E8F3EC'; g.fillRect(0, 0, W, H);
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  // Foto
  rr(70, 70, W - 140, 860, 56); g.save(); g.clip();
  try {
    const url = await photoURL(p.photoId, true);
    if (!url) throw 0;
    const im = await loadImg(url);
    const sc = Math.max((W - 140) / im.width, 860 / im.height);
    g.drawImage(im, 70 + ((W - 140) - im.width * sc) / 2, 70 + (860 - im.height * sc) / 2, im.width * sc, im.height * sc);
  } catch {
    g.fillStyle = '#CFE6D6'; g.fillRect(70, 70, W - 140, 860);
    const art = new Blob([plantArt(sp?.style, hashCode(p.id)).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"')], { type: 'image/svg+xml' });
    try { const im = await loadImg(URL.createObjectURL(art)); g.drawImage(im, 240, 200, 600, 600); } catch {}
  }
  g.restore();
  // Mascota
  try {
    const m = new Blob([mascot(headline ? 'party' : 'happy').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="248" height="220"')], { type: 'image/svg+xml' });
    const im = await loadImg(URL.createObjectURL(m)); g.drawImage(im, W - 330, 800, 248, 220);
  } catch {}
  const days = Math.max(0, Math.floor((Date.now() - (p.created || Date.now())) / 86400000));
  const leaves = events.filter((e) => e.type === 'leaf').length;
  g.fillStyle = '#1A4D3B'; g.textBaseline = 'alphabetic';
  g.font = '700 40px Nunito, system-ui, sans-serif';
  g.fillText(headline || 'Mi mata en Brote', 90, 1010);
  let fs = 84; g.font = `800 ${fs}px Nunito, system-ui, sans-serif`;
  while (g.measureText(p.name).width > W - 180 && fs > 54) { fs -= 4; g.font = `800 ${fs}px Nunito, system-ui, sans-serif`; }
  let name = p.name; while (g.measureText(name).width > W - 180 && name.length > 4) name = name.slice(0, -2) + '…';
  g.fillText(name, 90, 1105);
  g.font = 'italic 500 38px Nunito, system-ui, sans-serif'; g.fillStyle = '#3F6B5A';
  g.fillText(sp ? `${sp.name}${sp.latin ? ' · ' + sp.latin : ''}`.slice(0, 48) : '', 90, 1165);
  g.font = '700 36px Nunito, system-ui, sans-serif'; g.fillStyle = '#1A4D3B';
  g.fillText(`🌿 ${days} ${days === 1 ? 'día' : 'días'} conmigo${leaves ? ` · ${leaves} ${leaves === 1 ? 'hoja nueva' : 'hojas nuevas'}` : ''}`, 90, 1230);
  g.font = '600 30px Nunito, system-ui, sans-serif'; g.fillStyle = '#5E8574';
  g.fillText('brote-jardin.pages.dev · Todos podemos tener buena mano 🌱', 90, 1300);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  const file = new File([blob], `${p.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'mi-mata'} - Brote.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text: `${headline || 'Mira mi mata'} 🌱 Hecho con Brote` }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  sheet(`<h2>Tu tarjeta</h2><img src="${url}" alt="" style="width:100%;border-radius:18px"><div style="height:12px"></div><a class="btn btn-dark btn-block" href="${url}" download="${esc(file.name)}">Descargar imagen</a>`);
}

async function viewPlant(q, id) {
  const p = await db.get('plants', id);
  if (!p) { location.hash = '#/'; return; }
  const sp = await speciesById(p.speciesId);
  const events = await db.eventsFor(id);
  const scan = events.find((e) => e.type === 'scan'); if (scan && scan.data) tidy(scan.data);
  const photos = await photoList(p, events);
  const wDue = nextDue(p, 'water');
  const fDue = nextDue(p, 'feed');
  const wl = wDue !== null ? dueLabel(daysFromToday(wDue)) : null;
  const fl = fDue !== null ? dueLabel(daysFromToday(fDue)) : null;
  const adv = (await getRem()).weather ? adviceFor(p, wxCached(), sp?.name || p.name) : null;

  let tl = '';
  for (const e of events) {
    const meta = EVENT[e.type] || { label: e.type, icon: I.note };
    let body = '';
    if (e.type === 'scan' && e.data) { tidy(e.data);
      body = `<p><span class="chip ${statusCls(e.data.status)}">${esc(e.data.status)}</span>${e.data.trend ? ` <span class="chip">${I.trend} ${esc(e.data.trend)}</span>` : ''}</p><p>${esc(e.data.summary)}</p>`;
      if (e.data.findings?.length) body += `<p><b>Hallazgos:</b> ${e.data.findings.map((x) => esc(x.issue)).join(', ')}</p>`;
    }
    if (e.note) body += `<p>${esc(e.note)}</p>`;
    if (e.photoId) body += e.type === 'scan' && e.data?.findings?.some((f) => okBox(f.box)) ? markedPhoto(await photoURL(e.photoId, true), e.data.findings, 'small') + `<p class="small">${e.data.findings.map((f, i) => okBox(f.box) ? `<b>${i + 1}.</b> ${esc(cap(f.issue))}` : '').filter(Boolean).join(' · ')}</p>` : `<img src="${await photoURL(e.photoId)}" alt="" loading="lazy">`;
    tl += `<div class="tl"><span class="dot ${e.type}">${meta.icon}</span><div class="card">
      ${e.type !== 'created' ? `<button class="del" data-delev="${e.id}">Borrar</button>` : ''}<button class="del" data-dateev="${e.id}">${e.type === 'created' ? 'Cambiar fecha' : 'Fecha'}</button>
      <div class="when">${cap(fmtDate(e.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))} · ${relDays(e.date)}</div>
      <div class="what">${meta.label}</div>${body}</div></div>`;
  }

  render(`${backBar('#/', `<a class="icon-btn" href="#/editar/${id}" aria-label="Editar">${I.edit}</a>`)}
    <div class="cover">${p.photoId ? `<img src="${await photoURL(p.photoId, true)}" alt="">` : plantArt(sp?.style, hashCode(p.id))}
      <button class="btn btn-sm btn-soft cover-btn" data-cover>${I.camera} ${p.photoId ? 'Cambiar foto' : 'Agregar foto'}</button></div>
    <div class="detail-head"><h1>${esc(p.name)}</h1>
      <p>${sp ? `<a href="#/guia/${sp.id}">${esc(sp.name)}</a>${sp.latin ? ` · <i>${esc(sp.latin)}</i>` : ''}` : 'Especie sin definir · <a href="#/escanear?plant=' + id + '">escanéala</a>'}${p.location ? ` · ${esc(p.location)}` : ''}</p><p class="small muted" style="margin-top:4px">En tu jardín desde el ${fmtDate(p.created, { day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
    ${p.demo ? '<div class="banner">Esta es una mata de ejemplo.</div>' : ''}
    <div class="care-grid">
      <div class="care"><div class="k">${I.water} Riego · cada ${p.waterEvery} d${p.waterAuto !== false && sp ? ' · según especie' : ''}</div><div class="v ${wl?.cls === 'danger' ? 'late' : ''}">${wl ? wl.text : '—'}</div><button class="btn btn-sm btn-soft btn-block" data-soil>💧 Revisar tierra</button></div>
      <div class="care"><div class="k">${I.feed} Abono${p.feedEvery ? ` · cada ${p.feedEvery} d` : ''}</div><div class="v ${fl?.cls === 'danger' ? 'late' : ''}">${fl ? fl.text : 'Sin recordatorio'}</div><button class="btn btn-sm btn-soft btn-block" data-care="feed">${I.check} Aboné</button></div>
    </div>
    ${adv ? `<div class="wx-tip"><span>${adv.icon}</span><p>${esc(adv.text)}</p></div>` : ''}
    ${p.learnedEvery ? `<div class="learn"><span>🧠</span><p>Brote notó que en tu casa la tierra de ${esc(p.name)} tarda unos <b>${p.learnedEvery} días</b> en secarse (la guía dice ${p.waterEvery}).</p><button class="btn btn-sm btn-dark" data-learn>Usar ${p.learnedEvery} días</button></div>` : ''}
    ${lightMismatch(p, sp)}
    <div class="btn-row" style="margin-top:12px">
      <a class="btn btn-dark" href="#/escanear?plant=${id}">${I.scan} Revisar</a>
      <button class="btn btn-soft" data-more>Más</button>
    </div>
    <div class="quick2 q3"><a href="#/crecimiento/${id}"><span>🌿</span><b>Así has crecido</b></a><a href="#/sos?plant=${id}"><span>🩺</span><b>SOS</b></a><button data-kid><span>🌱</span><b>${(await cuttingsList()).filter((c) => c.parentId === id).length ? `${(await cuttingsList()).filter((c) => c.parentId === id).length} hijitos` : 'Sacar hijito'}</b></button></div>
    ${await toxicWarning(sp)}
    ${p.recovery ? recoveryCard(p) : ''}
    ${scan ? `<div class="section-title"><h2>Último diagnóstico</h2></div>
      <div class="status-card ${statusCls(scan.data?.status)}"><div class="st">${statusCls(scan.data?.status) === 'ok' ? I.ok : I.alert} ${esc(scan.data?.status)}</div>
      <p>${esc(scan.data?.summary)}</p>${scan.photoId && scan.data?.findings?.some((f) => okBox(f.box)) ? markedPhoto(await photoURL(scan.photoId, true), scan.data.findings, 'small') + `<p class="small">${scan.data.findings.map((f, i) => okBox(f.box) ? `<b>${i + 1}.</b> ${esc(cap(f.issue))}: ${esc(f.action || '')}` : '').filter(Boolean).join('<br>')}</p>` : ''}${scan.data?.nextSteps?.length ? `<p><b>Qué hacer:</b> ${scan.data.nextSteps.map(esc).join(' · ')}</p>` : ''}
      <p class="small muted">${cap(relDays(scan.date))}</p></div>` : ''}
    ${p.notes ? `<div class="section-title"><h2>Notas</h2></div><div class="card-note">${esc(p.notes)}</div>` : ''}
    <div class="section-title"><h2>Historial</h2><span class="count">${events.length}</span><span class="spacer"></span>${photos.length >= 2 ? `<a class="btn btn-sm btn-soft" href="#/comparar/${id}">${I.compare} Comparar</a>` : ''}</div>
    <div class="timeline">${tl || '<p class="muted">Aún no hay nada en el historial.</p>'}</div>`);
  wireBack();

  $view.querySelectorAll('.plan [data-step]').forEach((b) => b.onclick = async () => {
    const st = p.recovery.steps.find((x) => x.d === Number(b.dataset.step));
    await doRecoveryStep(p, st);
    if (st.d !== 7 && st.d !== 14) router();
  });
  const sb = $view.querySelector('[data-soil]'); if (sb) sb.onclick = () => soilSheet(p, () => router());
  const kb = $view.querySelector('[data-kid]'); if (kb) kb.onclick = async () => { const kids = (await cuttingsList()).filter((c) => c.parentId === id); if (kids.length) location.hash = '#/vivero'; else cuttingSheet(p, null, () => router()); };
  const lb = $view.querySelector('[data-learn]'); if (lb) lb.onclick = async () => { const pl = await db.get('plants', id); pl.waterEvery = pl.learnedEvery; pl.waterAuto = false; pl.learnedEvery = null; await db.put('plants', pl); toast(`💧 Ahora cada ${pl.waterEvery} días`); router(); };
  $view.querySelectorAll('[data-care]').forEach((b) => b.onclick = async () => {
    await logCare(p, b.dataset.care);
    toast(b.dataset.care === 'water' ? `💧 Riego anotado` : '🌱 Abono anotado');
    router();
  });
  $view.querySelector('[data-cover]').onclick = async () => {
    const file = await pickPhoto(); if (!file) return;
    const pid = await savePhoto(file);
    p.photoId = pid; await db.put('plants', p);
    await db.put('events', { id: uid(), plantId: id, type: 'photo', date: Date.now(), photoId: pid });
    toast(`${p.name}: ¡gracias por la foto! 📸`); router();
  };
  $view.querySelector('[data-more]').onclick = () => {
    sheet(`<h2>${esc(p.name)}</h2><p class="lead">Anota algo en su historial.</p><div class="stack">
      <button class="btn btn-soft btn-block" data-a="note">${I.note} Escribir una nota</button>
      <button class="btn btn-soft btn-block" data-a="photo">${I.camera} Agregar foto de progreso</button>
      <button class="btn btn-soft btn-block" data-a="leaf">🌿 ¡Le salió una hoja nueva!</button>
      <button class="btn btn-soft btn-block" data-a="todo">📅 Agregar poda, trasplante u otra tarea</button>
      <button class="btn btn-soft btn-block" data-a="fav">${p.fav ? '♡ Quitar de favoritas' : '♥ Marcar como favorita'}</button>
      <button class="btn btn-soft btn-block" data-a="share">${I.share} Compartir mi mata</button>
      <button class="btn btn-soft btn-block" data-a="turn">${I.turn} Giré la maceta</button>
      <button class="btn btn-soft btn-block" data-a="past">${I.water} Anotar un riego de otro día</button>
      ${photos.length >= 2 ? `<a class="btn btn-soft btn-block" href="#/comparar/${id}">${I.compare} Comparar antes y después</a>` : ''}
      <a class="btn btn-soft btn-block" href="#/asistente?plant=${id}">${I.chat} Pregúntale a Brote sobre ${esc(p.name)}</a>
    </div>`, (el, close) => {
      el.querySelectorAll('a').forEach((a) => a.addEventListener('click', close));
      el.querySelector('[data-a="note"]').onclick = () => { close(); noteSheet(p); };
      el.querySelector('[data-a="photo"]').onclick = async () => {
        close(); const file = await pickPhoto(); if (!file) return;
        const pid = await savePhoto(file);
        await db.put('events', { id: uid(), plantId: id, type: 'photo', date: Date.now(), photoId: pid });
        toast(`${p.name}: ¡gracias por la foto! 📸`); router();
      };
      el.querySelector('[data-a="turn"]').onclick = async () => {
        close(); await db.put('events', { id: uid(), plantId: id, type: 'turn', date: Date.now() }); toast(`${p.name}: ¡gracias por girarme! 🔄`); router();
      };
      el.querySelector('[data-a="past"]').onclick = () => { close(); pastWaterSheet(p); };
      el.querySelector('[data-a="leaf"]').onclick = async () => {
        close();
        const leaves = events.filter((e) => e.type === 'leaf').length + 1;
        await db.put('events', { id: uid(), plantId: id, type: 'leaf', date: Date.now(), note: leaves === 1 ? 'Su primera hoja nueva contigo.' : `Ya van ${leaves} hojas nuevas contigo.` });
        await router(); celebrate(p, leaves);
      };
      el.querySelector('[data-a="share"]').onclick = () => { close(); shareCard(p, sp, events); };
      el.querySelector('[data-a="todo"]').onclick = async () => { close(); addTodoSheet(await plants(), { plantId: id }, () => router()); };
      el.querySelector('[data-a="fav"]').onclick = async () => { close(); const pl = await db.get('plants', id); pl.fav = !pl.fav; await db.put('plants', pl); toast(pl.fav ? '♥ Favorita' : 'Quitada de favoritas'); router(); };
    });
  };
  $view.querySelectorAll('[data-dateev]').forEach((b) => b.onclick = async () => {
    const ev = await db.get('events', b.dataset.dateev);
    if (!ev) return;
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date(ev.date);
    const cur = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const max = new Date(); const maxS = `${max.getFullYear()}-${pad(max.getMonth() + 1)}-${pad(max.getDate())}`;
    const label = ev.type === 'created' ? '¿Qué día llegó a tu jardín?' : `¿Qué día fue? (${(EVENT[ev.type] || {}).label || ''})`;
    sheet(`<h2>${esc(label)}</h2><p class="lead">${ev.type === 'created' ? 'Pon la fecha en que la compraste, te la regalaron o la sembraste.' : 'Corrige la fecha de este registro.'}</p>
      <input type="date" class="input" id="ed" max="${maxS}" value="${cur}"><div style="height:12px"></div>
      <button class="btn btn-dark btn-block" data-ok>Guardar fecha</button>`, (el, close) => {
      el.querySelector('[data-ok]').onclick = async () => {
        const v = el.querySelector('#ed').value; if (!v) return;
        const [y, m, dd] = v.split('-').map(Number);
        const old = new Date(ev.date);
        ev.date = new Date(y, m - 1, dd, old.getHours(), old.getMinutes()).getTime();
        await db.put('events', ev);
        if (ev.type === 'created') { const pl = await db.get('plants', p.id); pl.created = ev.date; await db.put('plants', pl); }
        if (ev.type === 'water' || ev.type === 'feed') await recomputeLast(p.id);
        close(); toast('Listo, cambiamos la fecha'); router();
      };
    });
  });
  $view.querySelectorAll('[data-delev]').forEach((b) => b.onclick = async () => {
    if (!(await confirmSheet('¿Borrar este registro?', 'Se quitará del historial de la mata.', 'Borrar', true))) return;
    const ev = await db.get('events', b.dataset.delev);
    if (ev?.photoId && ev.photoId !== p.photoId) await db.del('photos', ev.photoId);
    await db.del('events', b.dataset.delev);
    await recomputeLast(p.id);
    router();
  });
}

async function recomputeLast(plantId) {
  const p = await db.get('plants', plantId);
  const ev = await db.eventsFor(plantId);
  const w = ev.find((e) => e.type === 'water');
  const f = ev.find((e) => e.type === 'feed');
  p.lastWatered = w ? w.date : null;
  p.lastFed = f ? f.date : p.created;
  await db.put('plants', p);
  updateBadge();
}

function noteSheet(p) {
  sheet(`<h2>Nota para ${esc(p.name)}</h2><p class="lead">Ej: salió una hoja nueva, la cambié de maceta, vi bichitos…</p>
    <textarea class="input" id="n-text" placeholder="Escribe aquí"></textarea><div style="height:12px"></div>
    <button class="btn btn-dark btn-block" data-ok>Guardar nota</button>`, (el, close) => {
    const t = el.querySelector('#n-text'); setTimeout(() => t.focus(), 250);
    el.querySelector('[data-ok]').onclick = async () => {
      if (!t.value.trim()) return;
      await db.put('events', { id: uid(), plantId: p.id, type: 'note', date: Date.now(), note: t.value.trim() });
      close(); toast('Guardé tu nota'); router();
    };
  });
}

function pastWaterSheet(p) {
  const max = new Date().toISOString().slice(0, 10);
  sheet(`<h2>¿Qué día la regaste?</h2><p class="lead">Brote recalcula el próximo riego desde esa fecha.</p>
    <input type="date" class="input" id="d" max="${max}" value="${max}"><div style="height:12px"></div>
    <button class="btn btn-dark btn-block" data-ok>Anotar riego</button>`, (el, close) => {
    el.querySelector('[data-ok]').onclick = async () => {
      const v = el.querySelector('#d').value; if (!v) return;
      const [y, m, d] = v.split('-').map(Number);
      const when = new Date(y, m - 1, d, 12).getTime();
      await db.put('events', { id: uid(), plantId: p.id, type: 'water', date: when });
      await recomputeLast(p.id);
      close(); toast(`${p.name}: ¡gracias por regarme! 💧`); router();
    };
  });
}

async function photoList(p, events) {
  const list = events.filter((e) => e.photoId).map((e) => ({ id: e.photoId, date: e.date }));
  if (p.photoId && !list.some((x) => x.id === p.photoId)) list.push({ id: p.photoId, date: p.created });
  return list.sort((a, b) => a.date - b.date);
}

// ---------------- Comparar ----------------
async function viewCompare(q, id) {
  const p = await db.get('plants', id);
  if (!p) { location.hash = '#/'; return; }
  const photos = await photoList(p, await db.eventsFor(id));
  if (photos.length < 2) { location.hash = `#/mata/${id}`; return; }
  let a = 0, b = photos.length - 1, pick = 'a';
  const urls = await Promise.all(photos.map((x) => photoURL(x.id, true)));
  const thumbs = await Promise.all(photos.map((x) => photoURL(x.id)));

  const draw = () => {
    render(`${backBar(`#/mata/${id}`)}
      <h1 class="page-title">Antes y después</h1>
      <p class="page-sub">${esc(p.name)} · desliza para comparar</p>
      <div class="compare" id="cmp"><img src="${urls[a]}" alt="Antes"><img class="after" src="${urls[b]}" alt="Después"><div class="handle"></div>
        <span class="lbl" style="left:12px">${cap(fmtDate(photos[a].date))}</span><span class="lbl" style="right:12px">${cap(fmtDate(photos[b].date))}</span></div>
      <div class="tabs2" style="margin-top:16px"><button data-p="a" class="${pick === 'a' ? 'on' : ''}">Elegir “antes”</button><button data-p="b" class="${pick === 'b' ? 'on' : ''}">Elegir “después”</button></div>
      <div class="thumbs">${thumbs.map((t, i) => `<button data-i="${i}" class="${i === a ? 'a' : i === b ? 'b' : ''}"><img src="${t}" alt=""></button>`).join('')}</div>
      <p class="hint">${plural(Math.max(0, daysFromToday(photos[b].date) - daysFromToday(photos[a].date)), 'día', 'días')} entre las dos fotos.</p>`);
    wireBack();
    const cmp = $view.querySelector('#cmp');
    const after = cmp.querySelector('.after');
    const handle = cmp.querySelector('.handle');
    const move = (x) => {
      const r = cmp.getBoundingClientRect();
      const pct = Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100));
      after.style.clipPath = `inset(0 0 0 ${pct}%)`; handle.style.left = pct + '%';
    };
    cmp.addEventListener('pointerdown', (e) => { cmp.setPointerCapture(e.pointerId); move(e.clientX); });
    cmp.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') move(e.clientX); });
    $view.querySelectorAll('[data-p]').forEach((x) => x.onclick = () => { pick = x.dataset.p; draw(); });
    $view.querySelectorAll('.thumbs button').forEach((x) => x.onclick = () => { const i = Number(x.dataset.i); if (pick === 'a') a = i; else b = i; draw(); });
  };
  draw();
}

// ---------------- Agenda ----------------
// Todas las actividades en una sola agenda: riego, abono, recuperación, podas, trasplantes, plagas, fotos y vivero.
const TODO_KINDS = [['revision', '🔍', 'Revisión de salud'], ['foto', '📸', 'Foto de seguimiento'], ['poda', '✂️', 'Poda'], ['trasplante', '🪴', 'Trasplante'], ['plagas', '🐛', 'Control de plagas'], ['otra', '📝', 'Otra tarea']];
const todoKind = (k) => TODO_KINDS.find((x) => x[0] === k) || TODO_KINDS[5];

async function agendaItems(horizon = 14) {
  const out = [];
  for (const t of await tasks(horizon)) out.push({ type: t.kind, plant: t.plant, due: t.due, days: t.days, icon: t.kind === 'water' ? '💧' : '🌱', title: `${TASK_TEXT[t.kind]} ${t.plant.name}`, sub: t.kind === 'water' && t.days <= 0 && t.plant.lastWatered ? `Regada hace ${plural(Math.floor((Date.now() - t.plant.lastWatered) / DAY), 'día', 'días')}. ¿Cómo está la tierra?` : `cada ${t.kind === 'water' ? t.plant.waterEvery : t.plant.feedEvery} días` });
  for (const p of await plants()) {
    const r = p.recovery;
    if (r && !r.done) {
      const st = r.steps.find((x) => !x.done);
      if (st) { const due = startOfDay(r.start) + (st.d - 1) * DAY; const days = daysFromToday(due); if (days <= horizon) out.push({ type: 'sos', plant: p, step: st, due, days, icon: '🩺', title: `${p.name}: ${st.t.toLowerCase()}`, sub: `Plan de recuperación · día ${st.d} de 14` }); }
    }
    for (const td of (p.todos || []).filter((x) => !x.done)) {
      const days = daysFromToday(td.date);
      if (days <= horizon) { const [, ic, lb] = todoKind(td.kind); out.push({ type: 'todo', plant: p, todo: td, due: startOfDay(td.date), days, icon: ic, title: `${lb} · ${p.name}`, sub: td.note || '' }); }
    }
  }
  for (const c of await cuttingsList()) {
    if (c.status === 'regalado' || c.status === 'mata') continue;
    const due = startOfDay(c.lastCheck || c.start) + 7 * DAY; const days = daysFromToday(due);
    if (days <= horizon) out.push({ type: 'cutting', cutting: c, due, days, icon: '🌱', title: `Revisar a ${c.name}`, sub: c.method === 'agua' ? 'Cambia el agua y mira si salieron raíces' : 'Mira cómo va y si ya echó raíces' });
  }
  return out.sort((a, b) => a.due - b.due);
}

function addTodoSheet(list, preset = {}, done) {
  const pad = (n) => String(n).padStart(2, '0');
  const d0 = new Date(preset.date || Date.now() + DAY);
  let kind = preset.kind || 'revision', pid = preset.plantId || list[0]?.id;
  sheet(`<h2>Agregar a la agenda</h2>
    <div class="field"><span class="label">¿Qué toca?</span><div class="tagchips" id="tk">${TODO_KINDS.map(([k, ic, l]) => `<button type="button" data-k="${k}" class="${k === kind ? 'on' : ''}">${ic} ${l}</button>`).join('')}</div></div>
    <div class="field"><span class="label">¿A cuál mata?</span><div class="seg wrap" id="tp">${list.map((p) => `<button type="button" data-p="${p.id}" class="${p.id === pid ? 'on' : ''}">${esc(p.name)}</button>`).join('')}</div></div>
    <div class="field"><label for="td">¿Cuándo?</label><input type="date" id="td" class="input" value="${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}"></div>
    <div class="field"><label for="tn">Nota (opcional)</label><input id="tn" class="input" placeholder="Ej: pasarla a una maceta más grande"></div>
    <button class="btn btn-dark btn-block" data-ok>Guardar</button>`, (el, close) => {
    el.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { kind = b.dataset.k; el.querySelectorAll('[data-k]').forEach((x) => x.classList.toggle('on', x === b)); });
    el.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { pid = b.dataset.p; el.querySelectorAll('[data-p]').forEach((x) => x.classList.toggle('on', x === b)); });
    el.querySelector('[data-ok]').onclick = async () => {
      const v = el.querySelector('#td').value; if (!v || !pid) return;
      const [y, m, d] = v.split('-').map(Number);
      const p = await db.get('plants', pid);
      p.todos = [...(p.todos || []), { id: uid(), kind, date: new Date(y, m - 1, d, 9).getTime(), note: el.querySelector('#tn').value.trim(), done: null }];
      await db.put('plants', p); close(); toast('Listo, lo puse en tu agenda 📅'); done && done();
    };
  });
}

async function doAgendaItem(it, again) {
  if (it.type === 'water') return soilSheet(it.plant, again);
  if (it.type === 'feed') { await logCare(it.plant, 'feed'); return again(); }
  if (it.type === 'sos') { await doRecoveryStep(it.plant, it.step); if (it.step.d !== 7 && it.step.d !== 14) again(); return; }
  if (it.type === 'cutting') return location.hash = `#/vivero/${it.cutting.id}`;
  if (it.type === 'todo') {
    if (it.todo.kind === 'foto') return location.hash = `#/crecimiento/${it.plant.id}`;
    const p = await db.get('plants', it.plant.id);
    const td = (p.todos || []).find((x) => x.id === it.todo.id); if (td) td.done = Date.now();
    await db.put('plants', p);
    const [, , lb] = todoKind(it.todo.kind);
    await db.put('events', { id: uid(), plantId: p.id, type: 'note', date: Date.now(), note: `${lb}${it.todo.note ? ': ' + it.todo.note : ''}.` });
    cheer(it.plant ? `${it.plant.name}: ¡gracias por cuidarme! 🌿` : '¡Hecho! 🌿'); again();
  }
}

async function viewAgenda() {
  const list = await plants();
  if (!list.length) {
    render(`<h1 class="page-title" style="margin-top:14px">Agenda</h1><p class="page-sub">Aquí verás qué toca revisar, regar y cuidar.</p>
      <div class="empty"><h3>Tu agenda está esperando</h3><p>Cuando agregues tu primera mata, Brote arma sus cuidados según su especie.</p><a class="btn btn-dark" href="#/nueva">${I.plus} Añadir mata</a></div>`);
    return;
  }
  const mode = state.agendaMode || 'lista';
  const items = await agendaItems(mode === 'mes' ? 45 : 14);
  const groups = { late: [], today: [], tomorrow: [], soon: [] };
  for (const t of items) (t.days < 0 ? groups.late : t.days === 0 ? groups.today : t.days === 1 ? groups.tomorrow : groups.soon).push(t);
  const row = async (t) => `<div class="row">
    <div class="thumb">${t.plant ? await plantImg(t.plant) : t.cutting ? await cuttingImg(t.cutting) : ''}</div>
    <div class="grow"><div class="title">${t.icon} ${esc(t.title)}</div>
    <div class="sub">${t.days > 1 ? cap(fmtDate(t.due, { weekday: 'long', day: 'numeric' })) + ' · ' : t.days < 0 ? `Desde hace ${plural(-t.days, 'día', 'días')} · ` : ''}${esc(t.sub)}</div></div>
    <button class="done-btn" data-i="${items.indexOf(t)}" aria-label="Hacer: ${esc(t.title)}">${I.check}</button></div>`;
  const block = async (label, arr, cls = '') => arr.length ? `<div class="group-label ${cls}">${label}</div><div class="list">${(await Promise.all(arr.map(row))).join('')}</div>` : '';

  let monthHTML = '';
  if (mode === 'mes') {
    const base = new Date(); base.setDate(1); base.setHours(0, 0, 0, 0);
    const mOff = state.agendaMonth || 0; base.setMonth(base.getMonth() + mOff);
    const first = (base.getDay() + 6) % 7; const daysIn = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    const byDay = {};
    const its = await agendaItems(400);
    for (const t of its) { const d = new Date(t.days < 0 ? startOfDay() : t.due); if (d.getMonth() === base.getMonth() && d.getFullYear() === base.getFullYear()) (byDay[d.getDate()] ||= []).push(t); }
    // Repite riegos futuros dentro del mes
    for (const p of list) if (p.waterEvery) { let d = nextDue(p, 'water'); if (d === null) continue; d = Math.max(d, startOfDay()); for (let k = 0; k < 40; k++) { d += p.waterEvery * DAY; const dd = new Date(d); if (dd > new Date(base.getFullYear(), base.getMonth() + 1, 0)) break; if (dd.getMonth() === base.getMonth()) (byDay[dd.getDate()] ||= []).push({ icon: '💧', title: `Revisar ${p.name}`, plant: p }); } }
    const sel = state.agendaDay || (mOff === 0 ? new Date().getDate() : 1);
    monthHTML = `<div class="month-head"><button class="icon-btn" data-mprev aria-label="Mes anterior">‹</button><b>${cap(base.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' }))}</b><button class="icon-btn" data-mnext aria-label="Mes siguiente">›</button></div>
      <div class="month">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<span class="mh">${d}</span>`).join('')}${'<span></span>'.repeat(first)}${Array.from({ length: daysIn }, (_, i) => i + 1).map((d) => { const its2 = byDay[d] || []; const isToday = mOff === 0 && d === new Date().getDate(); return `<button class="md ${isToday ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-d="${d}"><span>${d}</span><i>${[...new Set(its2.map((x) => x.icon))].slice(0, 3).join('')}</i></button>`; }).join('')}</div>
      <div class="group-label">${cap(new Date(base.getFullYear(), base.getMonth(), sel).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>
      <div class="list">${(byDay[sel] || []).map((t) => `<div class="row"><span class="ico">${t.icon}</span><div class="grow"><div class="title">${esc(t.title)}</div>${t.sub ? `<div class="sub">${esc(t.sub)}</div>` : ''}</div></div>`).join('') || '<div class="row"><div class="grow sub">Día libre para tus matas 🌿</div></div>'}</div>`;
  }

  const recent = [];
  for (const p of list) for (const e of (await db.eventsFor(p.id)).filter((x) => ['water', 'feed', 'check'].includes(x.type)).slice(0, 3)) recent.push({ ...e, plant: p });
  recent.sort((x, y) => y.date - x.date);
  const nowN = groups.late.length + groups.today.length;
  render(`<div class="agenda-top"><h1 class="page-title" style="margin:14px 0 0">Agenda</h1><button class="btn btn-sm btn-soft" data-add>${I.plus} Agregar</button></div>
    <p class="page-sub">${nowN ? `Hoy tus matas te piden ${plural(nowN, 'cosa', 'cosas')}. Toca el círculo cuando lo hagas.` : 'Hoy no te piden nada. Disfrútalas 🌿'}</p>
    <div class="tabs2" style="margin-bottom:14px"><button data-mode="lista" class="${mode === 'lista' ? 'on' : ''}">Lista</button><button data-mode="mes" class="${mode === 'mes' ? 'on' : ''}">Mes</button></div>
    ${mode === 'mes' ? monthHTML : `${await block('Para hoy', [...groups.late, ...groups.today])}${await block('Mañana', groups.tomorrow)}${await block('Próximos días', groups.soon)}
    ${!items.length ? '<div class="card-note">Las próximas dos semanas vienen tranquilas.</div>' : ''}
    ${recent.length ? `<div class="group-label">Hecho recientemente</div><div class="list">${recent.slice(0, 8).map((e) => `<div class="row"><span class="ico ${e.type}">${e.type === 'water' ? I.water : e.type === 'feed' ? I.feed : '🔍'}</span><div class="grow"><div class="title">${e.type === 'check' ? 'Revisión: tierra húmeda' : EVENT[e.type].label} · ${esc(e.plant.name)}</div><div class="sub">${cap(relDays(e.date))}</div></div></div>`).join('')}</div>` : ''}`}`);
  const again = () => setTimeout(router, 300);
  $view.querySelectorAll('.done-btn').forEach((b) => b.onclick = () => doAgendaItem(items[Number(b.dataset.i)], again));
  $view.querySelector('[data-add]').onclick = () => addTodoSheet(list, {}, again);
  $view.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { state.agendaMode = b.dataset.mode; viewAgenda(); });
  $view.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => { state.agendaDay = Number(b.dataset.d); viewAgenda(); });
  const mp = $view.querySelector('[data-mprev]'); if (mp) mp.onclick = () => { state.agendaMonth = (state.agendaMonth || 0) - 1; state.agendaDay = 1; viewAgenda(); };
  const mn = $view.querySelector('[data-mnext]'); if (mn) mn.onclick = () => { state.agendaMonth = (state.agendaMonth || 0) + 1; state.agendaDay = 1; viewAgenda(); };
}

// ---------------- Escáner ----------------
async function viewScan(q = {}) {
  if (q.plant && (!state.scan || state.scan.plantId !== q.plant || state.scan.result)) {
    state.scan = { plantId: q.plant, photoId: null, result: null };
    history.replaceState(null, '', '#/escanear');
  }
  if (!state.scan) state.scan = { plantId: null, photoId: null, result: null };
  const s = state.scan;
  const list = await plants();

  if (s.result) return renderScanResult();
  const u = usage('scan');

  const plantChips = list.length ? `<div class="field" style="margin-top:16px"><span class="label">¿Cuál de tus matas es?</span><div class="seg" id="s-plant">
      <button type="button" data-v="" class="${!s.plantId ? 'on' : ''}">Nueva / no sé</button>
      ${list.map((p) => `<button type="button" data-v="${p.id}" class="${s.plantId === p.id ? 'on' : ''}">${esc(p.name)}</button>`).join('')}</div>
      <span class="hint">Si eliges una, Brote la compara con sus revisiones anteriores y la guarda en su historial.</span></div>` : '';
  const live = !s.photoId;
  // En iPhone se usa la cámara del sistema: abre al instante y nunca pide permiso.
  const sysCam = isIOS() && (await db.setting('camMode', 'system')) === 'system';

  render(`<div class="agenda-top"><h1 class="page-title" style="margin:14px 0 0">Escanear mata</h1><a class="btn btn-sm btn-soft" href="#/mellevo">🛍️ ¿Me la llevo?</a></div>
    <p class="page-sub">${live ? 'Apunta a la mata completa y toca el botón para capturar.' : '¿Quieres sumar una foto de cerca antes de analizar?'}</p>
    <div class="scan-stage" id="stage">
      ${live ? (sysCam ? `<div class="scan-empty" id="cam-msg">${I.camera}<p>Toca el botón para abrir la cámara y tomarle la foto a tu mata.</p></div>` : `<video id="cam" playsinline muted autoplay></video><div class="scan-empty" id="cam-msg">${I.camera}<p>Abriendo la cámara…</p></div>`) : `<img src="${await photoURL(s.photoId, true)}" alt="">`}
      <div class="scan-frame"><i></i><i></i><i></i><i></i></div>
      ${live ? `<div class="cam-bar"><button class="cam-side" data-gal aria-label="Elegir de la galería">${I.image}</button><button class="shutter" data-shot aria-label="Capturar foto"></button><span class="cam-side ghost"></span></div>` : ''}
    </div>
    ${s.photoId ? `<div class="closeup">
        ${s.photo2 ? `<div class="cu-thumb"><img src="${await photoURL(s.photo2)}" alt=""><button data-rm2 aria-label="Quitar foto de cerca">✕</button></div><div class="cu-txt"><b>Foto de cerca lista</b><span>Se usará para el diagnóstico.</span></div>`
          : `<button class="cu-add" data-add2>${I.plus}</button><div class="cu-txt"><b>Agrega una foto de cerca</b><span>De la hoja o zona que te preocupa. Mejora mucho el diagnóstico (opcional).</span></div>`}
      </div>
      <div class="btn-row" style="margin-top:12px"><button class="btn btn-soft" data-retake>${I.camera} Repetir</button><button class="btn btn-dark" data-analyze>${I.scan} Analizar</button></div>` : ''}
    ${plantChips}
    <p class="hint center" style="margin-top:12px">Gratis · ${u ? `${Math.max(0, u.limit - u.used)} de ${u.limit} escaneos disponibles hoy` : 'hasta 100 escaneos al día'}</p>`);

  const cam = document.getElementById('file-camera');
  const gal = document.getElementById('file-gallery');
  const useFile = async (file) => { if (!file) return; pauseCamera(); s.photoId = await savePhoto(file); router(); };
  const take = (input) => {
    input.value = '';
    input.onchange = () => useFile(input.files[0]);
    input.click();
  };
  const g = $view.querySelector('[data-gal]'); if (g) g.onclick = () => take(gal);
  const r = $view.querySelector('[data-retake]'); if (r) r.onclick = () => { s.photoId = null; s.photo2 = null; router(); };
  const a2 = $view.querySelector('[data-add2]'); if (a2) a2.onclick = async () => { const f = await pickPhoto(); if (!f) return; s.photo2 = await savePhoto(f); router(); };
  const r2 = $view.querySelector('[data-rm2]'); if (r2) r2.onclick = () => { s.photo2 = null; router(); };
  $view.querySelectorAll('#s-plant button').forEach((b) => b.onclick = () => {
    s.plantId = b.dataset.v || null;
    $view.querySelectorAll('#s-plant button').forEach((x) => x.classList.toggle('on', x === b));
  });

  if (live && sysCam) {
    $view.querySelector('[data-shot]').onclick = () => take(cam);
    $view.querySelector('#stage').onclick = (e) => { if (!e.target.closest('button')) take(cam); };
  } else if (live) {
    const video = $view.querySelector('#cam');
    const msg = $view.querySelector('#cam-msg');
    const shot = $view.querySelector('[data-shot]');
    let ok = false;
    try {
      const stream = await getCamera();
      if (!document.body.contains(video)) { pauseCamera(); return; }
      video.srcObject = stream;
      await video.play().catch(() => {});
      msg.remove(); ok = true;
    } catch (e) {
      msg.innerHTML = `${I.camera}<p>No pude abrir la cámara aquí. Toca el botón para tomar la foto.</p>`;
      video.remove();
    }
    shot.onclick = async () => {
      if (!ok || !video.videoWidth) { take(cam); return; }
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      shot.classList.add('flash');
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
      useFile(blob);
    };
  }
  const a = $view.querySelector('[data-analyze]');
  if (a) a.onclick = runAnalysis;
  if (s.autoRun && a) { s.autoRun = false; setTimeout(runAnalysis, 50); }
}

async function runAnalysis() {
  const s = state.scan;
  const stage = $view.querySelector('#stage');
  stage.insertAdjacentHTML('beforeend', '<div class="scan-line"></div><div class="scan-status" id="st">Mirando las hojas…</div>');
  $view.querySelectorAll('.btn').forEach((b) => b.setAttribute('disabled', ''));
  const msgs = ['Mirando las hojas…', 'Identificando la especie…', 'Revisando riego y luz…', 'Buscando plagas…', 'Preparando recomendaciones…'];
  let i = 0;
  const timer = setInterval(() => { const st = document.getElementById('st'); if (st) st.textContent = msgs[++i % msgs.length]; }, 1700);
  try {
    const plant = s.plantId ? await db.get('plants', s.plantId) : null;
    const species = plant ? await speciesById(plant.speciesId) : null;
    const recent = plant ? (await db.eventsFor(plant.id)).filter((e) => e.type === 'scan').slice(0, 3) : [];
    s.hadPrevious = recent.length > 0;
    const mineIds = new Set((await plants()).map((p) => p.speciesId).filter(Boolean));
    const known = (await allSpecies()).filter((x) => mineIds.has(x.id)).map((x) => x.name);
    const imgs = [await photoBase64(s.photoId)];
    if (s.photo2) imgs.push(await photoBase64(s.photo2));
    const guides = (await allSpecies()).map((x) => (x.latin || '').toLowerCase()).filter(Boolean);
    const sosNow = state.sos && state.sos.plantId === s.plantId ? state.sos : null;
    const symptoms = sosNow ? sosNow.symptoms.map((k) => (SYMPTOMS.find((x) => x[0] === k) || [k, k])[1].toLowerCase()) : [];
    const result = await analyzePhoto(imgs, { plant, species, recent, knownSpecies: known, guides, symptoms, onSpecies: (top) => {
      clearInterval(timer);
      const st = document.getElementById('st');
      if (st) st.textContent = `Es ${top.commonNames?.[0] || top.latin} (${Math.round(top.score * 100)}%). Revisando su salud…`;
    } });
    clearInterval(timer);
    if (!s.hadPrevious) result.trend = '';
    if (result.isPlant === false) {
      toast('No alcanzo a ver una mata en la foto. ¿Probamos con otra?');
      s.photoId = null; router(); return;
    }
    s.result = result;
    s.species = await ensureSpeciesFromScan(result);
    s.saved = false;
    if (plant) {
      await saveScanTo(plant, s);
      if (sosNow && sosNow.step === 7) { const pl = await db.get('plants', plant.id); const st = pl.recovery?.steps.find((x) => x.d === 7); if (st && !st.done) { st.done = Date.now(); await db.put('plants', pl); } }
      if (!plant.speciesId) { plant.speciesId = s.species.id; await syncCare(plant, s.species); await db.put('plants', plant); }
    }
    renderScanResult();
  } catch (e) {
    clearInterval(timer);
    console.error(e);
    const st = document.getElementById('st');
    if (st) st.textContent = e.message;
    $view.querySelector('.scan-line')?.remove();
    $view.querySelectorAll('.btn').forEach((b) => b.removeAttribute('disabled'));
  }
}

async function saveScanTo(plant, s) {
  const prev = (await db.eventsFor(plant.id)).find((e) => e.type === 'scan' && e.photoId === s.photoId);
  if (prev) await db.del('events', prev.id);
  await db.put('events', { id: uid(), plantId: plant.id, type: 'scan', date: Date.now(), photoId: s.photoId, data: { ...scanData(s.result), closeupId: s.photo2 || null } });
  s.saved = plant.id;
}

function scanData(r) {
  return { idSource: r.idSource || '', idScore: r.idScore || null, commonName: r.commonName, latin: r.latin, status: r.status, diagnosisConfidence: r.diagnosisConfidence || '', summary: r.summary, trend: r.trend || '', findings: r.findings || [], nextSteps: r.nextSteps || [], confidence: r.confidence };
}

// Foto con flechas que señalan dónde está cada problema.
function okBox(b) { return Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number' && n >= 0 && n <= 1000) && b[2] > b[0] && b[3] > b[1]; }
function markedPhoto(url, findings, cls = '') {
  const marks = (findings || []).map((f, i) => ({ f, i })).filter((x) => okBox(x.f.box));
  if (!url) return '';
  return `<div class="marked ${cls}"><img src="${url}" alt="">${marks.map(({ f, i }) => {
    const [y0, x0, y1, x1] = f.box.map((n) => n / 10);
    const cx = (x0 + x1) / 2;
    // La flecha va encima del recuadro; si no cabe, debajo; si tampoco, dentro apuntando hacia abajo.
    const pos = y0 >= 14 ? 'up' : y1 <= 86 ? 'down' : 'inside';
    const top = pos === 'up' ? y0 : pos === 'down' ? y1 : y0 + 1;
    return `<span class="mk-box" style="top:${y0}%;left:${x0}%;width:${x1 - x0}%;height:${y1 - y0}%"></span>
      <span class="mk-pin ${pos}" style="left:${Math.min(92, Math.max(8, cx))}%;top:${top}%"><b>${i + 1}</b><svg viewBox="0 0 24 30" aria-hidden="true"><path d="M12 2v22M5 17l7 8 7-8" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
  }).join('')}</div>`;
}

async function renderScanResult() {
  const s = state.scan;
  const r = tidy(s.result);
  const sp = s.species;
  const cls = statusCls(r.status);
  const savedPlant = s.saved ? await db.get('plants', s.saved) : null;
  const list = await plants();
  const trendTxt = { mejora: '📈 Va mejorando respecto a la revisión anterior', igual: '➡️ Sigue igual que en la revisión anterior', empeora: '📉 Está peor que en la revisión anterior' }[r.trend] || '';

  render(`<div class="topbar"><button class="back" data-new>${I.back} Nuevo escaneo</button></div>
    <div class="result-head"><div class="thumb"><img src="${await photoURL(s.photoId)}" alt=""></div>
      <div><h1>${esc(cap(r.commonName || 'Mata'))}</h1><p>${esc(r.latin || '')}${r.corrected ? '' : r.idSource ? ` · ${r.idScore}% de coincidencia` : r.confidence ? ` · confianza ${esc(r.confidence)}` : ''}</p>${r.idSource && !r.corrected ? (r.idScore >= 80 && r.agree ? `<span class="chip ok" style="margin-top:6px">${I.check} Confirmada por Pl@ntNet y Gemini</span>` : `<span class="chip" style="margin-top:6px">${I.check} Identificada con ${esc(r.idSource)}</span>`) : ''}</div></div>
    ${!r.corrected && (!r.idScore || r.idScore < 80 || r.agree === false) ? `<div class="confirm-card"><b>${s.photo2 ? 'Aún no es seguro del todo' : '¿La confirmamos?'}</b><span>${s.photo2 ? 'Prueba con otra foto de cerca, con buena luz, de una hoja por ambos lados o de su flor.' : 'Con una segunda foto de cerca de una hoja (o de su flor) la identificación suele subir por encima del 90 %.'}</span><button class="btn btn-dark btn-sm" data-confirm>${I.camera} ${s.photo2 ? 'Cambiar foto de cerca' : 'Agregar foto de cerca'}</button></div>` : ''}
    ${r.corrected ? `<div class="banner green">${I.check}<span>Especie corregida por ti.</span></div>` : r.confidence && r.confidence !== 'alta' ? `<div class="banner">${I.alert}<span>No estoy del todo seguro de la especie. Si no es, corrígela abajo.</span></div>` : ''}
    <div class="card-note small" style="margin:10px 0 12px">
      ${r.features ? `<p style="margin:0 0 10px"><b>Lo que reconocí:</b> ${esc(r.features)}</p>` : ''}
      <span class="label" style="font-weight:700;color:var(--green)">¿No es ${esc(r.commonName || 'esta')}?</span>
      <div class="chips" style="margin:8px 0 0">${(r.alternatives || []).filter((x) => x && x.commonName).slice(0, 2).map((x, i) => `<button data-alt="${i}">${esc(cap(x.commonName))}${x.score ? ` · ${x.score}%` : ''}</button>`).join('')}<button data-fix>Escribir cuál es</button></div>
    </div>
    <div class="status-card ${cls}"><div class="st">${cls === 'ok' ? I.ok : I.alert} ${esc(r.status || 'Revisión')}</div>
      <p>${esc(r.summary || '')}</p>${trendTxt ? `<p><b>${trendTxt}</b></p>` : ''}</div>
    ${savedPlant ? `<div class="banner green">${I.check}<span>Guardado en el historial de <b>${esc(savedPlant.name)}</b>.</span></div>` : ''}
    ${await (async () => {
      const so = state.sos && savedPlant && state.sos.plantId === savedPlant.id ? state.sos : null;
      if (!so && !(savedPlant && cls !== 'ok' && !savedPlant.recovery)) return '';
      if (so && so.step === 7) return `<div class="plan-offer"><b>✓ Foto del día 7 lista</b><span>Brote la comparará con la revisión inicial. El día 14 compararás los resultados.</span></div>`;
      const conf = r.diagnosisConfidence ? { alta: 'Alta', media: 'Media', baja: 'Baja' }[r.diagnosisConfidence] || r.diagnosisConfidence : '';
      return `<div class="plan-offer">${so ? `<b>SOS para ${esc(savedPlant.name)}</b>` : `<b>¿Armamos un plan para ${esc(savedPlant.name)}?</b>`}
        ${conf ? `<span>Confianza del diagnóstico: <b>${conf}</b>${conf !== 'Alta' ? ' · una foto de cerca de la zona afectada ayuda a afinarlo' : ''}</span>` : ''}
        <span>Plan de 14 días: revisión hoy, comprobar el día 3, foto nueva el día 7 y comparar el día 14.</span>
        <button class="btn btn-dark btn-sm" data-plan>🩺 Empezar plan de recuperación</button></div>`;
    })()}
    ${(r.findings || []).length ? `<div class="section-title"><h2>Lo que noto</h2></div>${r.findings.some((f) => okBox(f.box)) ? markedPhoto(await photoURL(s.photoId, true), r.findings) + '<p class="small muted center" style="margin:6px 0 12px">Las flechas señalan dónde está cada problema.</p>' : ''}${r.findings.map((f, i) => `<div class="finding"><h3>${okBox(f.box) ? `<span class="fnum">${i + 1}</span>` : ''}${esc(cap(f.issue))}</h3><div class="ev">${esc(f.evidence)}</div><div class="ac">${I.check}<span>${esc(f.action)}</span></div></div>`).join('')}` : ''}
    ${(r.nextSteps || []).length ? `<div class="section-title"><h2>Lo que puedes hacer</h2></div><ol class="steps">${r.nextSteps.map((x, i) => `<li><b>${i + 1}</b><span>${esc(x)}</span></li>`).join('')}</ol>` : ''}
    <div class="section-title"><h2>Cuidados</h2></div>
    <div class="info-block">${careRows(sp)}</div>
    <div class="stack" style="margin-top:18px">
      ${savedPlant ? `<a class="btn btn-dark btn-block" href="#/mata/${savedPlant.id}">Ver a ${esc(savedPlant.name)}</a><button class="btn btn-soft btn-block" data-cover>${I.image} Usar como foto principal</button>`
        : `<button class="btn btn-dark btn-block" data-addnew>${I.plus} Agregar como mata nueva</button>
           ${list.length ? `<button class="btn btn-soft btn-block" data-attach>${I.sprout} Es una de mis matas</button>` : ''}`}
      <a class="btn btn-soft btn-block" href="#/guia/${sp.id}">Ver guía de ${esc(sp.name)}</a>
      <a class="btn btn-ghost btn-block" href="#/asistente">${I.chat} Preguntar algo más</a>
    </div>
    <p class="legal">Diagnóstico orientativo hecho por IA a partir de fotos. Si la mata empeora rápido, confírmalo en un vivero.${r.idSource ? '<br>La identificación de especies usa la API de reconocimiento de Pl@ntNet (my.plantnet.org).' : ''}</p>`);

  $view.querySelector('[data-new]').onclick = () => { state.scan = null; state.sos = null; router(); };
  const planBtn = $view.querySelector('[data-plan]');
  if (planBtn) planBtn.onclick = async () => {
    const pid = s.saved; const syms = state.sos && state.sos.plantId === pid ? state.sos.symptoms : [];
    const ev = (await db.eventsFor(pid)).find((e) => e.type === 'scan');
    await startRecovery(pid, syms, ev?.id);
    state.sos = null; state.scan = null; confetti();
    toast(`${(await db.get('plants', pid))?.name || 'Tu mata'}: gracias por cuidarme. Vamos paso a paso 🩺`);
    location.hash = `#/mata/${pid}`;
  };
  const cf = $view.querySelector('[data-confirm]');
  if (cf) cf.onclick = async () => {
    const file = await pickPhoto(); if (!file) return;
    s.photo2 = await savePhoto(file);
    s.result = null; s.autoRun = true;
    if (s.saved) s.plantId = s.saved;
    router();
  };
  $view.querySelectorAll('[data-alt]').forEach((b) => b.onclick = () => { const x = r.alternatives[Number(b.dataset.alt)]; correctSpecies(x.commonName, x.latin || ''); });
  $view.querySelector('[data-fix]').onclick = () => {
    sheet(`<h2>¿Qué mata es?</h2><p class="lead">Escribe el nombre que conozcas (común o científico). Brote actualiza la guía y el historial.</p>
      <input class="input" id="fx" placeholder="Ej: Palo de agua, Singonio, Begonia…" list="fx-list"><datalist id="fx-list">${CATALOG.map((c) => `<option>${esc(c.name)}</option>`).join('')}</datalist>
      <div style="height:12px"></div><button class="btn btn-dark btn-block" data-ok>Corregir</button>`, (el, close) => {
      const inp = el.querySelector('#fx'); setTimeout(() => inp.focus(), 250);
      el.querySelector('[data-ok]').onclick = () => { const v = inp.value.trim(); if (!v) return; close(); correctSpecies(v, ''); };
    });
  };
  const cov = $view.querySelector('[data-cover]');
  if (cov) cov.onclick = async () => { savedPlant.photoId = s.photoId; await db.put('plants', savedPlant); toast('Esta será su foto principal'); };
  const add = $view.querySelector('[data-addnew]');
  if (add) add.onclick = () => {
    state.pendingScan = { photoId: s.photoId, data: scanData(r) };
    state.scan = null;
    location.hash = `#/nueva?species=${encodeURIComponent(sp.id)}&photo=${s.photoId}`;
  };
  const att = $view.querySelector('[data-attach]');
  if (att) att.onclick = () => {
    sheet(`<h2>¿Cuál es?</h2><p class="lead">La revisión se guardará en su historial.</p><div class="list">${list.map((p) => `<button class="row" style="width:100%;border:0;background:none;text-align:left;cursor:pointer" data-p="${p.id}"><div class="grow"><div class="title">${esc(p.name)}</div><div class="sub">${esc(p.location || '')}</div></div></button>`).join('')}</div>`, (el, close) => {
      el.querySelectorAll('[data-p]').forEach((b) => b.onclick = async () => {
        const p = await db.get('plants', b.dataset.p);
        await saveScanTo(p, s);
        if (!p.speciesId) { p.speciesId = sp.id; await syncCare(p, sp); await db.put('plants', p); }
        close(); toast(`${p.name}: ¡gracias por revisarme! 🔍`); renderScanResult();
      });
    });
  };
}

async function correctSpecies(name, latin) {
  const s = state.scan;
  toast('Actualizando la especie…');
  let sp = await findSpecies(latin, name);
  if (!sp) {
    let care = {};
    try { care = await careFor(name, latin); } catch (e) { care = { commonName: name, latin }; }
    sp = await ensureSpeciesFromScan({ commonName: care.commonName || name, latin: care.latin || latin, care });
  }
  const prevSpecies = s.species;
  s.species = sp;
  s.result = { ...s.result, commonName: sp.name, latin: sp.latin, confidence: 'alta', corrected: true, alternatives: [] };
  if (s.saved) {
    const ev = (await db.eventsFor(s.saved)).find((e) => e.type === 'scan' && e.photoId === s.photoId);
    if (ev) { ev.data = { ...ev.data, commonName: sp.name, latin: sp.latin, corrected: true }; await db.put('events', ev); }
    const p = await db.get('plants', s.saved);
    if (p && (!p.speciesId || p.speciesId === prevSpecies?.id)) { p.speciesId = sp.id; await syncCare(p, sp); await db.put('plants', p); }
  }
  // Si la guía equivocada la creó el escáner y nadie la usa, se borra.
  if (prevSpecies && prevSpecies.source === 'ia' && prevSpecies.id !== sp.id && !(await plants()).some((p) => p.speciesId === prevSpecies.id)) await db.del('species', prevSpecies.id);
  renderScanResult();
}

function careRows(sp) {
  const rows = [
    [I.sun, 'Luz', sp.light || (sp.levels || []).map((l) => LIGHT_LEVELS[l]).join(', ')],
    [I.water, 'Riego', `${sp.water || ''}${sp.waterDays ? ` <span class="muted">(cada ~${sp.waterDays} días)</span>` : ''}`],
    [I.drop2, 'Humedad', sp.humidity],
    [I.soil, 'Sustrato', sp.soil],
    [I.feed, 'Abono', sp.feed],
    [I.paw, 'Mascotas', sp.toxicNote || (sp.toxic ? 'Tóxica para mascotas.' : '')],
  ].filter((r) => r[2]);
  let html = rows.map(([ic, k, v]) => `<div class="info-row"><span class="ico">${ic}</span><div><div class="k">${k}</div><div class="v">${k === 'Riego' ? v : esc(v)}</div></div></div>`).join('');
  if (sp.problems?.length) html += `<div class="info-row"><span class="ico">${I.bug}</span><div><div class="k">Problemas comunes</div><div class="v">${sp.problems.map((x) => `• ${esc(x)}`).join('<br>')}</div></div></div>`;
  return html || '<div class="info-row"><div class="v muted">Escanéala para completar sus cuidados.</div></div>';
}


// ---------------- Guías ----------------
async function viewGuides() {
  const species = await allSpecies();
  const list = await plants();
  const counts = {};
  list.forEach((p) => { if (p.speciesId) counts[p.speciesId] = (counts[p.speciesId] || 0) + 1; });
  const favs = new Set(await db.setting('favorites', []));
  const mine = species.filter((s) => counts[s.id] || s.source !== 'catalog' || favs.has(s.id));
  if (!mine.length && state.guideTab === 'mine') state.guideTab = 'all';

  render(`<h1 class="page-title" style="margin-top:14px">Guías</h1>
    <p class="page-sub">Una tarjeta por especie con todo lo que necesita.</p>
    <div class="tabs2"><button data-t="mine" class="${state.guideTab === 'mine' ? 'on' : ''}">Mis especies</button><button data-t="all" class="${state.guideTab === 'all' ? 'on' : ''}">Todas (${species.length})</button></div>
    <div class="search">${I.search}<input class="input" id="g-q" placeholder="Buscar por nombre…" autocomplete="off"></div>
    <div id="g-list"></div>
    <a class="btn btn-soft btn-block" href="#/encuentra" style="margin-top:8px">${I.sprout} Encuentra la mata ideal para tu espacio</a>`);

  const draw = async () => {
    const qv = $view.querySelector('#g-q').value.trim().toLowerCase();
    const base = state.guideTab === 'mine' ? mine : species;
    const items = base.filter((s) => !qv || s.name.toLowerCase().includes(qv) || s.latin.toLowerCase().includes(qv));
    let html = '';
    for (const s of items) html += await guideCard(s, counts[s.id], favs.has(s.id));
    $view.querySelector('#g-list').innerHTML = html || `<div class="empty"><h3>${state.guideTab === 'mine' ? 'Aún no tienes especies' : 'Sin resultados'}</h3><p>${state.guideTab === 'mine' ? 'Cuando agregues o escanees matas, sus guías aparecen aquí.' : 'Prueba con otro nombre o escanea la mata para crear su guía.'}</p></div>`;
    wireHearts($view, favs);
    hydrateWiki($view);
  };
  $view.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { state.guideTab = b.dataset.t; viewGuides(); });
  $view.querySelector('#g-q').oninput = draw;
  draw();
}

async function guideCard(s, count, fav) {
  return `<a class="guide-card" href="#/guia/${s.id}"><div class="art">${await speciesImg(s)}</div>
    <div style="min-width:0"><h3>${esc(s.name)}</h3><div class="lat">${esc(s.latin)}</div>
    <div class="tags">${count ? `<span class="chip ok">Tienes ${count}</span>` : ''}${s.easy ? '<span class="chip">Fácil</span>' : ''}<span class="chip">${esc(s.style)}</span>${s.toxic ? '<span class="chip warn">Tóxica mascotas</span>' : ''}${s.source === 'ia' ? '<span class="chip">Del escáner</span>' : ''}</div></div>
    <button class="heart ${fav ? 'on' : ''}" data-fav="${s.id}" aria-label="Favorita ${esc(s.name)}">${I.heart}</button></a>`;
}

function wireHearts(root, favs) {
  root.querySelectorAll('[data-fav]').forEach((b) => b.onclick = async (e) => {
    e.preventDefault(); e.stopPropagation();
    const id = b.dataset.fav;
    if (favs.has(id)) favs.delete(id); else favs.add(id);
    await db.set('favorites', [...favs]);
    b.classList.toggle('on', favs.has(id));
  });
}

async function viewGuide(q, id) {
  const sp = await speciesById(id);
  if (!sp) { location.hash = '#/guias'; return; }
  const mine = (await plants()).filter((p) => p.speciesId === id);
  const favs = new Set(await db.setting('favorites', []));
  let mineHtml = '';
  for (const p of mine) mineHtml += `<a class="row" href="#/mata/${p.id}"><div class="thumb">${await plantImg(p)}</div><div class="grow"><div class="title">${esc(p.name)}</div><div class="sub">${esc(p.location || '')}</div></div></a>`;

  render(`${backBar('#/guias', `<button class="heart ${favs.has(id) ? 'on' : ''}" data-fav="${id}" aria-label="Lista de deseos">${I.heart}</button>`)}
    <div class="cover" style="aspect-ratio:16/11">${await speciesImg(sp)}</div>
    <p class="hint wiki-credit" style="margin:6px 4px 0">Foto de referencia: Wikipedia / Wikimedia Commons</p>
    <div class="detail-head"><h1>${esc(sp.name)}</h1><p><i>${esc(sp.latin)}</i></p></div>
    <div class="tags" style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 14px">${sp.easy ? '<span class="chip ok">Fácil de cuidar</span>' : '<span class="chip">Requiere atención</span>'}<span class="chip">${esc(sp.style)}</span>${(sp.levels || []).map((l) => `<span class="chip">${I.sun} ${LIGHT_LEVELS[l]}</span>`).join('')}${sp.toxic ? '<span class="chip warn">Tóxica para mascotas</span>' : '<span class="chip ok">Segura con mascotas</span>'}</div>
    ${sp.detail ? `<p style="line-height:1.55;margin:0 0 16px">${esc(sp.detail)}</p>` : ''}
    ${mine.length ? await toxicWarning(sp) : ''}
    ${await fitCard(sp)}
    ${mine.length ? '' : `<button class="btn ${favs.has(id) ? 'btn-soft' : 'btn-dark'} btn-block" data-wish style="margin:12px 0 4px">${favs.has(id) ? '✓ En tu lista de deseos' : '♡ Agregar a mi lista de deseos'}</button>`}
    <div class="info-block">${careRows(sp)}</div>
    ${mine.length ? `<div class="section-title"><h2>Tus matas</h2><span class="count">${mine.length}</span></div><div class="list">${mineHtml}</div>` : ''}
    <div class="stack" style="margin-top:18px">
      <a class="btn btn-dark btn-block" href="#/nueva?species=${encodeURIComponent(id)}">${I.plus} Agregar una ${esc(sp.name.toLowerCase())}</a>
      ${sp.ncsu ? `<a class="btn btn-soft btn-block" href="${ncsuLink(sp.latin)}" target="_blank" rel="noopener">${I.link} Consultar ficha de NC State</a>` : ''}
    </div>
    ${sp.source === 'ia' ? '<p class="legal">Guía creada por el escáner de Brote con IA.</p>' : ''}`);
  wireBack();
  wireHearts($view, favs);
  const wb = $view.querySelector('[data-wish]');
  if (wb) wb.onclick = async () => { const f2 = new Set(await db.setting('favorites', [])); f2.has(id) ? f2.delete(id) : f2.add(id); await db.set('favorites', [...f2]); toast(f2.has(id) ? '♡ Guardada en tu lista de deseos' : 'Quitada de tu lista'); viewGuide(q, id); };
  const hb = $view.querySelector('[data-home]');
  if (hb) hb.onclick = () => homeSheet(() => viewGuide(q, id));
}

// ---------------- Encuentra tu mata ----------------
async function viewFinder() {
  const f = state.finder;
  if (!state.finderProfiled) {
    state.finderProfiled = true;
    const pr = await getProfile();
    if (hasPets(pr) || pr.kids) f.tags.includes('pets') || f.tags.push('pets');
    if (pr.exp === 'principiante') f.tags.includes('beginner') || f.tags.push('beginner');
    if (pr.time === 'poco') f.tags.includes('travel') || f.tags.push('travel');
  }
  const species = await allSpecies();
  const favs = new Set(await db.setting('favorites', []));
  const qn = (f.q || '').trim().toLowerCase();
  const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const matches = qn
    ? species.filter((p) => norm(p.name).includes(norm(qn)) || norm(p.latin).includes(norm(qn)))
    : species.filter((p) => { if (f.fav) return favs.has(p.id); const t = speciesTags(p); return (f.level === -1 || (p.levels || []).includes(f.level)) && (f.shape === 'Todas' || p.style === f.shape) && f.tags.every((k) => t[k]); });
  let cards = '';
  for (const s of matches) cards += await guideCard(s, 0, favs.has(s.id));
  const emptyMsg = qn ? `No tengo “${esc(f.q)}” en las guías todavía.` : f.fav ? 'Toca el corazón de una mata para guardarla en tu lista de deseos y tenerla presente antes de comprarla.' : 'Prueba otra forma o ajusta el filtro de cuidado.';

  render(`${backBar('#/')}
    <h1 class="page-title">Encuentra tu mata</h1>
    <p class="page-sub">Filtra según tu espacio o pídele ideas al experto.</p>
    <div class="search">${I.search}<input class="input" id="fq" placeholder="Buscar entre ${species.length} matas…" value="${esc(f.q || '')}" autocomplete="off"></div>
    ${qn || f.fav ? '' : await (async () => { const strip = await recoStrip(8); return strip ? `<div class="section-title" style="margin-top:8px"><h2 style="font-size:21px">Te podrían gustar</h2></div><p class="hint" style="margin:-6px 4px 10px">Según las matas que ya tienes.</p>${strip}` : ''; })()}
    ${qn ? '' : `<div class="tabs2"><button data-v="0" class="${!f.fav ? 'on' : ''}">Para mi espacio</button><button data-v="1" class="${f.fav ? 'on' : ''}">Mi lista de deseos</button></div>`}
    ${qn || f.fav ? '' : `<a class="wx-ask" href="#/luz" style="text-decoration:none;margin:0 0 12px"><span>☀️</span><span><b>¿Qué mata va en ese rincón?</b>Mide la luz y te digo cuáles funcionan.</span></a>`}
    ${!f.fav && !qn ? `<div class="filters">
      <div class="frow"><span style="display:flex;gap:6px;align-items:center"><span style="width:20px">${I.sun}</span> Luz</span><select class="input" id="fl"><option value="-1" ${f.level === -1 ? 'selected' : ''}>Cualquiera</option>${LIGHT_LEVELS.map((l, i) => `<option value="${i}" ${i === f.level ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="frow"><span style="display:flex;gap:6px;align-items:center"><span style="width:20px">${I.leaf}</span> Forma</span><select class="input" id="fs">${SHAPES.map((s) => `<option ${s === f.shape ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="tagchips">${FINDER_TAGS.map(([k, label]) => `<button type="button" data-tag="${k}" class="${f.tags.includes(k) ? 'on' : ''}">${label}</button>`).join('')}</div>
    </div>` : ''}
    ${!f.fav && !qn && f.level === 0 ? `<div class="banner" style="margin-bottom:12px">${I.alert}<span>${DARK_MSG} Estas son las que mejor aguantan rincones muy oscuros. <button class="link-btn" data-lighthelp>Opciones de iluminación</button></span></div>` : ''}
    ${qn ? `<p class="hint" style="margin:0 4px 10px">${plural(matches.length, 'resultado', 'resultados')} para “${esc(f.q)}”.</p>` : !f.fav ? `<p class="hint" style="margin:0 4px 10px">${plural(matches.length, 'mata encaja', 'matas encajan')} con tu espacio.</p>` : ''}
    ${matches.length ? cards : `<div class="card-note">${emptyMsg}${qn ? `<div style="height:10px"></div><button class="btn btn-dark btn-block" data-aiguide>${I.sprout} Crear su guía con el experto</button>` : ''}</div>`}
    <div class="section-title"><h2>Pregúntale al experto</h2></div>
    <div class="card-note"><p class="small" style="margin:0 0 10px">Describe tu espacio y te recomienda matas que funcionen ahí.</p>
      <textarea class="input" id="fr" placeholder="Ej: apartamento en Bogotá, ventana al occidente, tengo un gato y viajo seguido"></textarea>
      <div style="height:10px"></div><button class="btn btn-dark btn-block" data-rec>${I.sprout} Recomiéndame</button><div id="rec-out"></div></div>`);
  wireBack();
  wireHearts($view, favs);
  $view.querySelectorAll('.tabs2 button').forEach((b) => b.onclick = () => { f.fav = b.dataset.v === '1'; viewFinder(); });
  const fq = $view.querySelector('#fq');
  let tq; fq.oninput = () => { clearTimeout(tq); tq = setTimeout(async () => { f.q = fq.value; await viewFinder(); const n = $view.querySelector('#fq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 350); };
  const ag = $view.querySelector('[data-aiguide]');
  if (ag) ag.onclick = async () => {
    ag.setAttribute('disabled', ''); ag.textContent = 'Preparando la guía…';
    try {
      const care = await careFor(f.q.trim(), '');
      const sp = await ensureSpeciesFromScan({ commonName: care.commonName || f.q.trim(), latin: care.latin || '', care });
      f.q = ''; location.hash = `#/guia/${sp.id}`;
    } catch (e) { toast(e.message); ag.removeAttribute('disabled'); ag.textContent = 'Crear su guía con el experto'; }
  };
  const fl = $view.querySelector('#fl'); if (fl) fl.onchange = () => { f.level = Number(fl.value); viewFinder(); };
  const fs = $view.querySelector('#fs'); if (fs) fs.onchange = () => { f.shape = fs.value; viewFinder(); };
  $view.querySelectorAll('[data-tag]').forEach((b) => b.onclick = () => {
    const k = b.dataset.tag;
    f.tags = f.tags.includes(k) ? f.tags.filter((x) => x !== k) : [...f.tags.filter((x) => !((k === 'cold' && x === 'warm') || (k === 'warm' && x === 'cold'))), k];
    const y = window.scrollY; viewFinder().then(() => window.scrollTo(0, y));
  });
  $view.querySelector('[data-rec]').onclick = async (e) => {
    const desc = $view.querySelector('#fr').value.trim();
    const out = $view.querySelector('#rec-out');
    if (!desc) { toast('Cuéntame primero cómo es tu espacio'); return; }
    e.currentTarget.setAttribute('disabled', ''); out.innerHTML = '<p class="hint" style="margin-top:10px">Pensando…</p>';
    try {
      const r = await recommend(desc);
      out.innerHTML = `<div style="margin-top:12px">${(r.items || []).map((x) => `<div class="finding rec">${wikiSlot(x.latin, 'De piso', hashCode(x.latin || x.commonName || ''))}<h3>${esc(cap(x.commonName))} <span class="muted small"><i>${esc(x.latin)}</i></span></h3><div class="ev">${esc(x.why)}</div><div class="ac">${I.water}<span>${esc(x.care)}</span></div><div class="tags" style="display:flex;gap:6px;margin-top:8px">${x.easy ? '<span class="chip ok">Fácil</span>' : ''}${x.toxic ? '<span class="chip warn">Tóxica mascotas</span>' : '<span class="chip ok">Segura con mascotas</span>'}</div></div>`).join('')}</div>`;
      hydrateWiki(out);
    } catch (err) { out.innerHTML = `<p class="hint" style="margin-top:10px">${esc(err.message)}</p>`; }
    $view.querySelector('[data-rec]')?.removeAttribute('disabled');
  };
}

// ---------------- Asistente ----------------
async function gardenContext() {
  const list = await plants();
  const lines = [];
  for (const p of list) {
    const sp = await speciesById(p.speciesId);
    const sc = await lastScan(p.id);
    lines.push(`- ${p.name}: ${sp ? `${sp.name} (${sp.latin})` : 'especie sin definir'}; ${p.location || 'sin ubicación'}${p.place ? ` (${p.place}${isOutside(p) ? `, ${p.rain === 'no' ? 'bajo techo' : 'recibe lluvia'}` : ''})` : ''}; luz ${LIGHT_LEVELS[p.light] || '?'}; riego cada ${p.waterEvery} días, último ${p.lastWatered ? relDays(p.lastWatered) : 'sin registro'}${p.recovery && !p.recovery.done ? '; en plan de recuperación' : ''}${sc ? `; última revisión (${relDays(sc.date)}): ${sc.data?.status} – ${sc.data?.summary}` : ''}`);
  }
  const pr = await getProfile();
  const today = await agendaItems(0);
  const wx = wxCached();
  const head = [];
  if (pr.name) head.push(`La persona se llama ${pr.name}.`);
  if (hasPets(pr) || pr.kids) head.push(`En su casa hay ${petWho(pr)}.`);
  if (pr.exp) head.push(`Experiencia: ${pr.exp}. Tiempo para sus matas: ${pr.time || 'sin dato'}.`);
  if (wx) { const t = wx.days[wx.today] || {}; head.push(`Clima hoy en ${wx.city}: ${Math.round(wx.now.temp)} °C, nubes ${wx.now.cloud} %, lluvia ${t.rain ?? 0} mm.`); }
  head.push(today.length ? `Para hoy: ${today.map((t) => t.title).join('; ')}.` : 'Hoy no hay tareas pendientes.');
  return head.join(' ') + '\n' + lines.join('\n');
}

async function plantContext(p) {
  const sp = await speciesById(p.speciesId);
  const ev = await db.eventsFor(p.id);
  const L = [];
  L.push(`Nombre: ${p.name}. Especie: ${sp ? `${sp.name} (${sp.latin || 'sin nombre científico'})` : 'sin definir'}. Ubicación: ${p.location || 'sin dato'}. Luz: ${LIGHT_LEVELS[p.light] || 'sin dato'}.`);
  L.push(`En el jardín desde ${fmtDate(p.created, { day: 'numeric', month: 'long', year: 'numeric' })}. Riego cada ${p.waterEvery} días (último: ${p.lastWatered ? relDays(p.lastWatered) : 'sin registro'}). Abono ${p.feedEvery ? `cada ${p.feedEvery} días (último: ${p.lastFed ? relDays(p.lastFed) : 'sin registro'})` : 'sin aviso'}.`);
  if (sp) L.push(`Guía de la especie: luz ${sp.light || '?'}; riego ${sp.water || '?'}; humedad ${sp.humidity || '?'}; sustrato ${sp.soil || '?'}; ${sp.toxic ? 'tóxica para mascotas' : 'no tóxica'}.`);
  if (p.notes) L.push(`Notas de la persona: ${p.notes}`);
  const scans = ev.filter((e) => e.type === 'scan').slice(0, 6);
  if (scans.length) {
    L.push('Diagnósticos (del más reciente al más antiguo):');
    for (const e of scans) {
      const d = e.data || {};
      L.push(`- ${fmtDate(e.date, { day: 'numeric', month: 'short', year: 'numeric' })}: ${d.status || ''}. ${d.summary || ''}${d.findings?.length ? ' Hallazgos: ' + d.findings.map((f) => `${f.issue} (qué hacer: ${f.action || '—'})`).join('; ') + '.' : ''}${d.nextSteps?.length ? ' Pasos: ' + d.nextSteps.join('; ') + '.' : ''}`);
    }
  } else L.push('Aún no tiene diagnósticos con el escáner.');
  const other = ev.filter((e) => ['water', 'feed', 'turn', 'leaf', 'note', 'photo'].includes(e.type)).slice(0, 12);
  if (other.length) L.push('Historial reciente: ' + other.map((e) => `${(EVENT[e.type] || {}).label || e.type} ${relDays(e.date)}${e.note ? ` (“${e.note}”)` : ''}`).join('; ') + '.');
  return L.join('\n');
}

// Botones de acción debajo de cada respuesta: las matas que menciona y la agenda.
function actionChips(text, list, plant) {
  const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const tx = norm(text);
  const ps = plant ? [] : list.filter((p) => p.name.length > 2 && new RegExp(`\\b${norm(p.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(tx)).slice(0, 3);
  const chips = ps.map((p) => `<a href="#/mata/${p.id}">Revisar a ${esc(p.name)}</a>`);
  if (/\b(regar|riego|revis|hoy|agenda|abon)/.test(tx)) chips.push('<a href="#/agenda">Consultar mi agenda</a>');
  if (/\b(plaga|cochinilla|arana|trips|mosca|hongo|moho)/.test(tx)) chips.push('<a href="#/clinica">Ver la clínica de plagas</a>');
  if (plant && /\b(foto|escane)/.test(tx)) chips.push(`<a href="#/escanear?plant=${plant.id}">Escanear a ${esc(plant.name)}</a>`);
  return chips.length ? `<div class="act-chips">${chips.join('')}</div>` : '';
}

async function viewAssistant(q = {}) {
  const plant = q.plant ? await db.get('plants', q.plant) : null;
  const allPlants = await plants();
  // Cada mata tiene su propia conversación (guardada con la mata); el asistente general tiene otra.
  const loadChat = async () => plant ? ((await db.get('plants', plant.id))?.chat || []) : await db.setting('chat', []);
  const saveChat = async (h) => { if (plant) { const pl = await db.get('plants', plant.id); pl.chat = h.slice(-40); await db.put('plants', pl); } else await db.set('chat', h.slice(-40)); };
  const chat = await loadChat();
  const suggestions = plant
    ? [`¿Cómo está ${plant.name} según su historial?`, `¿Cuándo debería trasplantar a ${plant.name}?`, `¿Cómo hago esquejes de ${plant.name}?`]
    : ['¿Por qué se ponen amarillas las hojas?', '¿Cada cuánto riego en Bogotá?', '¿Cómo saco la cochinilla de forma casera?', '¿Qué abono casero sirve?'];

  const thumb = plant ? (plant.photoId ? `<img src="${await photoURL(plant.photoId)}" alt="">` : plantArt((await speciesById(plant.speciesId))?.style, hashCode(plant.id))) : '';
  render(`<div class="topbar"><a class="back" href="${plant ? `#/mata/${plant.id}` : '#/'}">${I.back} ${plant ? esc(plant.name) : 'Volver'}</a>${chat.length ? '<button class="btn btn-sm btn-ghost" data-clear>Borrar chat</button>' : ''}</div>
    ${plant ? `<div class="chat-head"><div class="ch-ph">${thumb}</div><div><h1 class="page-title" style="margin:0">Pregúntale a Brote</h1><p class="page-sub" style="margin:2px 0 0">Solo sobre <b>${esc(plant.name)}</b>. Recuerda sus diagnósticos e historial.</p></div></div>`
      : `<h1 class="page-title">Asistente de Brote</h1><p class="page-sub">Tu experto en matas. Conoce todo tu jardín. Para hablar de una sola mata, ábrelo desde su ficha.</p>`}
    <div class="chat" id="chat">
      ${chat.length ? '' : `<div class="msg bot">${plant ? `¡Hola! Hablemos de <b>${esc(plant.name)}</b>. Conozco su historial y sus diagnósticos. Pregúntame lo que quieras o mándame una foto. 🌿` : '¡Hola! Pregúntame lo que quieras sobre tus matas. También puedes mandarme una foto. 🌿'}</div>`}
      ${chat.map((m) => `<div class="msg ${m.role}">${m.role === 'bot' ? md(m.text) + actionChips(m.text, allPlants, plant) : esc(m.text)}</div>`).join('')}
    </div>
    ${chat.length ? '' : `<div class="chips">${suggestions.map((s) => `<button data-sug>${esc(s)}</button>`).join('')}</div>`}
    <div class="composer"><div class="attach-preview" id="ap" hidden></div><form id="cf">
      <button type="button" class="icon-btn" data-attach aria-label="Adjuntar foto">${I.camera}</button>
      <textarea id="ci" rows="1" placeholder="Escribe tu pregunta…"></textarea>
      <button class="icon-btn send" aria-label="Enviar">${I.send}</button></form></div>`);
  const chatEl = $view.querySelector('#chat');
  const input = $view.querySelector('#ci');
  const ap = $view.querySelector('#ap');
  window.scrollTo(0, document.body.scrollHeight);
  input.oninput = () => { input.style.height = 'auto'; input.style.height = Math.min(120, input.scrollHeight) + 'px'; };
  const clear = $view.querySelector('[data-clear]');
  if (clear) clear.onclick = async () => { await saveChat([]); viewAssistant(q); };
  $view.querySelectorAll('[data-sug]').forEach((b) => b.onclick = () => { input.value = b.textContent; send(); });
  $view.querySelector('[data-attach]').onclick = async () => {
    const file = await pickPhoto(); if (!file) return;
    const id = await savePhoto(file);
    state.chatImage = id;
    ap.hidden = false; ap.innerHTML = `<img src="${await photoURL(id)}" alt=""> Foto adjunta <button class="btn btn-sm btn-ghost" data-rm>Quitar</button>`;
    ap.querySelector('[data-rm]').onclick = () => { state.chatImage = null; ap.hidden = true; };
  };
  $view.querySelector('#cf').onsubmit = (e) => { e.preventDefault(); send(); };

  async function send() {
    const text = input.value.trim();
    if (!text && !state.chatImage) return;
    const img = state.chatImage; state.chatImage = null; ap.hidden = true;
    const qtext = text || '¿Cómo ves esta mata?';
    input.value = ''; input.style.height = 'auto';
    $view.querySelector('.chips')?.remove();
    chatEl.insertAdjacentHTML('beforeend', `<div class="msg me">${img ? `<img src="${await photoURL(img)}" alt="">` : ''}${esc(qtext)}</div><div class="msg bot typing" id="typing">Pensando…</div>`);
    window.scrollTo(0, document.body.scrollHeight);
    const history = await loadChat();
    try {
      const b64 = img ? await blobToBase64((await db.get('photos', img)).blob) : null;
      const cur = plant ? await db.get('plants', plant.id) : null;
      const answer = plant ? await askAssistant(history, qtext, b64, await plantContext(cur), cur.name) : await askAssistant(history, qtext, b64, await gardenContext());
      history.push({ role: 'me', text: qtext + (img ? ' [con foto]' : '') }, { role: 'bot', text: answer });
      await saveChat(history);
      document.getElementById('typing').outerHTML = `<div class="msg bot">${md(answer)}${actionChips(answer, allPlants, plant)}</div>`;
    } catch (err) {
      document.getElementById('typing').outerHTML = `<div class="msg bot">${esc(err.message)}</div>`;
    }
    if (img) await db.del('photos', img);
    window.scrollTo(0, document.body.scrollHeight);
  }
}

// ================= Perfil de hogar =================
const PROFILE_DEF = { name: '', dogs: false, cats: false, kids: false, time: '', exp: '' };
async function getProfile() { return { ...PROFILE_DEF, ...((await db.setting('profile', null)) || {}) }; }
const hasPets = (pr) => pr.dogs || pr.cats;
function petWho(pr) { return [pr.dogs && 'perros', pr.cats && 'gatos', pr.kids && 'niños pequeños'].filter(Boolean).join(' y '); }

function homeSheet(done) {
  getProfile().then((pr) => {
    const seg = (id, opts, val) => `<div class="seg" id="${id}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === val ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    sheet(`<h2>Cuéntale a Brote de tu hogar</h2><p class="lead">Así te recomienda matas seguras y te avisa si alguna es tóxica para tu familia.</p>
      <div class="field"><label for="p-name">¿Cómo te llamas?</label><input id="p-name" class="input" value="${esc(pr.name || '')}" placeholder="Tu nombre o apodo"></div>
      <div class="toggle"><span>🐶 Tengo perros</span><button class="switch ${pr.dogs ? 'on' : ''}" data-k="dogs" aria-label="Tengo perros"></button></div>
      <div class="toggle"><span>🐱 Tengo gatos</span><button class="switch ${pr.cats ? 'on' : ''}" data-k="cats" aria-label="Tengo gatos"></button></div>
      <div class="toggle"><span>🧒 Hay niños pequeños en casa</span><button class="switch ${pr.kids ? 'on' : ''}" data-k="kids" aria-label="Hay niños pequeños"></button></div>
      <div class="field" style="margin-top:12px"><span class="label">¿Cuánto tiempo les puedes dedicar?</span>${seg('p-time', [['poco', 'Poco'], ['medio', 'Algo'], ['mucho', 'Bastante']], pr.time)}</div>
      <div class="field"><span class="label">¿Qué experiencia tienes con matas?</span>${seg('p-exp', [['principiante', 'Estoy empezando'], ['algo', 'Algo'], ['experta', 'Mucha']], pr.exp)}</div>
      <button class="btn btn-dark btn-block" data-ok>Guardar</button>`, (el, close) => {
      el.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { pr[b.dataset.k] = b.classList.toggle('on'); });
      ['time', 'exp'].forEach((k) => el.querySelectorAll(`#p-${k} button`).forEach((b) => b.onclick = () => { pr[k] = b.dataset.v; el.querySelectorAll(`#p-${k} button`).forEach((x) => x.classList.toggle('on', x === b)); }));
      el.querySelector('[data-ok]').onclick = async () => { pr.name = el.querySelector('#p-name').value.trim(); await db.set('profile', pr); state.finderProfiled = false; close(); toast(`${pr.name ? `Gracias, ${pr.name}. ` : 'Gracias. '}Ahora te conozco un poco más 🏡`); done && done(); };
    });
  });
}

// Advertencia de toxicidad según el hogar.
async function toxicWarning(sp) {
  if (!sp || !sp.toxic) return '';
  const pr = await getProfile();
  const who = petWho({ ...pr, kids: pr.kids });
  if (!who) return '';
  return `<div class="banner danger-soft">⚠️ <span><b>Cuidado: tienes ${who}.</b> ${esc(sp.name)} es tóxica si la muerden o la comen. ${esc(sp.toxicNote || 'Ponla fuera de su alcance.')}</span></div>`;
}

// ================= Recordatorios =================
const REM_DEF = { open: true, water: true, feed: true, sos: true, weather: true, hour: '08:00' };
async function getRem() { return { ...REM_DEF, ...((await db.setting('reminders', null)) || {}) }; }

function icsDate(ts, hour) {
  const d = new Date(ts); const [h, m] = (hour || '08:00').split(':').map(Number); d.setHours(h, m, 0, 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
}
async function buildICS() {
  const rem = await getRem();
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Brote//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Brote'];
  const stamp = icsDate(Date.now(), '00:00');
  const ev = (uidv, start, title, desc, rrule) => {
    L.push('BEGIN:VEVENT', `UID:${uidv}@brote`, `DTSTAMP:${stamp}`, `DTSTART:${start}`, 'DURATION:PT15M', `SUMMARY:${title}`, `DESCRIPTION:${desc}`);
    if (rrule) L.push(`RRULE:${rrule}`);
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
  };
  let n = 0;
  for (const p of await plants()) {
    if (rem.water && p.waterEvery) { ev(`w-${p.id}`, icsDate(Math.max(nextDue(p, 'water'), startOfDay()), rem.hour), `💧 Regar ${p.name}`, `Revisa la tierra antes de regar. Marca el riego en Brote.`, `FREQ=DAILY;INTERVAL=${p.waterEvery};COUNT=40`); n++; }
    if (rem.feed && p.feedEvery) { ev(`f-${p.id}`, icsDate(Math.max(nextDue(p, 'feed'), startOfDay()), rem.hour), `🌱 Abonar ${p.name}`, 'Abono según su guía en Brote.', `FREQ=DAILY;INTERVAL=${p.feedEvery};COUNT=12`); n++; }
    if (rem.sos && p.recovery && !p.recovery.done) for (const st of p.recovery.steps.filter((x) => !x.done)) { ev(`s-${p.id}-${st.d}`, icsDate(startOfDay(p.recovery.start) + (st.d - 1) * DAY, rem.hour), `🩺 ${p.name}: ${st.t}`, 'Plan de recuperación en Brote.', null); n++; }
  }
  L.push('END:VCALENDAR');
  return { text: L.join('\r\n'), n };
}
// El calendario vive en un enlace fijo por celular; Brote lo actualiza solo cuando cambian tus matas.
let calTimer = null;
async function refreshCalFeed() {
  const { text, n } = await buildICS();
  const cur = await db.setting('calFeed', null);
  try {
    const r = await (await fetch('/api/calendario', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, id: cur?.id, key: cur?.key }) })).json();
    if (r.id) { await db.set('calFeed', { id: r.id, key: r.key, n, at: Date.now() }); return { id: r.id, n }; }
  } catch { /* sin conexión */ }
  return cur ? { id: cur.id, n } : null;
}
function scheduleCalFeed() { clearTimeout(calTimer); calTimer = setTimeout(async () => { if (await db.setting('calFeed', null)) refreshCalFeed(); }, 8000); }
const calUrl = (id, proto = 'https') => `${proto}://brote-jardin.pages.dev/api/calendario/${id}.ics`;

// ================= Plan de recuperación (SOS) =================
const SYMPTOMS = [['amarillas', 'Hojas amarillas'], ['manchas', 'Manchas oscuras'], ['caidas', 'Hojas caídas o blandas'], ['insectos', 'Insectos o telitas'], ['puntas', 'Puntas secas'], ['nocrece', 'No crece']];
const PLAN_STEPS = [[1, 'Revisión inicial'], [3, 'Comprobar su evolución'], [7, 'Tomar una nueva foto'], [14, 'Comparar resultados']];

async function sosTasks() {
  const out = [];
  for (const p of await plants()) {
    const r = p.recovery; if (!r || r.done) continue;
    for (const st of r.steps) {
      if (st.done) continue;
      const due = startOfDay(r.start) + (st.d - 1) * DAY;
      const days = daysFromToday(due);
      if (days <= 0) out.push({ plant: p, step: st, due, days });
      break; // solo el siguiente paso pendiente
    }
  }
  return out;
}
async function startRecovery(plantId, symptoms, scanEventId) {
  const p = await db.get('plants', plantId);
  p.recovery = { start: Date.now(), symptoms, scan: scanEventId || null, done: false, steps: PLAN_STEPS.map(([d, t]) => ({ d, t, done: d === 1 ? Date.now() : null })) };
  await db.put('plants', p);
  await db.put('events', { id: uid(), plantId, type: 'note', date: Date.now(), note: `Empezó plan de recuperación${symptoms.length ? ': ' + symptoms.map((k) => (SYMPTOMS.find((x) => x[0] === k) || [k, k])[1].toLowerCase()).join(', ') : ''}.` });
  return p;
}
async function doRecoveryStep(p, st) {
  if (st.d === 7) { state.sos = { plantId: p.id, symptoms: p.recovery.symptoms, step: 7 }; location.hash = `#/escanear?plant=${p.id}`; return; }
  if (st.d === 14) {
    const pl = await db.get('plants', p.id);
    pl.recovery.steps.find((x) => x.d === 14).done = Date.now(); pl.recovery.done = Date.now();
    await db.put('plants', pl);
    await db.put('events', { id: uid(), plantId: p.id, type: 'note', date: Date.now(), note: 'Completó su plan de recuperación. 💚' });
    confetti(); toast(`${p.name}: ¡gracias por no rendirte conmigo! 💚`);
    location.hash = (await photoList(pl, await db.eventsFor(p.id))).length >= 2 ? `#/comparar/${p.id}` : `#/mata/${p.id}`;
    return;
  }
  const pl = await db.get('plants', p.id);
  pl.recovery.steps.find((x) => x.d === st.d).done = Date.now();
  await db.put('plants', pl);
  cheer(`${p.name}: ¡gracias por revisarme! 🩺`);
}
function recoveryCard(p) {
  const r = p.recovery; if (!r) return '';
  const next = r.steps.find((x) => !x.done);
  const dueTxt = (st) => { const d = daysFromToday(startOfDay(r.start) + (st.d - 1) * DAY); return d < 0 ? `atrasado ${-d} d` : d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`; };
  return `<div class="section-title"><h2>${r.done ? 'Se recuperó 💚' : 'Plan de recuperación'}</h2></div>
    <div class="plan">${r.steps.map((st) => `<div class="pstep ${st.done ? 'done' : st === next ? 'next' : ''}"><b>Día ${st.d}</b><span>${st.t}</span><em>${st.done ? '✓' : dueTxt(st)}</em></div>`).join('')}
    ${next ? `<button class="btn btn-dark btn-sm btn-block" data-step="${next.d}" style="margin-top:10px">${next.d === 7 ? `${I.camera} Tomar la foto nueva` : next.d === 14 ? `${I.compare} Comparar y terminar` : `${I.check} Hecho: ${next.t.toLowerCase()}`}</button>` : ''}</div>`;
}

async function viewSOS(q = {}) {
  const list = await plants();
  if (!list.length) { render(`${backBar('#/')}<h1 class="page-title">SOS, mi mata</h1><div class="empty"><p>Primero agrega una mata.</p><a class="btn btn-dark" href="#/nueva">${I.plus} Añadir mata</a></div>`); return; }
  const sel = new Set();
  let pid = q.plant || (list.length === 1 ? list[0].id : '');
  const draw = async () => {
    render(`${backBar(pid && q.plant ? `#/mata/${pid}` : '#/')}
      <div class="sos-head">${mascot('worried', 'mascot')}<div><h1 class="page-title" style="margin:0">SOS, mi mata</h1><p class="page-sub" style="margin:4px 0 0">Cuéntame qué ves y te armo un plan para recuperarla.</p></div></div>
      <div class="field"><span class="label">¿Cuál mata?</span><div class="pick-plants">${(await Promise.all(list.map(async (p) => `<button data-p="${p.id}" class="${p.id === pid ? 'on' : ''}"><span class="pp-img">${await plantImg(p)}</span>${esc(p.name)}</button>`))).join('')}</div></div>
      <div class="field"><span class="label">¿Qué le notas? Puedes elegir varias</span><div class="tagchips sos-chips">${SYMPTOMS.map(([k, l]) => `<button type="button" data-s="${k}" class="${sel.has(k) ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <button class="btn btn-dark btn-block" data-go ${pid && sel.size ? '' : 'disabled'}>${I.scan} Tomar foto y analizar</button>
      <button class="btn btn-soft btn-block" data-nophoto ${pid && sel.size ? '' : 'disabled'} style="margin-top:8px">Empezar el plan sin foto</button>
      <p class="hint center" style="margin-top:8px">Después del análisis verás las posibles causas, qué tan seguro está Brote y un plan de 14 días.</p>`);
    $view.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { pid = b.dataset.p; draw(); });
    $view.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => { const k = b.dataset.s; sel.has(k) ? sel.delete(k) : sel.add(k); draw(); });
    $view.querySelector('[data-go]').onclick = () => { state.sos = { plantId: pid, symptoms: [...sel] }; location.hash = `#/escanear?plant=${pid}`; };
    $view.querySelector('[data-nophoto]').onclick = async () => { await startRecovery(pid, [...sel], null); confetti(); toast(`${(await db.get('plants', pid))?.name || 'Tu mata'}: gracias por cuidarme. Vamos paso a paso 🩺`); location.hash = `#/mata/${pid}`; };
  };
  draw();
}

// ================= Mascota: ánimo y frases =================
function cheer(text = '¡Bien hecho!') {
  const el = document.createElement('div'); el.className = 'cheer';
  el.innerHTML = `${mascot('happy', 'mascot')}<span>${esc(text)}</span>`;
  document.body.appendChild(el); setTimeout(() => el.remove(), 1900);
}
async function mascotState({ list, due, sickList, empty }) {
  const pr = await getProfile();
  const evs = await db.all('events');
  const prevOpen = state.prevOpen || Date.now();
  const away = Math.floor((Date.now() - prevOpen) / DAY);
  const todayMD = new Date().toISOString().slice(5, 10);
  const bday = list.find((p) => { const d = new Date(p.created); const yrs = new Date().getFullYear() - d.getFullYear(); return yrs >= 1 && `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === todayMD; });
  const leaf = evs.some((e) => e.type === 'leaf' && Date.now() - e.date < 2 * DAY);
  const sos = (await sosTasks()).length;
  if (empty) return { mood: 'happy', text: pr.exp === 'principiante' ? 'Vamos paso a paso. Yo te acompaño.' : '¡Hola! Soy Brote. Te ayudo a cuidar tus matas.' };
  if (bday) return { mood: 'party', text: '¡Hoy celebramos un año creciendo juntos!', link: `#/crecimiento/${bday.id}` };
  if (leaf) return { mood: 'party', text: '¡Tenemos una nueva integrante! 🌿' };
  if (away >= 3) return { mood: 'happy', text: 'Qué bueno verte. Mira cómo van tus matas.' };
  if (sickList.length) return { mood: 'worried', text: sickList.length === 1 ? 'Una mata necesita atención' : `${sickList.length} matas necesitan atención`, link: `#/mata/${sickList[0].p.id}` };
  if (sos) return { mood: 'worried', text: 'Hoy toca un paso de recuperación', link: '#/agenda' };
  if (due.length) return { mood: 'thirsty', text: 'Alguien quiere que le eches un vistazo 💧', link: '#/agenda' };
  if (pr.exp === 'principiante' && list.length < 4) return { mood: 'happy', text: 'Vamos paso a paso. Yo te acompaño.' };
  return { mood: 'happy', text: ['Tu jardín va tranquilo hoy.', 'Tus matas están bien cuidadas.', 'Hoy todo va bien por aquí.'][new Date().getDate() % 3] };
}

// ================= Logros =================
const ACH = [
  ['first', '🌱', 'Mi primer brote', 'Registrar tu primera mata.'],
  ['month', '🍃', 'Buena mano', 'Completar un mes de seguimiento con una mata.'],
  ['five', '🌿', 'La familia crece', 'Registrar cinco matas.'],
  ['flower', '🌸', 'Primera flor', 'Registrar una floración.'],
  ['second', '🪴', 'Segunda oportunidad', 'Completar un plan de recuperación.'],
  ['hunter', '📸', 'Cazadora de brotes', 'Registrar diez momentos de crecimiento.'],
  ['year', '🌳', 'Un año creciendo', 'Cumplir un año con una mata.'],
];
async function achievements() {
  const list = (await plants()).filter((p) => !p.demo);
  const ids = new Set(list.map((p) => p.id));
  const evs = (await db.all('events')).filter((e) => ids.has(e.plantId));
  const age = (p) => (Date.now() - p.created) / DAY;
  const got = {
    first: list.length >= 1, five: list.length >= 5,
    month: list.some((p) => age(p) >= 30 && evs.filter((e) => e.plantId === p.id && e.type !== 'created').length >= 3),
    flower: evs.some((e) => e.type === 'flower'),
    second: list.some((p) => p.recovery && p.recovery.done),
    hunter: evs.filter((e) => ['leaf', 'flower', 'height', 'photo'].includes(e.type)).length >= 10,
    year: list.some((p) => age(p) >= 365),
  };
  return ACH.map(([k, icon, title, how]) => ({ k, icon, title, how, got: !!got[k] }));
}
async function checkAchievements() {
  const seen = new Set((await db.setting('achSeen', [])) || []);
  const all = await achievements();
  const fresh = all.filter((a) => a.got && !seen.has(a.k));
  if (!fresh.length) return;
  await db.set('achSeen', all.filter((a) => a.got).map((a) => a.k));
  const a = fresh[fresh.length - 1];
  confetti();
  sheet(`<div class="center"><div class="ach-big">${a.icon}</div><h2>¡Logro desbloqueado!</h2><p class="lead"><b>${a.title}</b> · ${a.how}</p>
    <div class="stack"><a class="btn btn-dark btn-block" href="#/logros">Ver mis logros</a><button class="btn btn-soft btn-block" data-x>Seguir</button></div></div>`, (el, close) => {
    el.querySelector('[data-x]').onclick = close; el.querySelector('a').addEventListener('click', close);
  });
}
async function viewAchievements() {
  const all = await achievements();
  const n = all.filter((a) => a.got).length;
  render(`${backBar('#/')}<h1 class="page-title">Mis logros</h1><p class="page-sub">${n} de ${all.length}. Se ganan cuidando, no regando de más.</p>
    <div class="ach-grid">${all.map((a) => `<div class="ach ${a.got ? 'got' : ''}"><span>${a.icon}</span><b>${a.title}</b><small>${a.how}</small></div>`).join('')}</div>`);
}

// ================= Diario de crecimiento =================
async function growthData(p) {
  const ev = await db.eventsFor(p.id);
  const heights = ev.filter((e) => e.type === 'height' && e.value).sort((a, b) => a.date - b.date);
  const flowers = ev.filter((e) => e.type === 'flower').sort((a, b) => a.date - b.date);
  return {
    ev, heights, flowers,
    leaves: ev.filter((e) => e.type === 'leaf').length,
    days: Math.max(0, Math.floor((Date.now() - p.created) / DAY)),
    height: heights.length ? heights[heights.length - 1].value : null,
    firstHeight: heights.length ? heights[0].value : null,
    photos: await photoList(p, ev),
  };
}
function heightSheet(p, done) {
  sheet(`<h2>¿Cuánto mide ${esc(p.name)}?</h2><p class="lead">Mide desde la tierra hasta la hoja más alta.</p>
    <div class="stepper big-step"><button type="button" data-d="-1">−</button><input id="hv" inputmode="decimal" value=""><button type="button" data-d="1">+</button></div>
    <p class="hint center">centímetros</p><button class="btn btn-dark btn-block" data-ok>Guardar altura</button>`, async (el, close) => {
    const g = await growthData(p); const inp = el.querySelector('#hv'); inp.value = g.height || '';
    el.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => { inp.value = Math.max(0, (parseFloat(inp.value) || 0) + Number(b.dataset.d)); });
    el.querySelector('[data-ok]').onclick = async () => {
      const v = Math.round((parseFloat(String(inp.value).replace(',', '.')) || 0) * 10) / 10; if (!v) return;
      await db.put('events', { id: uid(), plantId: p.id, type: 'height', date: Date.now(), value: v, note: `Mide ${v} cm.` });
      close(); cheer(g.height && v > g.height ? `${p.name}: ¡crecí ${Math.round((v - g.height) * 10) / 10} cm! 📏` : `${p.name}: ¡gracias por medirme! 📏`); done && done();
    };
  });
}
async function viewGrowth(q, id) {
  const p = await db.get('plants', id); if (!p) { location.hash = '#/'; return; }
  const sp = await speciesById(p.speciesId);
  const g = await growthData(p);
  // Mes a mes: la última foto de cada mes.
  const months = new Map();
  for (const ph of g.photos) { const d = new Date(ph.date); const k = `${d.getFullYear()}-${d.getMonth()}`; if (!months.has(k) || months.get(k).date < ph.date) months.set(k, ph); }
  const monthList = [...months.values()].sort((a, b) => a.date - b.date);
  const maxH = Math.max(1, ...g.heights.map((h) => h.value));
  render(`${backBar(`#/mata/${id}`)}
    <h1 class="page-title">Así has crecido</h1><p class="page-sub">${esc(p.name)}${sp ? ` · ${esc(sp.name)}` : ''}</p>
    <div class="gstats">
      <div><b>${g.days}</b><span>${g.days === 1 ? 'día' : 'días'} juntas</span></div>
      <div><b>${g.leaves}</b><span>${g.leaves === 1 ? 'hoja nueva' : 'hojas nuevas'}</span></div>
      <div><b>${g.height ? g.height + ' cm' : '—'}</b><span>${g.height && g.firstHeight && g.height > g.firstHeight ? `+${Math.round((g.height - g.firstHeight) * 10) / 10} cm` : 'de altura'}</span></div>
      <div><b>${g.flowers.length ? '🌸' : '—'}</b><span>${g.flowers.length ? 'floreó el ' + fmtDate(g.flowers[0].date, { day: 'numeric', month: 'short' }) : 'aún sin flor'}</span></div>
    </div>
    <div class="gacts">
      <button data-g="photo">${I.camera}<span>Foto de hoy</span></button>
      <button data-g="height">📏<span>Altura</span></button>
      <button data-g="leaf">🌿<span>Hoja nueva</span></button>
      <button data-g="flower">🌸<span>${g.flowers.length ? 'Floreó' : 'Primera flor'}</span></button>
    </div>
    ${g.photos.length >= 2 ? `<div class="btn-row" style="margin-top:14px"><a class="btn btn-soft" href="#/comparar/${id}">${I.compare} Comparar</a><button class="btn btn-dark" data-video>▶ Ver su crecimiento</button></div>` : `<div class="card-note small" style="margin-top:14px">Toma una foto cada semana o cada mes. Con dos fotos ya puedes compararlas deslizando y ver el video de su crecimiento.</div>`}
    ${monthList.length ? `<div class="section-title"><h2>Mes a mes</h2></div><div class="months">${(await Promise.all(monthList.map(async (ph) => `<figure><img src="${await photoURL(ph.id)}" alt=""><figcaption>${cap(fmtDate(ph.date, { month: 'short', year: 'numeric' }))}</figcaption></figure>`))).join('')}</div>` : ''}
    ${g.heights.length ? `<div class="section-title"><h2>Altura</h2></div><div class="hbars">${g.heights.slice(-8).map((h) => `<div><span style="height:${Math.max(6, (h.value / maxH) * 100)}%"></span><b>${h.value}</b><small>${fmtDate(h.date, { day: 'numeric', month: 'short' })}</small></div>`).join('')}</div>` : ''}
    <div class="section-title"><h2>Compártelo</h2></div>
    <p class="small muted" style="margin:-4px 0 10px">Elige una historia para Instagram o WhatsApp:</p>
    <div class="tpls">${storyTemplates(p, g).map(([k, ic, l, ok]) => `<button data-tpl="${k}" ${ok ? '' : 'disabled'}><span>${ic}</span><b>${l}</b>${ok ? '' : '<small>Aún no</small>'}</button>`).join('')}</div>`);
  const again = () => viewGrowth(q, id);
  $view.querySelectorAll('[data-g]').forEach((b) => b.onclick = async () => {
    const k = b.dataset.g;
    if (k === 'height') return heightSheet(p, again);
    if (k === 'photo') { const file = await pickPhoto(); if (!file) return; const pid = await savePhoto(file); await db.put('events', { id: uid(), plantId: id, type: 'photo', date: Date.now(), photoId: pid }); cheer(`${p.name}: ¡gracias por la foto! 📸`); return again(); }
    if (k === 'leaf') { await db.put('events', { id: uid(), plantId: id, type: 'leaf', date: Date.now(), note: g.leaves ? `Ya van ${g.leaves + 1} hojas nuevas contigo.` : 'Su primera hoja nueva contigo.' }); await again(); return celebrate(p, g.leaves + 1); }
    if (k === 'flower') { await db.put('events', { id: uid(), plantId: id, type: 'flower', date: Date.now(), note: g.flowers.length ? 'Volvió a florecer.' : '¡Su primera flor contigo!' }); confetti(); cheer(g.flowers.length ? `${p.name}: ¡volví a florecer! 🌸` : `${p.name}: ¡mi primera flor contigo! 🌸`); await again(); checkAchievements(); }
  });
  const v = $view.querySelector('[data-video]'); if (v) v.onclick = () => growthVideo(p, g);
  $view.querySelectorAll('[data-tpl]').forEach((b) => b.onclick = () => storyCard(p, sp, g, b.dataset.tpl));
}

async function drawCover(ctx, img, x, y, w, h) {
  const sc = Math.max(w / img.width, h / img.height);
  ctx.drawImage(img, x + (w - img.width * sc) / 2, y + (h - img.height * sc) / 2, img.width * sc, img.height * sc);
}
async function growthVideo(p, g) {
  const imgs = [];
  for (const ph of g.photos) { try { imgs.push({ img: await loadImg(await photoURL(ph.id, true)), date: ph.date }); } catch { /* */ } }
  if (imgs.length < 2) return;
  const W = 720, H = 1280; const c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
  const frame = (i, alpha = 1) => {
    const a = imgs[i];
    ctx.fillStyle = '#E8F3EC'; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.beginPath(); ctx.roundRect(40, 120, W - 80, 960, 40); ctx.clip(); ctx.globalAlpha = alpha; drawCover(ctx, a.img, 40, 120, W - 80, 960); ctx.restore(); ctx.globalAlpha = 1;
    ctx.fillStyle = '#1A4D3B'; ctx.font = '800 54px Nunito, system-ui, sans-serif'; ctx.fillText(p.name.slice(0, 22), 50, 84);
    ctx.font = '700 40px Nunito, system-ui, sans-serif'; ctx.fillText(cap(fmtDate(a.date, { day: 'numeric', month: 'long', year: 'numeric' })), 50, 1150);
    const d = Math.max(0, Math.floor((a.date - p.created) / DAY));
    ctx.font = '600 32px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#3F6B5A'; ctx.fillText(`Día ${d} juntas · Cuidada con Brote 🌱`, 50, 1210);
  };
  sheet(`<h2>Así has crecido</h2><div class="vid-wrap"><canvas id="vc" width="${W}" height="${H}"></canvas></div><div style="height:12px"></div><button class="btn btn-dark btn-block" data-save hidden>${I.download} Guardar video</button><p class="hint center" id="vh">Reproduciendo…</p>`, (el) => {
    const vc = el.querySelector('#vc').getContext('2d');
    let i = 0, t0 = performance.now(), stop = false, rec = null, chunks = [];
    const per = 1300;
    const canRec = typeof MediaRecorder !== 'undefined' && c.captureStream;
    const mime = canRec ? ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) : null;
    if (mime) { try { rec = new MediaRecorder(c.captureStream(30), { mimeType: mime }); rec.ondataavailable = (e) => e.data.size && chunks.push(e.data); rec.start(); } catch { rec = null; } }
    const tick = (now) => {
      if (stop || !el.isConnected) { stop = true; try { rec && rec.state !== 'inactive' && rec.stop(); } catch { /* */ } return; }
      const k = (now - t0) / per; i = Math.floor(k);
      if (i >= imgs.length) {
        stop = true;
        if (rec) { rec.onstop = () => { const blob = new Blob(chunks, { type: mime }); const ext = mime.includes('mp4') ? 'mp4' : 'webm'; const file = new File([blob], `${p.name} crecimiento.${ext}`, { type: mime.split(';')[0] }); const sv = el.querySelector('[data-save]'); sv.hidden = false; el.querySelector('#vh').textContent = 'Listo. Puedes guardarlo o compartirlo.'; sv.onclick = async () => { if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } } const u = URL.createObjectURL(file); const a = document.createElement('a'); a.href = u; a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); }; }; rec.stop(); }
        else el.querySelector('#vh').textContent = 'Este celular no permite guardar el video, pero puedes crear la historia para Instagram.';
        return;
      }
      const f = k - i; frame(i, f < 0.25 ? f / 0.25 : 1);
      vc.drawImage(c, 0, 0);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
function storyTemplates(p, g) {
  return [
    ['hoy', '🌱', 'Días creciendo juntas', true],
    ['hoja', '🍃', 'Mi primera hoja nueva', g.leaves >= 1],
    ['flor', '🌸', 'Mi primera floración', g.flowers.length >= 1],
    ['ano', '🌳', 'Un año creciendo juntas', g.days >= 365],
    ['antes', '↔️', 'Así empezó vs. así va', g.photos.length >= 2],
    ['salve', '💚', 'La mata que logré salvar', !!(p.recovery && p.recovery.done)],
  ];
}
const STORY_TXT = {
  hoja: ['Mi primera hoja nueva', (p) => `${p.name} me regaló una hojita nueva. 🍃`],
  flor: ['¡Floreció!', (p, g) => `${p.name} floreció por primera vez el ${fmtDate(g.flowers[0].date, { day: 'numeric', month: 'long' })}. 🌸`],
  ano: ['Un año creciendo juntas', (p) => `365 días cuidando a ${p.name}. 🌳`],
  salve: ['La mata que logré salvar', (p) => `${p.name} estuvo mal, le hicimos un plan de 14 días y hoy está mejor. 💚`],
};
async function storyCard(p, sp, g, tpl = 'hoy') {
  toast('Preparando tu historia…');
  const W = 1080, H = 1920; const c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
  ctx.fillStyle = { flor: '#FBE3EA', salve: '#E3F1E6', ano: '#F3EEDC' }[tpl] || '#DDEDDC'; ctx.fillRect(0, 0, W, H);
  if (tpl === 'antes' && g.photos.length >= 2) {
    const a = g.photos[0], b = g.photos[g.photos.length - 1];
    for (const [ph, x, lbl] of [[a, 70, 'Así empezó'], [b, 555, 'Así va']]) {
      ctx.save(); ctx.beginPath(); ctx.roundRect(x, 160, 455, 900, 40); ctx.clip();
      try { drawCover(ctx, await loadImg(await photoURL(ph.id, true)), x, 160, 455, 900); } catch { /* */ }
      ctx.restore();
      ctx.fillStyle = '#1A4D3B'; ctx.font = '800 44px Nunito, system-ui, sans-serif'; ctx.fillText(lbl, x + 10, 1130);
      ctx.font = '600 32px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#3F6B5A'; ctx.fillText(cap(fmtDate(ph.date, { day: 'numeric', month: 'short', year: 'numeric' })), x + 10, 1180);
    }
    ctx.fillStyle = '#1A4D3B'; ctx.font = '800 80px Nunito, system-ui, sans-serif'; ctx.fillText(p.name.slice(0, 20), 90, 1360);
    const dd = Math.max(1, Math.floor((b.date - a.date) / DAY));
    ctx.font = '700 52px Nunito, system-ui, sans-serif'; ctx.fillText(`${dd} días de diferencia 🌱`, 90, 1450);
    if (g.height && g.firstHeight && g.height > g.firstHeight) { ctx.font = '600 44px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#2E5B49'; ctx.fillText(`De ${g.firstHeight} cm a ${g.height} cm.`, 90, 1530); }
    ctx.font = '700 40px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#1A4D3B'; ctx.fillText('Cuidada con Brote', 90, 1820);
    return finishStory(c, p);
  }
  if (STORY_TXT[tpl]) {
    ctx.save(); ctx.beginPath(); ctx.roundRect(80, 120, W - 160, 1150, 64); ctx.clip();
    try { const url = await photoURL((g.photos[g.photos.length - 1] || {}).id || p.photoId, true); if (!url) throw 0; drawCover(ctx, await loadImg(url), 80, 120, W - 160, 1150); } catch { ctx.fillStyle = '#CFE6D6'; ctx.fillRect(80, 120, W - 160, 1150); }
    ctx.restore();
    try { const im = await loadImg(URL.createObjectURL(new Blob([mascot('party').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="266"')], { type: 'image/svg+xml' }))); ctx.drawImage(im, W - 380, 1150, 300, 266); } catch { /* */ }
    const [title, line] = STORY_TXT[tpl];
    ctx.fillStyle = '#1A4D3B'; ctx.font = '800 76px Nunito, system-ui, sans-serif';
    wrapText(ctx, title, 90, 1400, W - 440, 84);
    ctx.font = '600 46px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#2E5B49'; wrapText(ctx, line(p, g), 90, 1600, W - 180, 62);
    ctx.font = '700 40px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#1A4D3B'; ctx.fillText('Cuidada con Brote', 90, 1820);
    return finishStory(c, p);
  }
  ctx.save(); ctx.beginPath(); ctx.roundRect(80, 120, W - 160, 1150, 64); ctx.clip();
  try { const url = await photoURL((g.photos[g.photos.length - 1] || {}).id || p.photoId, true); if (!url) throw 0; drawCover(ctx, await loadImg(url), 80, 120, W - 160, 1150); }
  catch { ctx.fillStyle = '#CFE6D6'; ctx.fillRect(80, 120, W - 160, 1150); try { const im = await loadImg(URL.createObjectURL(new Blob([plantArt(sp?.style, hashCode(p.id)).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="700"')], { type: 'image/svg+xml' }))); ctx.drawImage(im, 190, 340, 700, 700); } catch { /* */ } }
  ctx.restore();
  try { const im = await loadImg(URL.createObjectURL(new Blob([mascot('party').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="266"')], { type: 'image/svg+xml' }))); ctx.drawImage(im, W - 380, 1150, 300, 266); } catch { /* */ }
  ctx.fillStyle = '#1A4D3B';
  ctx.font = '800 92px Nunito, system-ui, sans-serif'; ctx.fillText(`${g.days} ${g.days === 1 ? 'día' : 'días'}`, 90, 1400);
  ctx.font = '700 62px Nunito, system-ui, sans-serif'; ctx.fillText('creciendo juntas. 🌱', 90, 1480);
  const bits = [g.leaves ? `${g.leaves} ${g.leaves === 1 ? 'hoja nueva' : 'hojas nuevas'}` : '', g.height ? `ya mide ${g.height} cm` : '', g.flowers.length ? 'ya floreó 🌸' : ''].filter(Boolean);
  ctx.font = '600 46px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#2E5B49';
  const line = bits.length ? `Mi ${(sp?.name || p.name).toLowerCase()} tiene ${bits.join(' y ')}.` : `Mi ${(sp?.name || p.name).toLowerCase()} y yo seguimos creciendo.`;
  const words = line.split(' '); let row = '', y = 1580;
  for (const w of words) { if (ctx.measureText(row + w).width > W - 180) { ctx.fillText(row, 90, y); row = ''; y += 62; } row += w + ' '; }
  ctx.fillText(row, 90, y);
  ctx.font = '700 40px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#1A4D3B'; ctx.fillText('Cuidada con Brote', 90, 1820);
  return finishStory(c, p);
}
function wrapText(ctx, text, x, y, maxW, lh) {
  let row = '';
  for (const w of String(text).split(' ')) { if (row && ctx.measureText(row + w).width > maxW) { ctx.fillText(row.trim(), x, y); row = ''; y += lh; } row += w + ' '; }
  ctx.fillText(row.trim(), x, y); return y;
}
async function finishStory(c, p, name) {
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  const file = new File([blob], `${(name || p?.name || 'brote').replace(/[^\p{L}\p{N} _-]/gu, '') || 'brote'} historia.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const url = URL.createObjectURL(blob);
  sheet(`<h2>Tu historia</h2><img src="${url}" alt=""><div style="height:12px"></div><a class="btn btn-dark btn-block" href="${url}" download="${esc(file.name)}">Descargar imagen</a>`);
}

// ================= Modo vacaciones =================
function waterDatesBetween(p, from, to) {
  if (!p.waterEvery) return [];
  let d = nextDue(p, 'water'); const out = [];
  if (d === null) return out;
  while (d < from) d += p.waterEvery * DAY;
  while (d <= to) { out.push(d); d += p.waterEvery * DAY; }
  return out;
}
async function viewVacation() {
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const parse = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const saved = (await db.setting('trip', null)) || null;
  let from = saved ? saved.from : startOfDay() + DAY, to = saved ? saved.to : startOfDay() + 7 * DAY;
  const build = async () => {
    const items = [];
    for (const p of (await plants()).filter((x) => !x.demo)) {
      const dates = waterDatesBetween(p, from, to);
      const sp = await speciesById(p.speciesId);
      items.push({ p, sp, dates });
    }
    return items;
  };
  const message = (items) => {
    const L = ['Gracias por cuidar mis matas mientras estoy de viaje. 💚', `Del ${fmtDate(from, { day: 'numeric', month: 'long' })} al ${fmtDate(to, { day: 'numeric', month: 'long' })}.`, ''];
    for (const { p, sp, dates } of items) {
      L.push(`🪴 ${p.name}${p.location ? ' — ' + p.location : ''}`);
      if (dates.length) L.push(...dates.map((d) => `💧 Revisar la tierra y regar si está seca: ${fmtDate(d, { weekday: 'long', day: 'numeric' })}`));
      else L.push('No tiene riegos programados durante estos días.');
      if (sp?.water) L.push(`   ${sp.water.split('.')[0]}.`);
      L.push('');
    }
    L.push('El abono puede esperar a que vuelva.');
    return L.join('\n');
  };
  const draw = async () => {
    const items = await build();
    const trip = (await db.setting('trip', null)) || null;
    let status = null;
    if (trip && trip.id) { try { status = await (await fetch(`/api/trip?id=${trip.id}`)).json(); } catch { status = null; } }
    render(`${backBar('#/ajustes')}
      <h1 class="page-title">Modo vacaciones</h1><p class="page-sub">Arma un plan para quien cuide tus matas mientras no estás.</p>
      <div class="two"><div class="field"><label for="vf">Me voy el</label><input type="date" id="vf" class="input" value="${iso(from)}"></div><div class="field"><label for="vt">Vuelvo el</label><input type="date" id="vt" class="input" value="${iso(to)}"></div></div>
      <div class="section-title"><h2>El plan</h2></div>
      <div class="list">${items.map(({ p, dates }) => `<div class="row"><div class="grow"><div class="title">${esc(p.name)}${p.location ? ` <span class="muted">· ${esc(p.location)}</span>` : ''}</div><div class="sub">${dates.length ? dates.map((d) => '💧 ' + cap(fmtDate(d, { weekday: 'short', day: 'numeric' }))).join(' · ') : 'Sin riegos en esos días'}</div></div></div>`).join('') || '<p class="muted">Aún no tienes matas.</p>'}</div>
      <div class="stack" style="margin-top:16px">
        <a class="btn btn-dark btn-block" id="wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(message(items))}">Enviar por WhatsApp</a>
        <button class="btn btn-soft btn-block" data-link>${I.link} ${trip && trip.id ? 'Crear un enlace nuevo para marcar tareas' : 'Crear enlace para que marque las tareas'}</button>
      </div>
      <p class="hint">Con el enlace, la otra persona marca lo que hizo sin instalar nada. Vence 3 días después de que vuelvas.</p>
      ${trip && trip.id && status && status.items ? `<div class="section-title"><h2>Lo que han marcado</h2></div><div class="list">${status.items.map((it) => { const d = status.done && status.done[it.key]; const t = d && typeof d === 'object' ? d.t : d; return `<div class="row"><span class="ico water">${d ? I.check : I.water}</span><div class="grow"><div class="title">${esc(it.plant)}</div><div class="sub">${cap(fmtDate(it.date, { weekday: 'short', day: 'numeric' }))} · ${d ? 'Revisada ' + relDays(t) : 'Pendiente'}${d && d.note ? ` · “${esc(d.note)}”` : ''}</div>${d && d.photo ? `<img class="trip-ph" src="data:image/jpeg;base64,${d.photo}" alt="Foto enviada">` : ''}</div></div>`; }).join('')}</div>
        <div class="card-note small">Enlace: <b>brote-jardin.pages.dev/cuidar.html#${esc(trip.id)}</b></div>
        <button class="btn btn-soft btn-block" data-apply style="margin-top:10px">${I.check} Pasar los riegos hechos a mi agenda</button>` : ''}`);
    $view.querySelector('#vf').onchange = (e) => { if (e.target.value) { from = parse(e.target.value); if (to < from) to = from; draw(); } };
    $view.querySelector('#vt').onchange = (e) => { if (e.target.value) { to = Math.max(from, parse(e.target.value)); draw(); } };
    $view.querySelector('[data-link]').onclick = async (ev) => {
      ev.currentTarget.setAttribute('disabled', '');
      const its = []; for (const { p, sp, dates } of items) for (const d of dates) its.push({ key: `${p.id}-${d}`, pid: p.id, plant: p.name, place: p.location || '', date: d, tip: (sp?.water || '').split('.')[0] });
      const pr = await getProfile();
      const cards = [];
      for (const { p, sp } of items) cards.push({ pid: p.id, name: p.name, place: p.location || '', tip: (sp?.water || 'Revisa la tierra antes de regar').split('.')[0], sun: (sp?.levels || []).includes(3) ? 'Me gusta el sol: déjame en mi lugar junto a la ventana.' : 'Déjame en mi lugar habitual, sin sol directo.', img: p.photoId ? await photoBase64(p.photoId, 280) : '' });
      try {
        const r = await (await fetch('/api/trip', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to, items: its, plants: cards, owner: pr.name || '', note: 'Gracias por cuidar mis matas 💚' }) })).json();
        if (!r.id) throw new Error(r.error || 'No se pudo crear');
        await db.set('trip', { id: r.id, from, to });
        const link = `https://brote-jardin.pages.dev/cuidar.html#${r.id}`;
        const text = `Gracias por cuidar mis matas 💚 Aquí está el plan y puedes marcar lo que hagas: ${link}`;
        if (navigator.share) { try { await navigator.share({ text }); } catch { /* */ } } else { try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { /* */ } }
        draw();
      } catch (e) { toast(e.message); ev.currentTarget?.removeAttribute('disabled'); }
    };
    const ap = $view.querySelector('[data-apply]');
    if (ap) ap.onclick = async () => {
      let n = 0;
      for (const it of status.items) { const dd = status.done && status.done[it.key]; const t = dd && typeof dd === 'object' ? dd.t : dd; if (!t) continue; const p = await db.get('plants', it.pid); if (!p) continue; const evs = await db.eventsFor(p.id); if (evs.some((e) => e.type === 'water' && Math.abs(e.date - t) < 3600e3)) continue; await logCare(p, 'water', t); n++; }
      toast(n ? `💧 ${plural(n, 'riego anotado', 'riegos anotados')}` : 'Ya estaban anotados');
    };
  };
  draw();
}

// ================= Medidor de luz =================
const DIST = [['pegada', 'Pegada a la ventana'], ['cerca', 'A 1–2 m'], ['lejos', 'A más de 2 m'], ['sin', 'Sin ventana']];
const SUN = [['0', 'Nada de sol directo'], ['poco', '1–2 horas'], ['mucho', '3 horas o más']];
function lightLevel(dist, sun, cam) {
  let l = { pegada: 2, cerca: 2, lejos: 1, sin: 0 }[dist] ?? 1;
  if (sun === 'mucho' && (dist === 'pegada' || dist === 'cerca')) l = 3;
  if (sun === 'poco' && dist === 'pegada') l = 3;
  if (cam !== null && cam !== undefined) { if (cam < 35 && l > 0) l -= 1; if (cam > 200 && l < 3 && dist !== 'sin') l += 1; }
  return Math.max(0, Math.min(3, l));
}
function placeAdvice(levels) {
  const lv = levels && levels.length ? levels : [2];
  const max = Math.max(...lv), min = Math.min(...lv);
  if (max === 3 && min >= 2) return 'Ponla pegada a una ventana donde le dé sol directo unas horas.';
  if (max === 3) return 'Va bien junto a una ventana luminosa; tolera algo de sol directo.';
  if (min === 0) return 'Aguanta rincones con poca luz, lejos de la ventana. Mejor si recibe algo de claridad.';
  if (max === 1) return 'Ponla a 2–3 m de una ventana, sin sol directo.';
  return 'Ponla a 1–2 m de una ventana luminosa, sin sol directo en las hojas.';
}
async function viewLight(q = {}) {
  const pr = await getProfile();
  let dist = '', sun = '', cam = null, stream = null;
  const draw = async () => {
    const lv = dist && sun ? lightLevel(dist, sun, cam) : null;
    let picks = [];
    if (lv !== null) {
      picks = (await allSpecies()).filter((s) => (s.levels || []).includes(lv) && !(hasPets(pr) && s.toxic)).sort((a, b) => (b.easy ? 1 : 0) - (a.easy ? 1 : 0)).slice(0, 6);
    }
    render(`${backBar('#/encuentra')}
      <h1 class="page-title">¿Qué mata va aquí?</h1><p class="page-sub">Responde dos preguntas sobre ese rincón. Si quieres, apunta la cámara para afinar la estimación.</p>
      <div class="field"><span class="label">¿Qué tan cerca está de una ventana?</span><div class="seg wrap">${DIST.map(([k, l]) => `<button type="button" data-d="${k}" class="${k === dist ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="field"><span class="label">¿Cuánto sol directo le llega?</span><div class="seg wrap">${SUN.map(([k, l]) => `<button type="button" data-s="${k}" class="${k === sun ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="cam-light"><video id="lv" playsinline muted ${stream ? '' : 'hidden'}></video>
        <button class="btn btn-soft btn-sm" data-cam>${I.camera} ${cam === null ? 'Medir con la cámara (aproximado)' : `Medido: ${cam < 35 ? 'oscuro' : cam < 90 ? 'tenue' : cam < 170 ? 'luminoso' : 'muy luminoso'} · medir otra vez`}</button></div>
      <p class="hint">La cámara ajusta la luz sola, así que la medición es orientativa. Las preguntas pesan más.</p>
      ${lv !== null ? `<div class="light-result lv${lv}"><b>${LIGHT_LEVELS[lv]}</b><span>${['Casi sin luz natural.', 'Luz suave, sin sol.', 'Luz indirecta brillante.', 'Sol directo varias horas.'][lv]}</span></div>
        ${lv === 0 ? `<div class="banner light-warn" style="margin-top:10px">${I.alert}<span>${DARK_MSG}<span class="bl-acts"><button class="link-btn" data-lighthelp>Opciones de iluminación</button></span></span></div>` : ''}
        <div class="card-note small" style="margin-top:10px"><b>Para aprovechar mejor este rincón:</b> ${['un bombillo LED blanco de 8 a 12 horas al día hace la diferencia; sin él, solo aguantan unas pocas.', 'acércalas lo más posible a la ventana y limpia sus hojas; una pared clara ayuda a reflejar luz.', 'cuida que el sol de la tarde no les dé directo a través del vidrio; una cortina delgada lo suaviza.', 'riega más seguido en días calurosos y evita mojar las hojas a pleno sol.'][lv]}</div>
        ${picks.length ? `<div class="section-title"><h2>${lv === 0 ? 'Las que mejor aguantan aquí (con algo de luz extra)' : 'Este rincón podría ser ideal para'}</h2></div><div class="list">${(await Promise.all(picks.map(async (s) => `<a class="row" href="#/guia/${s.id}" style="text-decoration:none;color:inherit"><div class="thumb">${await speciesImg(s)}</div><div class="grow"><div class="title">${esc(s.name)}</div><div class="sub">${s.easy ? 'Fácil · ' : ''}${s.toxic ? 'Tóxica para mascotas' : 'Segura para mascotas'}</div></div></a>`))).join('')}</div>` : ''}` : ''}`);
    hydrateWiki();
    $view.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => { dist = b.dataset.d; draw(); });
    $view.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => { sun = b.dataset.s; draw(); });
    $view.querySelector('[data-cam]').onclick = async () => {
      try {
        stream = stream || await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const v = $view.querySelector('#lv'); v.hidden = false; v.srcObject = stream; await v.play();
        await new Promise((r) => setTimeout(r, 1200));
        const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48; const x = cv.getContext('2d'); x.drawImage(v, 0, 0, 64, 48);
        const d = x.getImageData(0, 0, 64, 48).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        cam = Math.round(sum / (d.length / 4));
        stream.getTracks().forEach((t) => t.stop()); stream = null;
        draw();
      } catch { toast('No pude abrir la cámara. Con las preguntas basta 🙂'); }
    };
  };
  draw();
}

// ================= ¿Es para ti? (lista de deseos) =================
const CUTTINGS = /^(Epipremnum|Philodendron|Monstera|Tradescantia|Syngonium|Pilea|Peperomia|Crassula|Echeveria|Sedum|Kalanchoe|Hoya|Ceropegia|Chlorophytum|Plectranthus|Coleus|Begonia|Ficus|Dracaena|Rhaphidophora|Scindapsus|Senecio|Curio|Mentha|Ocimum|Salvia|Pelargonium|Hedera|Aloe|Zamioculcas|Sansevieria|Aglaonema|Graptopetalum|Haworthiopsis|Gasteria|Portulacaria|Schlumbergera|Epiphyllum|Rosa|Hydrangea|Fuchsia|Impatiens|Lavandula|Thymus|Callisia|Oxalis|Spathiphyllum|Calathea|Goeppertia|Maranta)/;
async function fitCard(sp) {
  const pr = await getProfile();
  const t = speciesTags(sp);
  const wd = sp.waterDays || 7;
  const rows = [];
  const ok = (good, text) => rows.push(`<li class="${good ? 'ok' : 'warn'}">${good ? '✓' : '!'}<span>${text}</span></li>`);
  ok(!sp.toxic, sp.toxic ? `Tóxica para mascotas${hasPets(pr) || pr.kids ? ` (tienes ${petWho(pr)})` : ''}` : 'Segura para mascotas');
  ok(!!sp.easy || pr.exp === 'experta', sp.easy ? 'Fácil de cuidar' : pr.exp === 'principiante' ? 'Pide algo de experiencia; quizá más adelante' : 'Dificultad media');
  ok(t.small || sp.style !== 'De piso', t.small ? 'Ocupa poco espacio al crecer' : sp.style === 'Colgante' ? 'Colgante: necesita repisa o gancho' : 'Crece grande: necesita espacio en el piso');
  const time = wd >= 10 ? 'Poco tiempo: riego cada 10 días o más' : wd >= 5 ? `Tiempo medio: riego cada ${wd} días` : `Más dedicación: riego cada ${wd} días`;
  ok(!(pr.time === 'poco' && wd < 5), time);
  ok(CUTTINGS.test(sp.latin || ''), CUTTINGS.test(sp.latin || '') ? 'Se reproduce fácil por esquejes o hijuelos' : 'No se reproduce fácil en casa');
  const fits = rows.filter((r) => r.includes('class="ok"')).length;
  return `<div class="fit"><div class="fit-head"><b>¿Es para ti?</b><span>${fits >= 4 ? 'Muy compatible con tu hogar' : fits >= 3 ? 'Compatible con algunos cuidados' : 'Piénsalo bien'}</span></div><ul>${rows.join('')}</ul>
    <p class="small" style="margin:8px 0 0"><b>Dónde ponerla:</b> ${placeAdvice(sp.levels)}</p>
    ${pr.time || pr.exp || hasPets(pr) ? '' : '<button class="link-btn" data-home>Cuéntale a Brote de tu hogar para afinar esto</button>'}</div>`;
}

// ================= Álbum de exploración =================
// Matas que encuentras en caminatas y viajes. No son de tu jardín: es tu colección de hallazgos.
async function wikiInfo(latin) {
  const key = 'wikiInfo:' + latin;
  try { const c = JSON.parse(localStorage.getItem(key) || 'null'); if (c) return c; } catch { /* */ }
  for (const lang of ['es', 'en']) {
    try {
      const r = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(latin.replace(/ /g, '_'))}`, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const d = await r.json();
      if (!d.extract || d.type === 'disambiguation') continue;
      const out = { extract: d.extract.split('. ').slice(0, 3).join('. ').replace(/\.?$/, '.'), url: d.content_urls?.mobile?.page || '', lang };
      try { localStorage.setItem(key, JSON.stringify(out)); } catch { /* */ }
      return out;
    } catch { /* */ }
  }
  return null;
}
async function sightings() { return (await db.all('sightings')).sort((a, b) => b.date - a.date); }

async function viewAlbum() {
  const list = await sightings();
  const species = new Map();
  for (const s of list) { const k = (s.latin || s.commonName || '?').toLowerCase(); species.set(k, (species.get(k) || 0) + 1); }
  const places = new Set(list.map((s) => (s.place || '').trim().toLowerCase()).filter(Boolean));
  const share = await db.setting('albumShare', null);
  const pass = await passportTabs(list);
  render(`${backBar('#/')}
    <div class="album-head"><div><h1 class="page-title" style="margin:0">Mi álbum de exploración</h1><p class="page-sub" style="margin:4px 0 0">Las matas que encuentras en caminatas y viajes. No son de tu jardín: son tus hallazgos.</p></div></div>
    <div class="gstats" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div><b>${species.size}</b><span>${species.size === 1 ? 'especie' : 'especies'}</span></div>
      <div><b>${list.length}</b><span>${list.length === 1 ? 'hallazgo' : 'hallazgos'}</span></div>
      <div><b>${places.size}</b><span>${places.size === 1 ? 'lugar' : 'lugares'}</span></div>
    </div>
    ${pass.stats.natives || pass.stats.families ? `<p class="small muted center" style="margin:8px 0 0">🇨🇴 ${plural(pass.stats.natives, 'nativa', 'nativas')} de Colombia · ${plural(pass.stats.families, 'familia botánica', 'familias botánicas')}</p>` : ''}
    <button class="btn btn-dark btn-block" data-new style="margin-top:14px">${I.camera} Nuevo hallazgo</button>
    ${list.length ? pass.html : ''}
    ${list.length && pass.tab !== 'fotos' ? '' : list.length ? `<div class="album-grid">${(await Promise.all(list.map(async (s) => `<a class="acard" href="#/hallazgo/${s.id}"><img src="${await photoURL(s.photoId)}" alt=""><div><b>${esc(s.commonName || s.latin || 'Sin identificar')}</b><small>${esc(s.place || '')}${s.place ? ' · ' : ''}${fmtDate(s.date, { day: 'numeric', month: 'short', year: 'numeric' })}</small></div></a>`))).join('')}</div>
      <div class="section-title"><h2 style="font-size:22px">Compártelo</h2></div>
      <div class="card-note small album-share"><p style="margin:0 0 14px">Crea un enlace de tu álbum para mostrárselo a tus amigos o a tu grupo de caminatas. Solo lo ve quien tenga el enlace.</p>
        <button class="btn btn-soft btn-block" data-pub>${I.link} ${share ? 'Actualizar y compartir mi álbum' : 'Crear enlace de mi álbum'}</button>
        <button class="btn btn-ghost btn-block" data-poster style="margin-top:6px">${I.download} Descargar mi pasaporte botánico</button>
        ${share ? `<p class="hint" style="margin:8px 0 0">Tu álbum: <b>brote-jardin.pages.dev/album.html#${esc(share.id)}</b> · <button class="link-btn" data-unpub>Dejar de compartir</button></p>` : ''}</div>`
      : `<div class="empty album-empty">${mascot('happy', 'mascot big')}<p><b>Tu primer hallazgo te espera.</b><br>La próxima vez que salgas a caminar y veas una mata curiosa, tómale una foto. Brote la identifica y la guarda aquí con el lugar y la fecha.</p></div>`}`);
  $view.querySelector('[data-new]').onclick = newSighting;
  $view.querySelectorAll('[data-at]').forEach((b) => b.onclick = () => { state.albumTab = b.dataset.at; viewAlbum(); });
  if (pass.tab === 'mapa') drawAlbumMap(list);
  $view.querySelectorAll('.coll-row [data-ph]').forEach(async (a) => { const u = await photoURL(a.dataset.ph); if (u) a.style.backgroundImage = `url("${u}")`; });
  const dl = $view.querySelector('[data-poster]'); if (dl) dl.onclick = () => albumPoster(list);
  const pub = $view.querySelector('[data-pub]');
  if (pub) pub.onclick = () => publishAlbum(pub);
  const un = $view.querySelector('[data-unpub]');
  if (un) un.onclick = async () => { const sh = await db.setting('albumShare', null); try { await fetch('/api/album', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'delete', id: sh.id, key: sh.key }) }); } catch { /* */ } await db.set('albumShare', null); toast('Tu álbum vuelve a ser solo tuyo'); viewAlbum(); };
}

async function newSighting() {
  const file = await pickPhoto(); if (!file) return;
  const photoId = await savePhoto(file);
  const url = await photoURL(photoId, true);
  let opts = null, chosen = 0;
  const draw = (el) => {
    el.querySelector('#sres').innerHTML = opts === null ? `<div class="center" style="padding:14px"><div class="spinner"></div><p class="small muted">Identificando…</p></div>`
      : opts.length ? `<p class="label" style="margin:4px 0 10px">¿Cuál es?</p>${opts.map((o, i) => `<button class="opt ${i === chosen ? 'on' : ''}" data-o="${i}"><b>${esc(o.commonName)}</b><i>${esc(o.latin)}</i><em>${o.score}%</em></button>`).join('')}<button class="opt ${chosen === -1 ? 'on' : ''}" data-o="-1"><b>No sé cuál es</b><i>Guárdala sin nombre y escríbelo después</i></button>`
      : '<p class="small muted">No pude reconocerla. Puedes escribir su nombre abajo.</p>';
    el.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => { chosen = Number(b.dataset.o); draw(el); });
  };
  sheet(`<h2>Nuevo hallazgo</h2><img src="${url}" alt="" class="sight-prev">
    <div id="sres"></div>
    <div class="field" style="margin-top:10px"><label for="sn">Nombre (si lo sabes o quieres cambiarlo)</label><input id="sn" class="input" placeholder="Ej: Frailejón"></div>
    <div class="field"><label for="sp">¿Dónde la encontraste?</label><input id="sp" class="input" placeholder="Ej: Páramo de Sumapaz, Quebrada La Vieja…"></div>
    <div class="field"><label for="sx">Nota</label><input id="sx" class="input" placeholder="Ej: Junto al sendero, tenía flores moradas"></div>
    <button class="btn btn-dark btn-block" data-save>Guardar en mi álbum</button>`, async (el, close) => {
    draw(el);
    el.querySelector('[data-save]').onclick = async () => {
      const o = opts && chosen >= 0 ? opts[chosen] : null;
      const typed = el.querySelector('#sn').value.trim();
      const s = { id: uid(), photoId, date: Date.now(), place: el.querySelector('#sp').value.trim(), note: el.querySelector('#sx').value.trim(), commonName: typed || o?.commonName || '', latin: o?.latin || '', family: o?.family || '', score: o?.score || null };
      if (s.place) geocodePlace(s.place).then(async (g) => { if (g) { s.geo = g; s.geoTried = true; await db.put('sightings', s); } });
      const before = (await sightings()).some((x) => x.latin && x.latin === s.latin);
      await db.put('sightings', s);
      close();
      if (s.latin && !before) { confetti(); cheer('¡Especie nueva en tu álbum! 🔎'); } else cheer('¡Qué buen hallazgo! 🔎');
      location.hash = `#/hallazgo/${s.id}`;
    };
    try {
      const b64 = await photoBase64(photoId, 1024);
      const res = await identifyPhoto([b64]);
      opts = (res || []).filter((x) => x.latin).slice(0, 3).map((x) => ({ commonName: x.commonNames?.[0] || x.latin, latin: x.latin, family: x.family || '', score: Math.round(x.score * 100) }));
      if (!opts.length || opts[0].score < 10) chosen = opts.length ? 0 : -1;
    } catch { opts = []; chosen = -1; }
    if (el.isConnected) draw(el);
  });
}

async function viewSighting(q, id) {
  const s = await db.get('sightings', id); if (!s) { location.hash = '#/album'; return; }
  const same = (await sightings()).filter((x) => x.latin && x.latin === s.latin);
  const inCatalog = s.latin ? (await allSpecies()).find((x) => (x.latin || '').toLowerCase() === s.latin.toLowerCase()) : null;
  render(`${backBar('#/album')}
    <div class="sight-photo"><img src="${await photoURL(s.photoId, true)}" alt=""></div>
    <div class="sight-info">
    <h1 class="page-title">${esc(s.commonName || s.latin || 'Sin identificar')}</h1>
    ${s.latin ? `<p class="meta"><i>${esc(s.latin)}</i>${s.score ? ` · ${s.score}% de coincidencia` : ''}</p>` : ''}
    <p class="page-sub meta">📍 ${esc(s.place || 'Lugar sin anotar')}<br>${cap(fmtDate(s.date, { day: 'numeric', month: 'long', year: 'numeric' }))}${same.length > 1 ? ` · la has encontrado ${same.length} veces` : ''}</p>
    ${s.note ? `<p class="sight-note">“${esc(s.note)}”</p>` : ''}
    <div id="wiki"></div>
    </div>
    <div class="stack sight-actions">
      <button class="btn btn-dark btn-block" data-share>${I.share} Compartir este hallazgo</button>
      ${inCatalog ? `<a class="btn btn-soft btn-block" href="#/guia/${inCatalog.id}">¿La puedo tener en casa? Ver su guía</a>` : ''}
      <button class="btn btn-soft btn-block" data-edit>Editar nombre, lugar o nota</button>
      <button class="btn btn-ghost btn-block" data-del style="color:var(--danger,#B3261E)">Borrar del álbum</button>
    </div>`);
  if (s.latin) wikiInfo(s.latin).then((w) => { const box = $view.querySelector('#wiki'); if (w && box) box.innerHTML = `<div class="card-note small sight-fact"><b>🌿 Dato curioso</b><p style="margin:0">${esc(w.extract)}</p>${w.url ? `<a class="link-btn" href="${esc(w.url)}" target="_blank" rel="noopener">Leer más en Wikipedia</a>` : ''}</div>`; });
  $view.querySelector('[data-share]').onclick = () => sightingCard(s);
  $view.querySelector('[data-del]').onclick = async () => { if (!(await confirmSheet('¿Borrar este hallazgo?', 'Se quita de tu álbum. No se puede deshacer.', 'Borrar', true))) return; await db.del('sightings', id); location.hash = '#/album'; };
  $view.querySelector('[data-edit]').onclick = () => sheet(`<h2>Editar hallazgo</h2>
    <div class="field"><label for="en">Nombre</label><input id="en" class="input" value="${esc(s.commonName || '')}"></div>
    <div class="field"><label for="ep">Lugar</label><input id="ep" class="input" value="${esc(s.place || '')}"></div>
    <div class="field"><label for="ex">Nota</label><input id="ex" class="input" value="${esc(s.note || '')}"></div>
    <button class="btn btn-dark btn-block" data-ok>Guardar</button>`, (el, close) => {
    el.querySelector('[data-ok]').onclick = async () => { s.commonName = el.querySelector('#en').value.trim(); s.place = el.querySelector('#ep').value.trim(); s.note = el.querySelector('#ex').value.trim(); await db.put('sightings', s); close(); viewSighting(q, id); };
  });
}

async function sightingCard(s) {
  toast('Preparando tu tarjeta…');
  const W = 1080, H = 1350; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.fillStyle = '#F3EEDC'; g.fillRect(0, 0, W, H);
  g.save(); g.beginPath(); g.roundRect(70, 70, W - 140, 900, 48); g.clip();
  try { drawCover(g, await loadImg(await photoURL(s.photoId, true)), 70, 70, W - 140, 900); } catch { g.fillStyle = '#DDEDDC'; g.fillRect(70, 70, W - 140, 900); }
  g.restore();
  g.strokeStyle = '#1A4D3B'; g.lineWidth = 4; g.setLineDash([14, 10]); g.strokeRect(50, 50, W - 100, H - 100); g.setLineDash([]);
  g.fillStyle = '#1A4D3B'; g.font = '700 38px Nunito, system-ui, sans-serif'; g.fillText('Encontré esta mata 🔎', 90, 1040);
  let fs = 80; g.font = `800 ${fs}px Nunito, system-ui, sans-serif`; const nm = s.commonName || s.latin || 'Una mata curiosa';
  while (g.measureText(nm).width > W - 180 && fs > 50) { fs -= 4; g.font = `800 ${fs}px Nunito, system-ui, sans-serif`; }
  g.fillText(nm, 90, 1125);
  g.font = 'italic 500 38px Nunito, system-ui, sans-serif'; g.fillStyle = '#3F6B5A'; if (s.latin) g.fillText(s.latin, 90, 1180);
  g.font = '700 36px Nunito, system-ui, sans-serif'; g.fillStyle = '#1A4D3B';
  g.fillText(`📍 ${(s.place || 'De excursión').slice(0, 38)} · ${fmtDate(s.date, { day: 'numeric', month: 'short', year: 'numeric' })}`, 90, 1240);
  g.font = '600 28px Nunito, system-ui, sans-serif'; g.fillStyle = '#5E8574'; g.fillText('Mi álbum de exploración · Brote 🌱', 90, 1290);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  const file = new File([blob], `${(s.commonName || 'hallazgo').replace(/[^\p{L}\p{N} _-]/gu, '')} - Brote.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: `Encontré ${s.commonName || 'esta mata'}${s.place ? ' en ' + s.place : ''} 🌱` }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const u = URL.createObjectURL(blob);
  sheet(`<h2>Tu tarjeta</h2><img src="${u}" alt="" style="width:100%;border-radius:18px"><div style="height:12px"></div><a class="btn btn-dark btn-block" href="${u}" download="${esc(file.name)}">Descargar imagen</a>`);
}

async function publishAlbum(btn) {
  btn.setAttribute('disabled', ''); toast('Preparando tu álbum…');
  try {
    const items = [];
    for (const s of (await sightings()).slice(0, 60)) items.push({ name: s.commonName || s.latin || 'Sin identificar', latin: s.latin || '', place: s.place || '', note: s.note || '', date: s.date, img: await photoBase64(s.photoId, 420) });
    const sh = await db.setting('albumShare', null);
    const r = await (await fetch('/api/album', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: sh?.id, key: sh?.key, items }) })).json();
    if (!r.id) throw new Error(r.error || 'No se pudo crear el enlace');
    await db.set('albumShare', { id: r.id, key: r.key || sh?.key });
    const link = `https://brote-jardin.pages.dev/album.html#${r.id}`;
    if (navigator.share) { try { await navigator.share({ text: `Mira mi álbum de exploración en Brote 🌱 ${link}` }); } catch { /* */ } }
    else { try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { /* */ } }
    viewAlbum();
  } catch (e) { toast(e.message); btn.removeAttribute('disabled'); }
}

// ================= Mi vivero: hijitos, esquejes y su árbol familiar =================
const CUT_METHODS = [['agua', 'Esqueje en agua'], ['tierra', 'Esqueje en tierra'], ['hijuelo', 'Hijuelo'], ['division', 'División'], ['hoja', 'Hoja'], ['semilla', 'Semilla']];
const CUT_STATUS = [['recien', 'Recién cortado', '✂️'], ['raices', 'Primeras raíces', '🌱'], ['listo', 'Raíces listas', '🌿'], ['plantado', 'Ya en tierra', '🪴'], ['mata', 'Ya es una mata', '🌳'], ['regalado', 'En otro hogar', '🎁']];
const cutStatus = (k) => CUT_STATUS.find((x) => x[0] === k) || CUT_STATUS[0];
const CUT_TIPS = {
  agua: 'Cambia el agua cada semana y deja el nudo sumergido. Cuando las raíces midan 3–5 cm, pásalo a tierra.',
  tierra: 'Mantén la tierra apenas húmeda, nunca encharcada, y en luz indirecta. Si al jalarlo suave hay resistencia, ya echó raíces.',
  hijuelo: 'Sepáralo cuando tenga raíces propias y déjalo secar un día antes de sembrarlo si es suculenta.',
  division: 'Riega poco la primera semana y no la pongas al sol directo mientras se recupera.',
  hoja: 'Paciencia: las hojas tardan semanas en echar raíces y una plantita nueva. Tierra apenas húmeda.',
  semilla: 'Mantén el semillero húmedo y tapado con plástico hasta que germinen; luego dale luz.',
};
async function cuttingsList() { try { return (await db.all('cuttings')).sort((a, b) => b.start - a.start); } catch { return []; } }
async function cuttingImg(c) {
  const url = c.photoId ? await photoURL(c.photoId) : null;
  if (url) return `<img src="${url}" alt="" loading="lazy">`;
  const mom = c.parentId ? await db.get('plants', c.parentId) : null;
  const sp = await speciesById(c.speciesId || mom?.speciesId);
  return plantArt(sp?.style || 'Vertical', hashCode(c.id));
}
function cuttingSheet(parent, existing, done) {
  const c = existing ? { ...existing } : { id: uid(), parentId: parent?.id || null, speciesId: parent?.speciesId || null, name: parent ? `${parent.name.replace(/a$/, '')}ita` : '', method: 'agua', start: Date.now(), status: 'recien', destiny: '', notes: '' };
  const pad = (n) => String(n).padStart(2, '0'); const d0 = new Date(c.start);
  sheet(`<h2>${existing ? 'Editar hijito' : `Le saqué un hijito${parent ? ' a ' + esc(parent.name) : ''}`}</h2>
    <div class="field"><label for="cn">Nombre del hijito</label><input id="cn" class="input" value="${esc(c.name)}" placeholder="Ej: Monita"></div>
    <div class="field"><span class="label">Método</span><div class="seg wrap" id="cm">${CUT_METHODS.map(([k, l]) => `<button type="button" data-v="${k}" class="${k === c.method ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="field"><label for="cd">Fecha de inicio</label><input type="date" id="cd" class="input" value="${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}"></div>
    <div class="field"><span class="label">Estado</span><div class="seg wrap" id="cs">${CUT_STATUS.map(([k, l, ic]) => `<button type="button" data-v="${k}" class="${k === c.status ? 'on' : ''}">${ic} ${l}</button>`).join('')}</div></div>
    <div class="field"><label for="cx">Destino</label><input id="cx" class="input" value="${esc(c.destiny || '')}" placeholder="Ej: Regalo para mi mamá"></div>
    <button class="btn btn-soft btn-block" data-ph>${I.camera} ${c.photoId ? 'Cambiar foto' : 'Agregar foto'}</button>
    <div style="height:10px"></div><button class="btn btn-dark btn-block" data-ok>Guardar</button>`, (el, close) => {
    ['cm', 'cs'].forEach((id) => el.querySelectorAll(`#${id} button`).forEach((b) => b.onclick = () => { if (id === 'cm') c.method = b.dataset.v; else c.status = b.dataset.v; el.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle('on', x === b)); }));
    el.querySelector('[data-ph]').onclick = async () => { const f = await pickPhoto(); if (f) { c.photoId = await savePhoto(f); toast('Foto lista'); } };
    el.querySelector('[data-ok]').onclick = async () => {
      c.name = el.querySelector('#cn').value.trim() || 'Hijito'; c.destiny = el.querySelector('#cx').value.trim();
      const v = el.querySelector('#cd').value; if (v) { const [y, m, d] = v.split('-').map(Number); c.start = new Date(y, m - 1, d, 9).getTime(); }
      const prev = existing?.status;
      c.history = [...(c.history || []), ...(prev !== c.status ? [{ status: c.status, date: Date.now() }] : [])];
      await db.put('cuttings', c);
      if (!existing && parent) await db.put('events', { id: uid(), plantId: parent.id, type: 'note', date: Date.now(), note: `Le saqué un hijito: ${c.name}.` });
      close();
      if (c.status === 'regalado' && prev !== 'regalado') { confetti(); cheer('¡Qué bonito regalo! 🎁'); } else if (c.status === 'raices' && prev !== 'raices') cheer(`${c.name}: ¡me salieron raíces! 🌱`); else cheer(existing ? `${c.name}: ¡gracias por cuidarme! 🌱` : `${c.name}: ¡hola, vivero! 🌱`);
      done && done(c);
    };
  });
}
async function viewNursery() {
  const list = await cuttingsList();
  const moms = await plants();
  const active = list.filter((c) => !['regalado', 'mata'].includes(c.status));
  const gifted = list.filter((c) => c.status === 'regalado');
  const grown = list.filter((c) => c.status === 'mata');
  const byMom = {};
  for (const c of list) (byMom[c.parentId || '_'] ||= []).push(c);
  const card = async (c) => { const [, l, ic] = cutStatus(c.status); const mom = moms.find((m) => m.id === c.parentId); return `<a class="cut" href="#/vivero/${c.id}"><div class="thumb">${await cuttingImg(c)}</div><div class="grow"><b>${esc(c.name)}</b><small>${ic} ${l}${mom ? ` · hijito de ${esc(mom.name)}` : ''}</small><small>${(CUT_METHODS.find((m) => m[0] === c.method) || ['', ''])[1]} · ${plural(Math.max(0, Math.floor((Date.now() - c.start) / DAY)), 'día', 'días')}${c.destiny ? ' · ' + esc(c.destiny) : ''}</small></div></a>`; };
  render(`${backBar('#/')}
    <h1 class="page-title">Mi vivero</h1><p class="page-sub">Tus esquejes e hijitos: desde que los cortas hasta que crecen en tu casa o en otros hogares.</p>
    <div class="gstats" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div><b>${active.length}</b><span>creciendo</span></div><div><b>${grown.length}</b><span>ya son matas</span></div><div><b>${gifted.length}</b><span>en otros hogares</span></div></div>
    <div class="section-title"><h2 style="font-size:20px">Sacar un hijito de…</h2></div>
    <div class="pick-plants">${(await Promise.all(moms.map(async (p) => `<button data-mom="${p.id}"><span class="pp-img">${await plantImg(p)}</span>${esc(p.name)}</button>`))).join('')}</div>
    ${active.length ? `<div class="section-title"><h2 style="font-size:20px">Creciendo</h2></div><div class="cuts">${(await Promise.all(active.map(card))).join('')}</div>` : `<div class="card-note small" style="margin-top:14px">Cuando le saques un esqueje o un hijito a una mata, regístralo aquí. Brote te recuerda revisarlo cada semana y te dice qué hacer según el método.</div>`}
    ${grown.length + gifted.length ? `<div class="section-title"><h2 style="font-size:20px">Ya crecieron</h2></div><div class="cuts">${(await Promise.all([...grown, ...gifted].map(card))).join('')}</div>` : ''}
    ${Object.keys(byMom).filter((k) => k !== '_').length ? `<div class="section-title"><h2 style="font-size:20px">Árbol familiar</h2></div><div class="tree">${(await Promise.all(Object.entries(byMom).filter(([k]) => k !== '_').map(async ([mid, kids]) => { const m = moms.find((x) => x.id === mid); if (!m) return ''; return `<div class="tnode"><div class="tmom"><span class="tav">${await plantImg(m)}</span><b>${esc(m.name)}</b><small>${plural(kids.length, 'hijito', 'hijitos')}${kids.filter((k) => k.status === 'regalado').length ? ` · ${kids.filter((k) => k.status === 'regalado').length} en otros hogares` : ''}</small></div><div class="tkids">${(await Promise.all(kids.map(async (k) => `<a href="#/vivero/${k.id}" class="tkid"><span class="tav">${await cuttingImg(k)}</span><span>${esc(k.name)}</span><em>${cutStatus(k.status)[2]}</em></a>`))).join('')}</div></div>`; }))).join('')}</div>` : ''}`);
  $view.querySelectorAll('[data-mom]').forEach((b) => b.onclick = async () => cuttingSheet(await db.get('plants', b.dataset.mom), null, () => viewNursery()));
}
async function viewCutting(q, id) {
  const c = await db.get('cuttings', id); if (!c) { location.hash = '#/vivero'; return; }
  const mom = c.parentId ? await db.get('plants', c.parentId) : null;
  const [, sl, si] = cutStatus(c.status);
  const days = Math.max(0, Math.floor((Date.now() - c.start) / DAY));
  render(`${backBar('#/vivero')}
    <div class="cut-hero"><div class="thumb big">${await cuttingImg(c)}</div><div><h1 class="page-title" style="margin:0">${esc(c.name)}</h1><p class="page-sub" style="margin:4px 0 0">${si} ${sl} · ${plural(days, 'día', 'días')}${mom ? `<br>Hijito de <a href="#/mata/${mom.id}">${esc(mom.name)}</a>` : ''}</p></div></div>
    <div class="steps-line">${CUT_STATUS.filter((x) => x[0] !== 'regalado').map(([k, l, ic], i, arr) => `<div class="${CUT_STATUS.findIndex((y) => y[0] === c.status) >= i ? 'on' : ''}"><span>${ic}</span><small>${l}</small></div>`).join('')}</div>
    <div class="card-note small" style="margin-top:14px"><b>${(CUT_METHODS.find((m) => m[0] === c.method) || ['', 'Esqueje'])[1]}:</b> ${CUT_TIPS[c.method] || ''}</div>
    ${c.destiny ? `<p style="margin:14px 0 0">🎁 <b>Destino:</b> ${esc(c.destiny)}</p>` : ''}
    <div class="stack" style="margin-top:16px">
      <button class="btn btn-dark btn-block" data-check>${I.check} Ya lo revisé esta semana</button>
      <button class="btn btn-soft btn-block" data-edit>Cambiar estado, foto o destino</button>
      ${c.status === 'listo' || c.status === 'plantado' ? '<button class="btn btn-soft btn-block" data-grow>🌳 Ya es una mata: pasarla a mi jardín</button>' : ''}
      <button class="btn btn-ghost btn-block" data-del style="color:#B3261E">Borrar</button>
    </div>`);
  $view.querySelector('[data-check]').onclick = async () => { c.lastCheck = Date.now(); await db.put('cuttings', c); cheer(`${c.name}: ¡gracias por revisarme! 🌱`); updateBadge(); };
  $view.querySelector('[data-edit]').onclick = () => cuttingSheet(mom, c, () => viewCutting(q, id));
  const g = $view.querySelector('[data-grow]');
  if (g) g.onclick = async () => {
    const sp = await speciesById(c.speciesId || mom?.speciesId);
    const p = { id: uid(), name: c.name, speciesId: c.speciesId || mom?.speciesId || null, location: mom?.location || '', place: mom?.place || 'interior', light: mom?.light ?? 2, waterEvery: sp?.waterDays || mom?.waterEvery || 7, feedEvery: sp?.feedDays || 30, waterAuto: true, lastWatered: Date.now(), created: Date.now(), notes: mom ? `Hijito de ${mom.name}.` : '', photoId: c.photoId || null, parentId: mom?.id || null };
    await db.put('plants', p); await db.put('events', { id: uid(), plantId: p.id, type: 'created', date: Date.now(), note: mom ? `Nació de ${mom.name}.` : '' });
    c.status = 'mata'; c.plantId = p.id; await db.put('cuttings', c);
    confetti(); toast(`🌳 ${c.name}: ¡ya soy una mata grande!`); location.hash = `#/mata/${p.id}`;
  };
  $view.querySelector('[data-del]').onclick = async () => { if (!(await confirmSheet('¿Borrar este hijito?', 'Se quita del vivero.', 'Borrar', true))) return; await db.del('cuttings', id); location.hash = '#/vivero'; };
}

// ================= Inicio emocional: recuerdos, crecimiento, recuperación y familia =================
function agoText(ms) {
  const d = Math.floor(ms / DAY);
  if (d >= 365) { const y = Math.floor(d / 365); return y === 1 ? 'un año' : `${y} años`; }
  if (d >= 60) return `${Math.round(d / 30)} meses`;
  if (d >= 30) return 'un mes';
  return plural(d, 'día', 'días');
}
async function emotionalCards(list, mode = 'all') {
  if (!list.length) return '';
  const out = [];
  if (mode !== 'moments')
  for (const p of list.filter((x) => x.recovery && !x.recovery.done)) {
    if (mode === 'moments') break;
    const r = p.recovery; const st = r.steps.find((x) => !x.done);
    const dayN = Math.min(14, Math.floor((Date.now() - r.start) / DAY) + 1);
    const due = st ? daysFromToday(startOfDay(r.start) + (st.d - 1) * DAY) : 0;
    out.push(`<a class="emo rec" href="#/mata/${p.id}"><div class="emo-ph">${await plantImg(p)}</div><div><b>🩺 ${esc(p.name)} se está recuperando</b><span>Día ${dayN} de 14${st ? ` · Próximo: ${st.t.toLowerCase()} ${due <= 0 ? 'hoy' : due === 1 ? 'mañana' : `en ${due} días`}` : ''}</span><div class="emo-bar"><i style="width:${Math.round((dayN / 14) * 100)}%"></i></div></div></a>`);
  }
  if (mode === 'rec') return out.length ? `<div class="emos">${out.join('')}</div>` : '';
  const extra = [];
  const today = new Date();
  for (const p of list) {
    const c = new Date(p.created); const age = Date.now() - p.created;
    if (age >= 28 * DAY && c.getDate() === today.getDate()) {
      const ev = await db.eventsFor(p.id); const ph = (await photoList(p, ev))[0];
      extra.push({ w: 10, html: `<a class="emo mem" href="#/crecimiento/${p.id}">${ph ? `<div class="emo-ph"><img src="${await photoURL(ph.id)}" alt=""></div>` : ''}<div><b>🥹 Un día como hoy llegó ${esc(p.name)} a tu casa</b><span>Hace ${agoText(age)}. ¿Te acuerdas de lo pequeña que era?</span><em>Ver cómo ha cambiado →</em></div></a>` });
    }
  }
  for (const p of list) {
    const g = await growthData(p);
    const dh = g.height && g.firstHeight ? Math.round((g.height - g.firstHeight) * 10) / 10 : 0;
    if (dh > 0 || g.leaves >= 2) {
      const bits = [dh > 0 ? `llegó con ${g.firstHeight} cm y hoy mide ${g.height} cm` : '', g.leaves ? `tiene ${plural(g.leaves, 'hoja nueva', 'hojas nuevas')}` : ''].filter(Boolean);
      extra.push({ w: 2 + dh / 10 + g.leaves / 5, html: `<a class="emo grow" href="#/crecimiento/${p.id}"><div class="emo-ph">${await plantImg(p)}</div><div><b>🌿 ¡Mira cuánto ha crecido ${esc(p.name)}!</b><span>Hace ${agoText(Date.now() - p.created)} ${bits.join(' y ')}.</span><em>Ver su evolución →</em></div></a>` });
    }
  }
  const cuts = await cuttingsList();
  const byMom = {}; for (const c of cuts) if (c.parentId) (byMom[c.parentId] ||= []).push(c);
  for (const [mid, kids] of Object.entries(byMom)) {
    const m = list.find((x) => x.id === mid); if (!m || kids.length < 2) continue;
    const away = kids.filter((k) => k.status === 'regalado').length;
    extra.push({ w: 1.5, html: `<a class="emo fam" href="#/vivero"><div class="emo-ph">${await plantImg(m)}</div><div><b>🥹 ${esc(m.name)} ya tiene ${kids.length} hijitos</b><span>${away ? `${away === 1 ? 'Uno está creciendo' : `${away} están creciendo`} en otros hogares.` : 'Todos están creciendo contigo.'}</span><em>Ver su árbol familiar →</em></div></a>` });
  }
  if (extra.length) {
    extra.sort((a, b) => b.w - a.w);
    const pick = extra[0].w >= 3 ? extra[0] : extra[new Date().getDate() % extra.length];
    out.push(pick.html);
  }
  return out.length ? `<div class="emos">${out.join('')}</div>` : '';
}

// ================= Mi año (o mes) en Brote =================
async function periodStats(from, to) {
  const list = (await plants()).filter((p) => !p.demo);
  const ids = new Set(list.map((p) => p.id));
  const evs = (await db.all('events')).filter((e) => ids.has(e.plantId) && e.date >= from && e.date <= to);
  const atStart = list.filter((p) => p.created < from).length;
  const atEnd = list.filter((p) => p.created <= to).length;
  const cuts = await cuttingsList();
  const sights = (await db.all('sightings')).filter((x) => x.date >= from && x.date <= to);
  let top = null;
  for (const p of list) {
    const pe = evs.filter((e) => e.plantId === p.id);
    const hs = pe.filter((e) => e.type === 'height').sort((a, b) => a.date - b.date);
    const score = (hs.length >= 2 ? hs[hs.length - 1].value - hs[0].value : 0) + pe.filter((e) => e.type === 'leaf').length * 3;
    if (score > 0 && (!top || score > top.score)) top = { p, score, cm: hs.length >= 2 ? Math.round((hs[hs.length - 1].value - hs[0].value) * 10) / 10 : 0, leaves: pe.filter((e) => e.type === 'leaf').length };
  }
  const photos = evs.filter((e) => e.photoId).map((e) => ({ id: e.photoId, date: e.date, plantId: e.plantId }));
  const by = (type) => { const m = {}; for (const e of evs.filter((x) => x.type === type)) m[e.plantId] = (m[e.plantId] || 0) + 1; return m; };
  return {
    list, sights, leavesBy: by('leaf'), flowersBy: by('flower'),
    savedList: list.filter((p) => p.recovery && p.recovery.done && p.recovery.done >= from && p.recovery.done <= to),
    plants: atEnd, added: list.filter((p) => p.created >= from && p.created <= to).length,
    leaves: evs.filter((e) => e.type === 'leaf').length, flowers: evs.filter((e) => e.type === 'flower').length,
    saved: list.filter((p) => p.recovery && p.recovery.done && p.recovery.done >= from && p.recovery.done <= to).length,
    gifted: cuts.filter((c) => (c.history || []).some((h) => h.status === 'regalado' && h.date >= from && h.date <= to) || (c.status === 'regalado' && c.start >= from && c.start <= to)).length,
    cuttings: cuts.filter((c) => c.start >= from && c.start <= to).length,
    memories: photos.length + sights.length, photos,
    waterings: evs.filter((e) => e.type === 'water').length,
    finds: sights.length, species: new Set(sights.map((x) => x.latin || x.commonName)).size,
    top, growth: atStart >= 3 ? Math.min(300, Math.round(((atEnd - atStart) / atStart) * 100)) : null,
  };
}
async function viewSummary() {
  const mode = state.sumMode || 'ano';
  const now = new Date();
  const from = mode === 'ano' ? new Date(now.getFullYear(), 0, 1).getTime() : new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const st = await periodStats(from, Date.now());
  const label = mode === 'ano' ? `tu ${now.getFullYear()}` : `tu ${now.toLocaleDateString('es-CO', { month: 'long' })}`;
  const slides = [
    ['🪴', st.plants, plural(st.plants, 'mata hizo parte de tu hogar', 'matas hicieron parte de tu hogar').replace(/^\d+ /, ''), st.added ? `${st.added} llegaron este ${mode === 'ano' ? 'año' : 'mes'}` : ''],
    ['🍃', st.leaves, st.leaves === 1 ? 'hoja nueva registrada' : 'hojas nuevas registradas', ''],
    ['🌸', st.flowers, st.flowers === 1 ? 'floración celebrada' : 'floraciones celebradas', ''],
    ['🩺', st.saved, st.saved === 1 ? 'mata que ayudaste a recuperar' : 'matas que ayudaste a recuperar', ''],
    ['🌱', st.gifted || st.cuttings, st.gifted ? (st.gifted === 1 ? 'esqueje regalado' : 'esquejes regalados') : (st.cuttings === 1 ? 'hijito empezado' : 'hijitos empezados'), ''],
    ['📸', st.memories, st.memories === 1 ? 'recuerdo guardado' : 'recuerdos guardados', st.finds ? `${st.finds} en tu álbum de exploración` : ''],
  ].filter((x) => x[1] > 0);
  render(`${backBar('#/')}
    <h1 class="page-title">Así floreció ${esc(label)}</h1>
    <div class="tabs2" style="margin:10px 0 16px"><button data-m="ano" class="${mode === 'ano' ? 'on' : ''}">Este año</button><button data-m="mes" class="${mode === 'mes' ? 'on' : ''}">Este mes</button></div>
    <div class="wrapped">
      ${slides.map(([ic, n, t, sub], i) => `<button class="wr" data-wr="${ic}" style="--d:${i * 90}ms"><span>${ic}</span><b>${n}</b><p>${t}</p>${sub ? `<small>${sub}</small>` : ''}<em>Ver →</em></button>`).join('') || '<div class="card-note">Todavía no hay mucho que contar en este periodo. ¡Sigue registrando hojas, fotos y cuidados!</div>'}
      ${st.top ? `<a class="wr star" href="#/crecimiento/${st.top.p.id}" style="--d:${slides.length * 90}ms"><div class="wr-ph">${await plantImg(st.top.p)}</div><div><span>🏆</span><p><b>${esc(st.top.p.name)}</b> fue la que más creció${st.top.cm ? `: +${st.top.cm} cm` : ''}${st.top.leaves ? `${st.top.cm ? ' y' : ':'} ${plural(st.top.leaves, 'hoja nueva', 'hojas nuevas')}` : ''}.</p><em>Ver su evolución →</em></div></a>` : ''}
      ${st.growth !== null && st.growth > 0 ? `<a class="wr" href="#/" style="--d:${(slides.length + 1) * 90}ms"><span>💚</span><b>+${st.growth} %</b><p>creció tu jardín</p><em>Ver mi jardín →</em></a>` : ''}
    </div>
    <button class="btn btn-dark btn-block" data-share style="margin-top:18px">${I.share} Compartir ${mode === 'ano' ? 'mi año' : 'mi mes'} en Brote</button>`);
  $view.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => { state.sumMode = b.dataset.m; viewSummary(); });
  $view.querySelector('[data-share]').onclick = () => summaryStory(st, label, mode);
  $view.querySelectorAll('[data-wr]').forEach((b) => b.onclick = () => summaryDetail(b.dataset.wr, st));
}
// Al tocar cada número del resumen se ve qué hay detrás.
async function summaryDetail(ic, st) {
  const rowsFor = async (byMap, word, link) => (await Promise.all(Object.entries(byMap).sort((a, b) => b[1] - a[1]).map(async ([pid, n]) => { const p = st.list.find((x) => x.id === pid); if (!p) return ''; return `<a class="row" href="${link(p)}" style="text-decoration:none;color:inherit"><div class="thumb">${await plantImg(p)}</div><div class="grow"><div class="title">${esc(p.name)}</div><div class="sub">${plural(n, word[0], word[1])}</div></div><span class="muted">›</span></a>`; }))).join('');
  let title = '', body = '';
  if (ic === '🪴') { title = 'Las matas de tu hogar'; body = (await Promise.all(st.list.map(async (p) => `<a class="row" href="#/mata/${p.id}" style="text-decoration:none;color:inherit"><div class="thumb">${await plantImg(p)}</div><div class="grow"><div class="title">${esc(p.name)}</div><div class="sub">Contigo desde ${fmtDate(p.created, { day: 'numeric', month: 'short', year: 'numeric' })}</div></div><span class="muted">›</span></a>`))).join(''); }
  if (ic === '🍃') { title = 'Hojas nuevas'; body = await rowsFor(st.leavesBy, ['hoja nueva', 'hojas nuevas'], (p) => `#/crecimiento/${p.id}`); }
  if (ic === '🌸') { title = 'Floraciones'; body = await rowsFor(st.flowersBy, ['floración', 'floraciones'], (p) => `#/crecimiento/${p.id}`); }
  if (ic === '🩺') { title = 'Matas que recuperaste'; body = (await Promise.all(st.savedList.map(async (p) => `<a class="row" href="#/mata/${p.id}" style="text-decoration:none;color:inherit"><div class="thumb">${await plantImg(p)}</div><div class="grow"><div class="title">${esc(p.name)}</div><div class="sub">Se recuperó el ${fmtDate(p.recovery.done, { day: 'numeric', month: 'short' })} 💚</div></div><span class="muted">›</span></a>`))).join(''); }
  if (ic === '🌱') { location.hash = '#/vivero'; return; }
  if (ic === '📸') {
    title = 'Tus recuerdos';
    const items = [...st.photos.map((x) => ({ ...x, href: `#/crecimiento/${x.plantId}` })), ...st.sights.map((x) => ({ id: x.photoId, date: x.date, href: `#/hallazgo/${x.id}` }))].sort((a, b) => b.date - a.date);
    body = `<div class="mem-grid">${(await Promise.all(items.map(async (x) => `<a href="${x.href}" style="background-image:url('${await photoURL(x.id)}')"><span>${fmtDate(x.date, { day: 'numeric', month: 'short' })}</span></a>`))).join('')}</div>`;
  }
  sheet(`<h2>${title}</h2><div class="list" style="margin-top:12px">${body || '<p class="muted">Todavía no hay nada aquí, pero ya llegará.</p>'}</div>`, (el, close) => { el.querySelectorAll('a').forEach((a) => a.addEventListener('click', close)); });
}

async function summaryStory(st, label, mode) {
  toast('Preparando tu resumen…');
  const W = 1080, H = 1920; const c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
  ctx.fillStyle = '#1A4D3B'; ctx.fillRect(0, 0, W, H);
  // Collage con tus fotos reales
  const pics = st.photos.slice(-4);
  const cells = [[70, 110], [555, 110], [70, 545], [555, 545]];
  for (let i = 0; i < 4; i++) {
    const [x, y] = cells[i]; ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, 455, 415, 36); ctx.clip();
    ctx.fillStyle = '#2C6650'; ctx.fillRect(x, y, 455, 415);
    if (pics[i]) { try { drawCover(ctx, await loadImg(await photoURL(pics[i].id, true)), x, y, 455, 415); } catch { /* */ } }
    ctx.restore();
  }
  ctx.fillStyle = '#FFC857'; ctx.font = '800 76px Nunito, system-ui, sans-serif'; ctx.fillText(`Así floreció ${label}`.slice(0, 26), 70, 1080);
  const lines = [
    st.plants && `🪴 ${st.plants} ${st.plants === 1 ? 'mata hizo' : 'matas hicieron'} parte de mi hogar`,
    st.leaves && `🍃 ${st.leaves} ${st.leaves === 1 ? 'hoja nueva' : 'hojas nuevas'}`,
    st.flowers && `🌸 ${st.flowers} ${st.flowers === 1 ? 'floración' : 'floraciones'}`,
    st.saved && `🩺 ${st.saved} ${st.saved === 1 ? 'mata recuperada' : 'matas recuperadas'}`,
    (st.gifted || st.cuttings) && `🌱 ${st.gifted ? `${st.gifted} esquejes regalados` : `${st.cuttings} hijitos empezados`}`,
    st.memories && `📸 ${st.memories} recuerdos guardados`,
    st.top && `🏆 ${st.top.p.name} fue la que más creció`,
  ].filter(Boolean).slice(0, 7);
  ctx.fillStyle = '#FFFFFF'; ctx.font = '700 48px Nunito, system-ui, sans-serif';
  lines.forEach((l, i) => ctx.fillText(l.slice(0, 40), 70, 1190 + i * 78));
  ctx.font = '700 40px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#B9E3C6'; ctx.fillText(`Mi ${mode === 'ano' ? 'año' : 'mes'} en Brote 🌱`, 70, 1840);
  return finishStory(c, null, `Mi ${mode === 'ano' ? 'año' : 'mes'} en Brote`);
}

// ================= Clínica de plagas y problemas =================
const PESTS = [
  { k: 'cochinilla', name: 'Cochinilla', wiki: 'Mealybug', icon: '🐛', signs: 'Bolitas blancas como algodón en el envés, los tallos y las axilas de las hojas. Las hojas se ponen pegajosas.', cause: 'Aire seco, poca ventilación y matas nuevas que llegan con ella.', fix: ['Aparta la mata de las demás.', 'Retira las cochinillas con un copito con alcohol.', 'Rocía jabón potásico (o jabón neutro diluido) cada 5–7 días durante 3 semanas.', 'Revisa también la tierra y los bordes de la maceta.'], prevent: 'Revisa el envés de las hojas cada semana y aísla las matas nuevas unos días.' },
  { k: 'arana', name: 'Araña roja', wiki: 'Tetranychus urticae', icon: '🕷️', signs: 'Puntitos amarillos o plateados en las hojas y telitas muy finas entre hojas y tallos.', cause: 'Ambiente caliente y seco.', fix: ['Lava la mata con agua tibia, sobre todo el envés.', 'Sube la humedad: agrúpala con otras o pon un plato con piedras y agua.', 'Aplica jabón potásico o aceite de neem cada 5 días por 3 semanas.'], prevent: 'Rocía las hojas en épocas secas y aléjala de calefactores o aire acondicionado.' },
  { k: 'trips', name: 'Trips', wiki: 'Thrips', icon: '🦟', signs: 'Manchas plateadas con puntitos negros; hojas deformes. Insectos alargados y muy pequeños.', cause: 'Entran desde afuera o con flores y matas nuevas.', fix: ['Aísla la mata.', 'Duchas suaves para arrastrarlos.', 'Trampas adhesivas azules o amarillas cerca.', 'Neem o jabón potásico cada 5 días por 3–4 semanas.'], prevent: 'Revisa las flores que llegan a casa y mantén las hojas limpias.' },
  { k: 'mosca', name: 'Mosca blanca', wiki: 'Whitefly', icon: '🪰', signs: 'Moscas blancas diminutas que vuelan al mover la mata; hojas amarillentas y pegajosas.', cause: 'Calor, poca ventilación y matas cercanas infestadas.', fix: ['Trampas adhesivas amarillas.', 'Aspira suavemente las moscas del envés.', 'Jabón potásico o neem cada 5–7 días.'], prevent: 'Ventila el espacio y revisa el envés de las hojas.' },
  { k: 'hongos', name: 'Hongos y moho', wiki: 'Powdery mildew', icon: '🍄', signs: 'Polvillo blanco en las hojas, manchas marrones con borde amarillo o moho en la tierra.', cause: 'Exceso de humedad, agua en las hojas y poca ventilación.', fix: ['Corta las hojas afectadas con tijeras limpias.', 'Riega a la tierra, no a las hojas.', 'Ventila mejor y separa las matas.', 'Fungicida de cobre o bicarbonato diluido (1 cucharadita por litro).'], prevent: 'No mojes las hojas al regar y deja que la tierra se seque un poco.' },
  { k: 'raiz', name: 'Pudrición de raíces', wiki: 'File:Root rot in cicer arietinum (hydro-grown).jpg', icon: '🥀', signs: 'Hojas amarillas y blandas, tallo flojo en la base, tierra que huele mal aunque esté húmeda.', cause: 'Riego en exceso o maceta sin huecos de drenaje.', fix: ['Saca la mata de la maceta y revisa las raíces.', 'Corta las raíces negras y blandas.', 'Siémbrala en tierra nueva y aireada, en maceta con huecos.', 'Riega poco hasta que se recupere.'], prevent: 'Revisa la tierra antes de regar y usa macetas con drenaje.' },
  { k: 'sol', name: 'Quemaduras de sol', wiki: 'Sunscald', icon: '☀️', signs: 'Manchas secas blancas, beige o marrones en las hojas que miran a la ventana.', cause: 'Sol directo fuerte, sobre todo detrás del vidrio o después de un cambio de lugar.', fix: ['Aléjala de la ventana o pon una cortina delgada.', 'Las manchas no se recuperan: corta las hojas muy dañadas.', 'Acostúmbrala poco a poco si quieres más luz.'], prevent: 'Cambia las matas de lugar de forma gradual.' },
  { k: 'nutrientes', name: 'Falta de nutrientes', wiki: 'Chlorosis', icon: '🍂', signs: 'Hojas viejas amarillas de forma pareja, hojas nuevas pequeñas o pálidas, crecimiento lento.', cause: 'Mucho tiempo sin abono o tierra agotada.', fix: ['Abona con fertilizante para plantas de interior a la mitad de la dosis.', 'Si lleva más de 2 años en la misma tierra, trasplántala.', 'Riega bien antes de abonar para no quemar raíces.'], prevent: 'Abona en temporada de crecimiento según su guía.' },
];
async function viewClinic() {
  render(`${backBar('#/')}
    <h1 class="page-title">Clínica de plagas</h1><p class="page-sub">Compara con las fotos y entérate qué hacer. Si no estás segura, usa <a href="#/sos">SOS, mi mata</a> y Brote revisa una foto tuya.</p>
    <div class="pests">${PESTS.map((x) => `<a class="pest" href="#/clinica/${x.k}"><div class="ph">${wikiSlot(x.wiki, 'De piso', hashCode(x.k))}</div><b>${x.icon} ${x.name}</b><small>${esc(x.signs.split('.')[0])}.</small></a>`).join('')}</div>`);
  hydrateWiki();
}
async function viewPest(q, k) {
  const x = PESTS.find((y) => y.k === k); if (!x) { location.hash = '#/clinica'; return; }
  render(`${backBar('#/clinica')}
    <div class="pest-hero">${wikiSlot(x.wiki, 'De piso', hashCode(x.k))}</div>
    <h1 class="page-title" style="margin-top:14px">${x.icon} ${x.name}</h1>
    <div class="info-block"><div class="irow"><b>Cómo se ve</b><p>${esc(x.signs)}</p></div><div class="irow"><b>Por qué aparece</b><p>${esc(x.cause)}</p></div></div>
    <div class="section-title"><h2>Qué hacer</h2></div>
    <ol class="steps">${x.fix.map((t, i) => `<li><b>${i + 1}</b><span>${esc(t)}</span></li>`).join('')}</ol>
    <div class="card-note small" style="margin-top:12px"><b>Para que no vuelva:</b> ${esc(x.prevent)}</div>
    <button class="btn btn-dark btn-block" data-have style="margin-top:16px">🩺 Lo tengo en una de mis matas</button>
    <p class="hint center" style="margin-top:6px">Foto de referencia de Wikipedia. Cada caso puede verse distinto.</p>`);
  hydrateWiki();
  $view.querySelector('[data-have]').onclick = async () => {
    const list = await plants(); if (!list.length) return toast('Primero agrega una de tus matas');
    sheet(`<h2>¿Cuál mata tiene ${x.name.toLowerCase()}?</h2><div class="pick-plants">${(await Promise.all(list.map(async (p) => `<button data-p="${p.id}"><span class="pp-img">${await plantImg(p)}</span>${esc(p.name)}</button>`))).join('')}</div>`, (el, close) => {
      el.querySelectorAll('[data-p]').forEach((b) => b.onclick = async () => {
        close();
        const p = await db.get('plants', b.dataset.p);
        p.todos = [...(p.todos || []), { id: uid(), kind: 'plagas', date: Date.now() + 5 * DAY, note: `Repetir tratamiento: ${x.name.toLowerCase()}`, done: null }];
        await db.put('plants', p);
        await db.put('events', { id: uid(), plantId: p.id, type: 'note', date: Date.now(), note: `Posible ${x.name.toLowerCase()}. Empezó tratamiento.` });
        if (!p.recovery || p.recovery.done) await startRecovery(p.id, [x.k === 'cochinilla' || x.k === 'arana' || x.k === 'trips' || x.k === 'mosca' ? 'insectos' : x.k === 'nutrientes' ? 'amarillas' : 'manchas'], null);
        const sameSpace = list.filter((o) => o.id !== p.id && (o.location || '').trim().toLowerCase() === (p.location || '').trim().toLowerCase() && p.location);
        sheet(`<h2>Plan listo para ${esc(p.name)}</h2><p class="lead">Le creé un plan de recuperación de 14 días y un recordatorio para repetir el tratamiento en 5 días.</p>
          ${sameSpace.length ? `<div class="banner">${I.alert}<span><b>Revisa también las matas de ${esc(p.location)}:</b> ${sameSpace.map((o) => esc(o.name)).join(', ')}. Las plagas pasan fácil de una a otra.</span></div><button class="btn btn-dark btn-block" data-rev style="margin-top:10px">Agregar revisión de hoy para ${sameSpace.length === 1 ? 'ella' : 'ellas'}</button>` : ''}
          <button class="btn btn-soft btn-block" data-go style="margin-top:8px">Ver a ${esc(p.name)}</button>`, (el2, close2) => {
          const rv = el2.querySelector('[data-rev]');
          if (rv) rv.onclick = async () => { for (const o of sameSpace) { const op = await db.get('plants', o.id); op.todos = [...(op.todos || []), { id: uid(), kind: 'revision', date: Date.now(), note: `Buscar señales de ${x.name.toLowerCase()}`, done: null }]; await db.put('plants', op); } close2(); toast('Las puse en tu agenda para hoy'); updateBadge(); };
          el2.querySelector('[data-go]').onclick = () => { close2(); location.hash = `#/mata/${p.id}`; };
        });
      });
    });
  };
}

// ================= ¿Me la llevo? (para cuando estás en el vivero) =================
async function compat(sp) {
  const pr = await getProfile(); const t = speciesTags(sp); const wd = sp.waterDays || 7;
  const mine = await plants();
  const spot = mine.find((p) => (sp.levels || []).includes(p.light));
  const checks = []; let score = 50;
  const add = (ok, txt, w) => { checks.push([ok, txt]); score += ok ? w : -w; };
  add(!!spot, spot ? `Tienes un espacio con la luz que necesita (${esc(spot.location || spot.name)}).` : `Necesita ${(sp.levels || [2]).map((l) => LIGHT_LEVELS[l].toLowerCase()).join(' o ')}; revisa si tienes un rincón así.`, 12);
  add(!!sp.easy || pr.exp === 'experta' || pr.exp === 'algo', sp.easy ? 'Es fácil de cuidar.' : pr.exp === 'principiante' ? 'Pide más experiencia de la que tienes por ahora.' : 'Cuentas con experiencia cuidando matas.', 10);
  add(!(pr.time === 'poco' && wd < 6), wd >= 10 ? 'Pide poco tiempo: riego cada 10 días o más.' : pr.time === 'poco' ? 'Requiere más atención de la que normalmente dedicas.' : `Riego cada ${wd} días aproximadamente.`, 8);
  if (hasPets(pr) || pr.kids) add(!sp.toxic, sp.toxic ? `Es tóxica: revisa que quede lejos de tus ${petWho(pr)}.` : `Es segura para tus ${petWho(pr)}.`, 14);
  else add(true, sp.toxic ? 'Es tóxica para mascotas (tenlo en cuenta si llegan).' : 'Segura para mascotas.', 2);
  add(t.small || sp.style !== 'De piso', t.small ? 'Ocupa poco espacio.' : 'Crece grande: necesita espacio en el piso.', 4);
  return { score: Math.max(5, Math.min(98, score)), checks };
}
async function viewTakeHome() {
  render(`${backBar('#/')}
    <div class="sos-head">${mascot('happy', 'mascot')}<div><h1 class="page-title" style="margin:0">¿Me la llevo?</h1><p class="page-sub" style="margin:4px 0 0">Escanea la mata en el vivero y Brote te dice qué tan compatible es con tu casa.</p></div></div>
    <button class="btn btn-dark btn-block" data-shot>${I.camera} Escanear la mata</button>
    <div id="tk-res"></div>`);
  $view.querySelector('[data-shot]').onclick = async () => {
    const f = await pickPhoto(); if (!f) return;
    const box = $view.querySelector('#tk-res');
    const pid = await savePhoto(f);
    box.innerHTML = `<div class="center" style="padding:24px"><div class="spinner"></div><p class="small muted">Identificando…</p></div>`;
    let res = null; try { res = await identifyPhoto([await photoBase64(pid, 1024)]); } catch { res = null; }
    const all = await allSpecies();
    const hit = (res || []).map((r) => ({ r, sp: all.find((s) => (s.latin || '').toLowerCase() === r.latin.toLowerCase()) || all.find((s) => (s.latin || '').split(' ')[0].toLowerCase() === r.latin.split(' ')[0].toLowerCase()) })).find((x) => x.sp);
    if (!res || !res.length) { box.innerHTML = '<div class="card-note" style="margin-top:14px">No pude reconocerla. Intenta con otra foto donde se vean bien las hojas.</div>'; return; }
    if (!hit) { const top = res[0]; box.innerHTML = `<div class="card-note" style="margin-top:14px"><b>${esc(top.commonNames?.[0] || top.latin)}</b> <i>${esc(top.latin)}</i><p class="small" style="margin:6px 0 0">Aún no está en las guías de Brote, así que no puedo calcular su compatibilidad. Puedes buscarla en <a href="#/encuentra">Encuentra tu mata</a> para crear su guía.</p></div>`; return; }
    const { sp, r } = hit; const c = await compat(sp);
    const favs = new Set(await db.setting('favorites', []));
    box.innerHTML = `<div class="tk-card"><div class="tk-top"><div class="thumb big"><img src="${await photoURL(pid)}" alt=""></div><div><small>¿${/^[aeiou]/i.test(sp.name) ? 'Un' : 'Una'} ${esc(sp.name.toLowerCase())} para tu hogar?</small><b>${c.score} %</b><span>compatibilidad estimada</span></div></div>
      <ul class="tk-list">${c.checks.map(([ok, t]) => `<li class="${ok ? 'ok' : 'warn'}">${ok ? '✅' : '⚠️'} <span>${t}</span></li>`).join('')}</ul>
      <p class="hint">Reconocida como <i>${esc(r.latin)}</i> (${Math.round(r.score * 100)} %). Es una estimación con lo que Brote sabe de tu casa.</p>
      <div class="btn-row"><a class="btn btn-soft" href="#/guia/${sp.id}">Ver su guía</a><button class="btn btn-dark" data-wish>${favs.has(sp.id) ? '✓ En mis deseos' : '♡ Guardar en mis deseos'}</button></div>
      <button class="btn btn-ghost btn-block" data-alt>Ver alternativas similares</button></div>`;
    box.querySelector('[data-wish]').onclick = async (e) => { const f2 = new Set(await db.setting('favorites', [])); f2.add(sp.id); await db.set('favorites', [...f2]); e.currentTarget.textContent = '✓ En mis deseos'; cheer('♡ ¡A tu lista de deseos!'); };
    box.querySelector('[data-alt]').onclick = async () => {
      const pr = await getProfile();
      const alts = all.filter((x) => x.id !== sp.id && x.style === sp.style && (x.levels || []).some((l) => (sp.levels || []).includes(l)) && !((hasPets(pr) || pr.kids) && x.toxic)).sort((a, b) => (b.easy ? 1 : 0) - (a.easy ? 1 : 0)).slice(0, 6);
      sheet(`<h2>Alternativas parecidas</h2><p class="lead">Misma forma y luz${hasPets(pr) || pr.kids ? ', seguras para tu hogar' : ''}.</p><div class="list">${(await Promise.all(alts.map(async (x) => `<a class="row" href="#/guia/${x.id}" style="text-decoration:none;color:inherit"><div class="thumb">${await speciesImg(x)}</div><div class="grow"><div class="title">${esc(x.name)}</div><div class="sub">${x.easy ? 'Fácil · ' : ''}${x.toxic ? 'Tóxica para mascotas' : 'Segura para mascotas'}</div></div></a>`))).join('')}</div>`, (el, close) => { el.querySelectorAll('a').forEach((a) => a.addEventListener('click', close)); hydrateWiki(el); });
    };
  };
}

// ================= Pasaporte botánico: mapa, colecciones, retos e insignias =================
const NATIVES = [
  ['Frailejón', 'Espeletia', 1], ['Palma de cera', 'Ceroxylon quindiuense'], ['Orquídea de mayo', 'Cattleya trianae'], ['Heliconia', 'Heliconia', 1],
  ['Siete cueros', 'Tibouchina lepidota'], ['Guayacán amarillo', 'Handroanthus chrysanthus'], ['Ocobo', 'Tabebuia rosea'], ['Roble andino', 'Quercus humboldtii'],
  ['Puya', 'Puya', 1], ['Pasiflora', 'Passiflora', 1], ['Anturio silvestre', 'Anthurium', 1], ['Guzmania', 'Guzmania', 1],
  ['Masdevallia', 'Masdevallia', 1], ['Borrachero', 'Brugmansia', 1], ['Encenillo', 'Weinmannia', 1], ['Aliso', 'Alnus acuminata'],
  ['Yarumo', 'Cecropia', 1], ['Ceiba', 'Ceiba pentandra'], ['Victoria regia', 'Victoria amazonica'], ['Chontaduro', 'Bactris gasipaes'],
  ['Cacao', 'Theobroma cacao'], ['Colorado', 'Polylepis', 1], ['Gaque', 'Clusia', 1], ['Pino colombiano', 'Retrophyllum rospigliosii'],
];
const nativeHit = (latin, [, l, genus]) => { const a = (latin || '').toLowerCase(); return genus ? a.split(' ')[0] === l.toLowerCase() : a === l.toLowerCase(); };
const FAMILY_ES = { Orchidaceae: 'orquídeas', Bromeliaceae: 'bromelias', Araceae: 'aráceas', Asteraceae: 'margaritas', Arecaceae: 'palmas', Heliconiaceae: 'heliconias', Melastomataceae: 'sietecueros', Fabaceae: 'leguminosas', Rosaceae: 'rosas', Cactaceae: 'cactus', Passifloraceae: 'pasifloras', Solanaceae: 'solanáceas', Lamiaceae: 'aromáticas', Polypodiaceae: 'helechos', Bignoniaceae: 'guayacanes', Ericaceae: 'ericáceas' };
const badgeTier = (n) => n >= 10 ? ['🥇', 'Experta en'] : n >= 5 ? ['🥈', 'Exploradora de'] : n >= 2 ? ['🥉', 'Aprendiz de'] : ['🌱', 'Descubridora de'];

async function geocodePlace(place) {
  if (!place) return null;
  try { const r = await searchCity(place.split(',').slice(-2).join(',').trim() || place); if (r[0]) return { lat: r[0].lat, lon: r[0].lon, city: r[0].name, admin: r[0].admin, country: r[0].country }; } catch { /* */ }
  try { const r = await searchCity(place.split(',')[0]); if (r[0]) return { lat: r[0].lat, lon: r[0].lon, city: r[0].name, admin: r[0].admin, country: r[0].country }; } catch { /* */ }
  return null;
}
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return new Promise((ok, bad) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'; js.onload = () => ok(window.L); js.onerror = bad; document.head.appendChild(js);
  });
}
async function passportTabs(list) {
  const tab = state.albumTab || 'fotos';
  const fams = {}; for (const s of list) if (s.family) (fams[s.family] ||= new Set()).add(s.latin || s.commonName);
  const natDone = NATIVES.filter((n) => list.some((s) => nativeHit(s.latin, n)));
  const groups = {}; for (const s of list) { const k = s.geo ? [s.geo.admin || s.geo.city, s.geo.country].filter(Boolean).join(', ') : (s.place || 'Sin lugar'); (groups[k] ||= []).push(s); }
  let body = '';
  if (tab === 'mapa') body = `<div id="amap" class="amap"></div><p class="hint">El mapa muestra el pueblo o la zona que escribiste, nunca tu ubicación exacta. Así se protegen las especies sensibles.</p>`;
  if (tab === 'colecciones') body = `${Object.entries(groups).map(([k, ss]) => `<div class="coll"><b>📍 ${esc(k)}</b><small>${plural(new Set(ss.map((x) => x.latin || x.commonName)).size, 'especie', 'especies')}</small><div class="coll-row">${ss.slice(0, 6).map((x) => `<a href="#/hallazgo/${x.id}" data-ph="${x.photoId}"></a>`).join('')}</div></div>`).join('')}
    ${Object.keys(fams).length ? `<div class="section-title"><h2 style="font-size:20px">Por familia</h2></div><div class="tagchips">${Object.entries(fams).map(([f, set]) => `<span class="fam-chip">${esc(FAMILY_ES[f] ? `${cap(FAMILY_ES[f])} (${f})` : f)} · ${set.size}</span>`).join('')}</div>` : ''}`;
  if (tab === 'retos') body = `<div class="challenge"><div class="ch-head"><b>🇨🇴 Descubre 20 especies nativas de Colombia</b><span>${Math.min(natDone.length, 20)} de 20</span></div><div class="emo-bar"><i style="width:${Math.min(100, natDone.length * 5)}%"></i></div>
      <div class="natives">${NATIVES.map((n) => `<span class="${natDone.includes(n) ? 'got' : ''}">${natDone.includes(n) ? '✓' : '○'} ${n[0]}</span>`).join('')}</div>
      <p class="hint">Observa sin arrancar ni llevarte nada, y no publiques la ubicación exacta de especies amenazadas.</p></div>
    <div class="section-title"><h2 style="font-size:20px">Insignias por familia</h2></div>
    ${Object.keys(fams).length ? `<div class="ach-grid">${Object.entries(fams).map(([f, set]) => { const [ic, tier] = badgeTier(set.size); return `<div class="ach got"><span>${ic}</span><b>${tier} ${esc(FAMILY_ES[f] || f)}</b><small>${plural(set.size, 'especie', 'especies')} de la familia ${esc(f)}</small></div>`; }).join('')}</div>` : '<p class="small muted">Cuando Brote identifique tus hallazgos, ganarás insignias por cada familia botánica.</p>'}`;
  return { tab, html: `<div class="tabs2 atabs">${[['fotos', 'Fotos'], ['mapa', 'Mapa'], ['colecciones', 'Colecciones'], ['retos', 'Retos']].map(([k, l]) => `<button data-at="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>${body}`, stats: { families: Object.keys(fams).length, natives: natDone.length } };
}
async function drawAlbumMap(list) {
  const el = document.getElementById('amap'); if (!el) return;
  try {
    const L = await loadLeaflet();
    for (const s of list) if (!s.geo && s.place && !s.geoTried) { s.geo = await geocodePlace(s.place); s.geoTried = true; await db.put('sightings', s); }
    const pts = list.filter((s) => s.geo);
    const map = L.map(el, { scrollWheelZoom: false }).setView(pts[0] ? [pts[0].geo.lat, pts[0].geo.lon] : [4.6, -74.1], pts.length ? 6 : 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 13, attribution: '© OpenStreetMap' }).addTo(map);
    const group = [];
    for (const s of pts) {
      const jitter = () => (Math.random() - 0.5) * 0.02;
      const m = L.circleMarker([s.geo.lat + jitter(), s.geo.lon + jitter()], { radius: 9, color: '#1A4D3B', fillColor: '#FFC857', fillOpacity: 1, weight: 3 }).addTo(map);
      m.bindPopup(`<b>${esc(s.commonName || s.latin || 'Hallazgo')}</b><br>${esc(s.place || '')}<br><a href="#/hallazgo/${s.id}">Ver</a>`);
      group.push([s.geo.lat, s.geo.lon]);
    }
    if (group.length > 1) map.fitBounds(group, { padding: [30, 30], maxZoom: 9 });
    if (!pts.length) el.insertAdjacentHTML('afterend', '<p class="small muted">Escribe el lugar de tus hallazgos para verlos en el mapa.</p>');
  } catch { el.innerHTML = '<p class="small muted" style="padding:20px">No se pudo cargar el mapa. Revisa tu conexión.</p>'; }
}
async function albumPoster(list) {
  toast('Preparando tu álbum…');
  const W = 1080, H = 1350; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.fillStyle = '#F3EEDC'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#1A4D3B'; g.font = '800 64px Nunito, system-ui, sans-serif'; g.fillText('Mi pasaporte botánico', 60, 110);
  const sp = new Set(list.map((x) => x.latin || x.commonName)).size;
  g.font = '600 36px Nunito, system-ui, sans-serif'; g.fillStyle = '#3F6B5A'; g.fillText(`${sp} especies · ${list.length} hallazgos`, 60, 165);
  const items = list.slice(0, 12); const cols = 4, cw = 225, ch = 250, gap = 20, x0 = 60, y0 = 210;
  for (let i = 0; i < items.length; i++) {
    const x = x0 + (i % cols) * (cw + gap), y = y0 + Math.floor(i / cols) * (ch + 90);
    g.fillStyle = '#fff'; g.beginPath(); g.roundRect(x - 8, y - 8, cw + 16, ch + 78, 18); g.fill();
    g.save(); g.beginPath(); g.roundRect(x, y, cw, ch, 12); g.clip();
    try { drawCover(g, await loadImg(await photoURL(items[i].photoId)), x, y, cw, ch); } catch { /* */ }
    g.restore();
    g.fillStyle = '#1A4D3B'; g.font = '700 24px Nunito, system-ui, sans-serif'; g.fillText((items[i].commonName || items[i].latin || '').slice(0, 17), x, y + ch + 34);
    g.font = '500 19px Nunito, system-ui, sans-serif'; g.fillStyle = '#5E8574'; g.fillText((items[i].place || '').slice(0, 22), x, y + ch + 60);
  }
  g.font = '700 30px Nunito, system-ui, sans-serif'; g.fillStyle = '#1A4D3B'; g.fillText('Álbum de exploración · Brote 🌱', 60, H - 50);
  return finishStory(c, null, 'Mi pasaporte botánico');
}

// ================= Motivos para entrar aunque no toque cuidar nada =================
// Una experiencia distinta cada día, sin notificaciones ni rachas.
const dayNum = () => Math.floor(startOfDay() / DAY);
async function plantOfDay() {
  const all = (await allSpecies()).filter((s) => s.latin && s.detail);
  const owned = new Set((await plants()).map((p) => p.speciesId));
  const pool = all.filter((s) => !owned.has(s.id));
  return (pool.length ? pool : all)[dayNum() % (pool.length || all.length)];
}
const WEEKEND = [
  ['🧽', 'Limpia las hojas', 'Pásales un paño húmedo: sin polvo respiran y aprovechan mejor la luz.'],
  ['🔄', 'Gira tus matas', 'Un cuarto de vuelta hacia la ventana para que crezcan parejas.'],
  ['🔍', 'Revisa el envés', 'Mira debajo de las hojas: ahí empiezan casi todas las plagas.'],
  ['✂️', 'Quita hojas secas', 'Corta las hojas secas o amarillas desde la base con tijeras limpias.'],
  ['🪴', '¿Necesita maceta nueva?', 'Si las raíces salen por los huecos de abajo, es hora de trasplantar.'],
];
const PHOTO_CHALLENGES = ['una hoja nueva desenrollándose', 'tu mata más grande junto a algo para comparar su tamaño', 'el rincón más verde de tu casa', 'una flor o un botón de cerca', 'las raíces de un esqueje en agua', 'una gota de agua sobre una hoja'];
async function dailyCard(list) {
  if (!list.length) return '';
  const d = dayNum(); const dow = new Date().getDay();
  const pick = (arr) => arr[d % arr.length];
  const gens = [
    async () => { const sp = await plantOfDay(); if (!sp) return null; return `<a class="daily dpod" href="#/guia/${sp.id}"><div class="dph">${wikiSlot(sp.latin, sp.style, hashCode(sp.id))}</div><div><small>🌼 La planta del día</small><b>${esc(sp.name)}</b><span>${esc(sp.detail.split('. ')[0].replace(/\.+$/, ''))}.</span><em>Conócela →</em></div></a>`; },
    async () => { const p = pick(list); const sp = await speciesById(p.speciesId); if (!sp?.detail) return null; const parts = sp.detail.split('. ').filter(Boolean); return `<a class="daily" href="#/guia/${sp.id}"><span class="dic">💡</span><div><small>Una curiosidad de ${esc(p.name)}</small><b>¿Sabías que…?</b><span>${esc(parts[(d >> 1) % parts.length].replace(/\.?$/, '.'))}</span><em>Ver su guía →</em></div></a>`; },
    async () => { if (![5, 6, 0].includes(dow)) return null; const [ic, t, x] = pick(WEEKEND); return `<div class="daily"><span class="dic">${ic}</span><div><small>Plan para el fin de semana</small><b>${t}</b><span>${x}</span><button class="link-btn" data-weekend="${esc(t)}">Agregarlo a la agenda</button></div></div>`; },
    async () => { const p = list[(d >> 2) % list.length]; return `<a class="daily" href="#/crecimiento/${p.id}"><span class="dic">📸</span><div><small>Reto fotográfico de la semana</small><b>Fotografía ${pick(PHOTO_CHALLENGES)}</b><span>Guárdala en el diario de ${esc(p.name)} o en el de la mata que quieras.</span><em>Tomar la foto →</em></div></a>`; },
    async () => { const sights = await sightings(); const missing = NATIVES.filter((n) => !sights.some((s) => nativeHit(s.latin, n))); if (!missing.length) return null; const n = pick(missing); return `<a class="daily" href="#/album"><span class="dic">🇨🇴</span><div><small>Una nativa por descubrir</small><b>Te falta en tu pasaporte: ${esc(n[0])}</b><span>Si te la encuentras en una caminata, tómale una foto para tu pasaporte botánico.</span><em>Ver mi álbum →</em></div></a>`; },
    async () => { const p = list[(d * 7) % list.length]; return `<div class="daily"><span class="dic">🌱</span><div><small>Una invitación a observar</small><b>Mira de cerca a ${esc(p.name)}</b><span>¿Viene una hoja nueva o un brotecito? A veces se esconden en el centro.</span><div class="dbtns"><button class="btn btn-sm btn-dark" data-newleaf="${p.id}">¡Sí, hay una hoja nueva!</button><a class="btn btn-sm btn-soft" href="#/mata/${p.id}">Ver a ${esc(p.name)}</a></div></div></div>`; },
  ];
  for (let i = 0; i < gens.length; i++) { const html = await gens[(d + i) % gens.length](); if (html) return html; }
  return '';
}
function wireDaily(root = $view) {
  hydrateWiki(root);
  root.querySelectorAll('[data-weekend]').forEach((b) => b.onclick = async () => { const list = await plants(); addTodoSheet(list, { kind: 'otra', date: Date.now() }, () => router()); });
  root.querySelectorAll('[data-newleaf]').forEach((b) => b.onclick = async () => {
    const p = await db.get('plants', b.dataset.newleaf);
    const n = (await db.eventsFor(p.id)).filter((e) => e.type === 'leaf').length + 1;
    await db.put('events', { id: uid(), plantId: p.id, type: 'leaf', date: Date.now(), note: n === 1 ? 'Su primera hoja nueva contigo.' : `Ya van ${n} hojas nuevas contigo.` });
    celebrate(p, n);
  });
}

// ================= Explorar =================
async function viewExplore() {
  const sp = await plantOfDay();
  const list = await plants();
  render(`<h1 class="page-title" style="margin-top:14px">Explorar</h1><p class="page-sub">Descubre matas nuevas, aprende y sal a buscar especies.</p>
    ${sp ? `<a class="daily dpod big" href="#/guia/${sp.id}"><div class="dph">${wikiSlot(sp.latin, sp.style, hashCode(sp.id))}</div><div><small>🌼 La planta del día</small><b>${esc(sp.name)}</b><span>${esc(sp.detail.split('. ').slice(0, 2).join('. ').replace(/\.+$/, ''))}.</span><em>Conócela →</em></div></a>` : ''}
    <div class="xgrid">
      <a href="#/guias"><span>📚</span><b>Guías</b><small>${CATALOG.length} especies y sus cuidados</small></a>
      <a href="#/encuentra"><span>🔎</span><b>Encuentra tu mata</b><small>Según tu espacio y tu vida</small></a>
      <a href="#/album"><span>🧭</span><b>Mi álbum de exploración</b><small>Pasaporte botánico y retos</small></a>
      <a href="#/luz"><span>☀️</span><b>¿Qué va aquí?</b><small>Mide la luz de un rincón</small></a>
      <a href="#/mellevo"><span>🛍️</span><b>¿Me la llevo?</b><small>Escanéala en el vivero</small></a>
      <a href="#/clinica"><span>🐛</span><b>Clínica de plagas</b><small>Qué le pasa y qué hacer</small></a>
    </div>
    ${list.length ? `${await (async () => { const strip = await recoStrip(8); return strip ? `<div class="section-title"><h2 style="font-size:22px">Te podrían gustar</h2></div>${strip}` : ''; })()}` : ''}`);
  hydrateWiki();
}

// ================= Mi perfil =================
async function viewProfile() {
  const pr = await getProfile();
  const list = (await plants()).filter((p) => !p.demo);
  const ach = await achievements();
  const first = list.reduce((m, p) => Math.min(m, p.created), Date.now());
  const days = list.length ? Math.max(1, Math.floor((Date.now() - first) / DAY)) : 0;
  const cuts = await cuttingsList(); const finds = await sightings();
  render(`<div class="prof-head">${mascot('happy', 'mascot')}<div><h1 class="page-title" style="margin:0">${pr.name ? esc(pr.name) : 'Mi perfil'}</h1><p class="page-sub" style="margin:4px 0 0">${days ? `Cuidando matas con Brote desde hace ${agoText(Date.now() - first)}` : 'Bienvenida a Brote 🌱'}</p></div></div>
    <div class="gstats"><div><b>${list.length}</b><span>matas</span></div><div><b>${ach.filter((a) => a.got).length}</b><span>logros</span></div><div><b>${cuts.length}</b><span>hijitos</span></div><div><b>${finds.length}</b><span>hallazgos</span></div></div>
    <div class="plist">
      <a href="#/logros"><span>🏆</span><b>Mis logros</b><em>›</em></a>
      <a href="#/resumen"><span>📊</span><b>Mi año en Brote</b><em>›</em></a>
      <a href="#/vivero"><span>🌱</span><b>Mi vivero</b><em>›</em></a>
      <a href="#/album"><span>🧭</span><b>Mi álbum de exploración</b><em>›</em></a>
      <a href="#/vacaciones"><span>✈️</span><b>Modo vacaciones</b><em>›</em></a>
    </div>
    <div class="plist">
      <button data-home><span>🏡</span><b>Tu hogar</b><small>${pr.name || hasPets(pr) || pr.exp ? [pr.dogs && 'perros', pr.cats && 'gatos', pr.kids && 'niños', pr.exp && ({ principiante: 'empezando', algo: 'algo de experiencia', experta: 'mucha experiencia' })[pr.exp]].filter(Boolean).join(' · ') || 'Completo' : 'Mascotas, niños y experiencia'}</small><em>›</em></button>
      <a href="#/ajustes?ver=recordatorios"><span>⏰</span><b>Recordatorios</b><em>›</em></a>
      <a href="#/ajustes"><span>⚙️</span><b>Ajustes, nube y copia de seguridad</b><em>›</em></a>
      <a href="privacidad.html" target="_blank" rel="noopener"><span>🔒</span><b>Privacidad</b><em>›</em></a>
    </div>`);
  $view.querySelector('[data-home]').onclick = () => homeSheet(() => viewProfile());
}

// ---------------- Luz: un solo mensaje para rincones oscuros ----------------
const DARK_MSG = 'Ninguna mata vive en oscuridad total. Este rincón necesita un poco de ayuda para ser un buen hogar: puedes mejorar su luz o buscar otro lugar de tu casa.';
function lightHelpSheet() {
  sheet(`<h2>💡 Cómo darle más luz a un rincón</h2>
    <ul class="tips">
      <li><b>Bombillo LED blanco frío</b> (6.500 K) a 30–50 cm de la mata, 8 a 12 horas al día. Gasta muy poco.</li>
      <li><b>Lámpara de cultivo</b> (luz rosada o blanca de espectro completo) si quieres que crezca y florezca.</li>
      <li><b>Un temporizador</b> barato prende y apaga la luz solo, así no se te olvida.</li>
      <li><b>Paredes claras y un espejo</b> cerca de la ventana reflejan más luz hacia adentro.</li>
      <li><b>Turnos de ventana:</b> llévala unos días a un lugar luminoso y regrésala; rota las matas.</li>
      <li><b>Limpia las hojas</b> con un paño húmedo: el polvo les quita luz.</li>
    </ul>`);
}
function lightMismatch(p, sp) {
  if (!sp || !sp.levels || p.light === undefined || p.light === null || sp.levels.includes(p.light)) return '';
  const need = Math.min(...sp.levels);
  if (p.light > Math.max(...sp.levels)) return `<div class="banner">${I.alert}<span><b>Quizás le llega demasiado sol.</b> ${esc(sp.name)} prefiere ${LIGHT_LEVELS[Math.max(...sp.levels)].toLowerCase()}. Si ves hojas quemadas o pálidas, aléjala un poco de la ventana.</span></div>`;
  return `<div class="banner light-warn">${I.alert}<span><b>${p.light === 0 ? 'A este rincón le falta luz.' : 'Le vendría bien más luz.'}</b> ${esc(sp.name)} necesita al menos ${LIGHT_LEVELS[need].toLowerCase()}. ${p.light === 0 ? DARK_MSG.split('. ').slice(1).join('. ') : 'Puede crecer lento o perder color.'}
    <span class="bl-acts"><a href="#/luz">Buscar otro rincón</a> · <button class="link-btn" data-lighthelp>Opciones de iluminación</button></span></span></div>`;
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-lighthelp]')) { e.preventDefault(); lightHelpSheet(); } });

// ---------------- Ciudad y clima ----------------
function citySheet(done) {
  sheet(`<h2>¿En qué ciudad están tus matas?</h2><p class="lead">Con el clima de tu ciudad, Brote te avisa si llovió, si está nublado o si hace calor. Es gratis y no pide tu ubicación.</p>
    <div class="search" style="margin:0">${I.search}<input id="cq" class="input" placeholder="Ej: Bogotá, Medellín, Cali…" autocomplete="off"></div>
    <div class="list" id="cres" style="margin-top:10px"></div>`, (el, close) => {
    const q = el.querySelector('#cq'); const res = el.querySelector('#cres');
    let t = null;
    q.oninput = () => {
      clearTimeout(t);
      const v = q.value.trim(); if (v.length < 2) { res.innerHTML = ''; return; }
      t = setTimeout(async () => {
        res.innerHTML = '<p class="small muted">Buscando…</p>';
        try {
          const list = await searchCity(v);
          res.innerHTML = list.length ? list.map((c, i) => `<button class="row" data-i="${i}" style="width:100%;text-align:left;border:0;background:var(--surface);cursor:pointer"><span class="ico">📍</span><div class="grow"><div class="title">${esc(c.name)}</div><div class="sub">${esc([c.admin, c.country].filter(Boolean).join(', '))}</div></div></button>`).join('') : '<p class="small muted">No encontré esa ciudad.</p>';
          res.querySelectorAll('[data-i]').forEach((b) => b.onclick = async () => {
            const c = list[Number(b.dataset.i)];
            await db.set('city', c);
            close(); toast(`📍 Listo, miraré el clima de ${c.name} por ti`);
            await loadWeather(c, true);
            done && done();
          });
        } catch { res.innerHTML = '<p class="small muted">Sin conexión. Inténtalo más tarde.</p>'; }
      }, 350);
    };
    setTimeout(() => q.focus(), 200);
  });
}

// ---------------- Ajustes ----------------
async function viewSettings() {
  const calFeed = await db.setting('calFeed', null);
  const city = await db.setting('city', null);
  const prof = await db.setting('profile', null);
  const rem = await getRem();
  const us = usage('scan');
  const n = (await plants()).length;
  let storageTxt = '';
  try { const est = await navigator.storage.estimate(); storageTxt = `${(est.usage / 1048576).toFixed(1)} MB usados`; } catch (e) { /* */ }
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;

  render(`${backBar('#/')}
    <h1 class="page-title">Ajustes</h1>
    <p class="page-sub">Brote es gratis y sin suscripción, para siempre.</p>

    <div class="section-title" id="nube"><h2 style="font-size:20px">Tu jardín en la nube</h2></div>
    <div class="card-note" id="cloud-box"><p class="small muted" style="margin:0">Cargando…</p></div>

    <div class="section-title"><h2 style="font-size:20px">Tu ciudad</h2></div>
    <button class="set-row" data-city><span>📍</span><span><b>${city ? esc(city.name) : 'Elegir ciudad'}</b>${city ? 'El riego y los consejos se ajustan con su clima' : 'Para ajustar el riego con el clima de cada día'}</span><em>${city ? 'Cambiar' : 'Elegir'}</em></button>

    <div class="section-title"><h2 style="font-size:20px">Tu hogar</h2></div>
    <button class="set-row" data-home><span>🏡</span><span><b>${prof ? [prof.dogs && 'Perros', prof.cats && 'Gatos', prof.kids && 'Niños'].filter(Boolean).join(', ') || 'Sin mascotas ni niños' : 'Cuéntale a Brote de tu hogar'}</b>${prof ? [prof.time && ({ poco: 'Poco tiempo', medio: 'Algo de tiempo', mucho: 'Bastante tiempo' })[prof.time], prof.exp && ({ principiante: 'Estoy empezando', algo: 'Algo de experiencia', experta: 'Mucha experiencia' })[prof.exp]].filter(Boolean).join(' · ') || 'Toca para completar' : 'Mascotas, niños, tiempo y experiencia'}</span><em>Editar</em></button>

    <div class="section-title" id="recordatorios"><h2 style="font-size:20px">Recordatorios</h2></div>
    <div class="toggle"><span>Aviso al abrir la app<br><span class="hint">Lo que toca hoy, una vez al día.</span></span><button class="switch ${rem.open ? 'on' : ''}" data-rem="open" aria-label="Aviso al abrir la app"></button></div>
    <div class="toggle"><span>💧 Riego</span><button class="switch ${rem.water ? 'on' : ''}" data-rem="water" aria-label="Avisos de riego"></button></div>
    <div class="toggle"><span>🌱 Abono</span><button class="switch ${rem.feed ? 'on' : ''}" data-rem="feed" aria-label="Avisos de abono"></button></div>
    <div class="toggle"><span>🩺 Plan de recuperación</span><button class="switch ${rem.sos ? 'on' : ''}" data-rem="sos" aria-label="Avisos del plan de recuperación"></button></div>
    <div class="toggle"><span>🌦️ Consejos del clima</span><button class="switch ${rem.weather ? 'on' : ''}" data-rem="weather" aria-label="Consejos del clima"></button></div>
    <div class="card-note small" style="margin-top:10px">
      <p style="margin:0 0 10px"><b>¿Quieres avisos aunque no abras Brote?</b> Agrégalos al calendario de tu celular: te suena a la hora que elijas. Es gratis.</p>
      <div class="field" style="margin:0 0 10px"><label for="rh">¿A qué hora te aviso?</label><input type="time" id="rh" class="input" value="${rem.hour}"></div>
      ${calFeed ? `<a class="btn btn-dark btn-block" href="${calUrl(calFeed.id)}" target="_blank" rel="noopener">${I.cal} Agregar al calendario</a>
        <a class="btn btn-soft btn-block" href="${calUrl(calFeed.id, 'webcal')}" style="margin-top:8px">🔄 Suscribirme: se actualiza solo</a>
        <p class="hint" style="margin:8px 0 0"><b>Agregar</b> abre tu calendario: toca <b>Agregar todo</b>. Con <b>Suscribirme</b>, los cambios de riego llegan solos; si el iPhone muestra <b>Eliminar alertas</b>, apágalo para que te suene.</p>`
      : `<button class="btn btn-dark btn-block" data-ics>${I.cal} Preparar mis recordatorios</button>`}
</div>

    <div class="section-title"><h2 style="font-size:20px">Modo vacaciones</h2></div>
    <a class="set-row" href="#/vacaciones"><span>✈️</span><span><b>¿Te vas de viaje?</b>Arma un plan para quien cuide tus matas</span><em>Abrir</em></a>

    <div class="section-title"><h2 style="font-size:20px">Escáner con IA</h2></div>
    <div class="card-note small">✅ Activo y gratis, sin claves ni suscripción.<br>Hasta 100 escaneos y 100 preguntas al asistente por día.${us ? `<br><span class="muted">Hoy llevas ${us.used} de ${us.limit} escaneos.</span>` : ''}</div>

    ${isIOS() ? `<div class="section-title"><h2 style="font-size:20px">Cámara</h2></div>
    <div class="toggle"><span>Usar la cámara del iPhone<br><span class="hint">Nunca pide permiso. Si la apagas, ves la cámara dentro del recuadro, pero el iPhone pide permiso cada vez que abres Brote.</span></span><button class="switch ${(await db.setting('camMode', 'system')) === 'system' ? 'on' : ''}" data-cammode aria-label="Usar la cámara del iPhone"></button></div>` : ''}

    <div class="section-title"><h2 style="font-size:20px">Copia de seguridad</h2></div>
    <div class="card-note"><p class="small" style="margin:0 0 12px">Guarda un archivo con tus ${plural(n, 'mata', 'matas')}, fotos e historial. Sirve para pasarlas a otro celular o por si borras la app.</p>
      <div class="btn-row"><button class="btn btn-dark btn-sm" data-export>${I.download} Exportar</button><button class="btn btn-soft btn-sm" data-import>${I.upload} Importar</button></div>
      <input type="file" id="imp" accept="application/json,.json" hidden>
      <p class="hint" style="margin-top:10px">${storageTxt}${persisted ? ' · almacenamiento protegido' : ''}</p></div>

    <div class="section-title"><h2 style="font-size:20px">Instalar en el celular</h2></div>
    <div class="card-note small">${isStandalone() ? '✅ Ya estás usando Brote como app.' : `<b>iPhone:</b> abre este link en Safari, toca <b>Compartir</b> y luego <b>Agregar a inicio</b>.<br><b>Android:</b> en Chrome, toca el menú ⋮ y luego <b>Instalar app</b>.`}
      <p class="hint" style="margin:8px 0 0">Usa siempre la app instalada: los datos de la app y los del navegador se guardan por separado.</p></div>

    <div class="section-title"><h2 style="font-size:20px">Tu privacidad</h2></div>
    <div class="card-note small privacy">
      <p><b>📱 En tu celular:</b> tus matas, fotos, historial y conversaciones se guardan en este celular. Si borras la app sin copia, se pierden.</p>
      <p><b>☁️ En la nube (solo si la activas):</b> se guarda una copia privada para no perderla y verla en otro celular. Nadie más puede verla.</p>
      <p><b>🔍 Al escanear o preguntar:</b> la foto y la pregunta viajan a Pl@ntNet y Google Gemini solo para identificar y diagnosticar. Brote no las usa para nada más ni las vende.</p>
      <p><b>🌦️ Clima:</b> Brote consulta el clima de la ciudad que elijas; no usa tu ubicación.</p>
      <p style="margin:0"><a href="privacidad.html" target="_blank" rel="noopener">Leer la política de privacidad completa</a></p></div>

    <div class="section-title"><h2 style="font-size:20px">Zona delicada</h2></div>
    <button class="btn btn-danger btn-block" data-wipe>${I.trash} Borrar todos mis datos</button>
    <p class="legal">Brote · hecho con 🌱 · Las fotos solo salen del celular en el momento de analizarlas.</p>`);
  wireBack();
  if (location.hash.includes('ver=recordatorios')) setTimeout(() => document.getElementById('recordatorios')?.scrollIntoView({ block: 'start' }), 100);
  $view.querySelector('[data-city]').onclick = () => citySheet(() => viewSettings());
  $view.querySelector('[data-home]').onclick = () => homeSheet(() => viewSettings());
  $view.querySelectorAll('[data-rem]').forEach((b) => b.onclick = async () => { const r = await getRem(); r[b.dataset.rem] = b.classList.toggle('on'); await db.set('reminders', r); });
  $view.querySelector('#rh').onchange = async (e) => { const r = await getRem(); r.hour = e.target.value || '08:00'; await db.set('reminders', r); if (calFeed) refreshCalFeed(); };
  $view.querySelectorAll('[data-rem]').forEach((b) => b.addEventListener('click', () => calFeed && scheduleCalFeed()));
  const ics = $view.querySelector('[data-ics]');
  if (ics) ics.onclick = async () => {
    ics.setAttribute('disabled', ''); ics.textContent = 'Preparando…';
    const f = await refreshCalFeed();
    if (!f) { toast('Parece que no hay internet. Probemos en un rato.'); ics.removeAttribute('disabled'); return; }
    if (!f.n) toast('Todavía no hay riegos para el calendario');
    await viewSettings(); document.getElementById('recordatorios')?.scrollIntoView({ block: 'start' });
  };
  if (calFeed && Date.now() - (calFeed.at || 0) > 3600e3) refreshCalFeed();
  const cm = $view.querySelector('[data-cammode]');
  if (cm) cm.onclick = async () => { const on = cm.classList.toggle('on'); await db.set('camMode', on ? 'system' : 'live'); toast(on ? 'Usarás la cámara del iPhone' : 'Usarás la cámara dentro de Brote'); };
  $view.querySelector('[data-export]').onclick = async (e) => {
    const btn = e.currentTarget; btn.setAttribute('disabled', '');
    try {
      const blob = await exportAll();
      const name = `brote-copia-${new Date().toISOString().slice(0, 10)}.json`;
      const file = new File([blob], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Copia de Brote' });
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }
      await db.set('lastBackup', Date.now());
    } catch (err) { if (err.name !== 'AbortError') toast('No pude crear la copia. Probemos otra vez.'); }
    btn.removeAttribute('disabled');
  };
  const imp = $view.querySelector('#imp');
  $view.querySelector('[data-import]').onclick = () => imp.click();
  imp.onchange = async () => {
    const file = imp.files[0]; if (!file) return;
    try { const k = await importAll(file); toast(`Copia restaurada: ${plural(k, 'mata', 'matas')}`); updateBadge(); viewSettings(); }
    catch (err) { toast(err.message || 'Archivo no válido'); }
  };
  $view.querySelector('[data-wipe]').onclick = async () => {
    const conn = await isConnected();
    if (!(await confirmSheet('¿Borrar todo?', conn ? 'Se borran tus matas, fotos e historial de este celular y se desconecta de la nube. La copia en la nube se queda guardada por si la quieres recuperar.' : 'Se eliminan tus matas, fotos e historial. No se puede deshacer. Si quieres, exporta una copia antes.', 'Borrar todo', true))) return;
    if (conn) await cloudLogout();
    await wipeAll(); toast('Listo, borramos todo'); updateBadge(); location.hash = '#/';
  };
  drawCloud();
}

// ---------------- Nube ----------------
let gsiLoaded = null;
function loadGsi() {
  if (gsiLoaded) return gsiLoaded;
  gsiLoaded = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
    sc.onload = resolve; sc.onerror = () => { gsiLoaded = null; reject(new Error('No cargó Google')); };
    document.head.appendChild(sc);
  });
  return gsiLoaded;
}

async function drawCloud() {
  const box = document.getElementById('cloud-box');
  if (!box) return;
  if (DEMO) { box.innerHTML = '<p class="small" style="margin:0">En la cuenta de ejemplo la nube está apagada. En tu propia app puedes guardar tu jardín con Google o con un código.</p>'; return; }
  const cfg = await cloudConfig();
  const conn = await isConnected();
  if (!cfg.ok) { box.innerHTML = '<p class="small" style="margin:0">La nube no está disponible en este momento.</p>'; return; }
  const googleSlot = cfg.googleClientId ? '<div id="g-btn" style="min-height:44px"></div>' : '';
  if (!conn) {
    box.innerHTML = `<p class="small" style="margin:0 0 12px">Guarda tu jardín (matas, historial y fotos) en la nube. Así no lo pierdes si cambias o pierdes el celular, y lo ves en varios dispositivos. Es gratis.</p>
      <div class="stack">${googleSlot}
      <button class="btn btn-dark btn-block" data-cloud-start>${I.upload} Guardar en la nube${cfg.googleClientId ? ' sin cuenta' : ''}</button>
      <button class="btn btn-soft btn-block" data-cloud-code>${I.link} Ya tengo Brote en otro celular</button></div>`;
  } else {
    const info = (await db.setting('cloudInfo', {})) || {};
    const last = await db.setting('cloudLastSync', 0);
    box.innerHTML = `<p style="margin:0 0 4px"><b>✅ Tu jardín se guarda solo en la nube</b></p>
      <p class="small muted" style="margin:0 0 12px">${info.google ? `Cuenta de Google: ${esc(info.email)} · ` : 'Sin cuenta (recupéralo con un código de enlace) · '}${last ? `última copia ${relDays(last) === 'hoy' ? 'hoy a las ' + new Date(last).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : relDays(last)}` : 'aún sin copia'}</p>
      <div class="stack">
        <button class="btn btn-soft btn-block" data-cloud-sync>${I.turn} Sincronizar ahora</button>
        <button class="btn btn-soft btn-block" data-cloud-link>${I.link} Enlazar otro celular</button>
        ${!info.google && cfg.googleClientId ? `<p class="hint" style="margin:6px 0 0">Conecta tu cuenta de Google para recuperarlo siempre, sin códigos:</p>${googleSlot}` : ''}
        <button class="btn btn-ghost btn-block" data-cloud-out>Desconectar este celular</button>
      </div>`;
  }
  const on = (sel, fn) => { const el = box.querySelector(sel); if (el) el.onclick = fn; };
  on('[data-cloud-start]', async (e) => {
    e.currentTarget.setAttribute('disabled', ''); e.currentTarget.textContent = 'Guardando tu jardín…';
    try { await startAnonymous(); toast('☁️ ¡Listo! Tu jardín está a salvo en la nube'); } catch (err) { toast(err.message); }
    drawCloud();
  });
  on('[data-cloud-code]', () => codeSheet());
  on('[data-cloud-sync]', async (e) => {
    e.currentTarget.setAttribute('disabled', '');
    try { const r = await syncNow(); toast(r.changed ? 'Traje los cambios de la nube ☁️' : 'Todo está al día ☁️'); } catch (err) { toast(err.message); }
    drawCloud();
  });
  on('[data-cloud-link]', async () => {
    try {
      const d = await createLinkCode();
      sheet(`<h2>Enlazar otro celular</h2><p class="lead">En el otro celular abre Brote → Ajustes → <b>Ya tengo Brote en otro celular</b> y escribe este código:</p>
        <div class="link-code">${d.code.replace(/(...)(...)/, '$1 $2')}</div>
        <p class="hint center">Vence en ${d.minutes} minutos y sirve una sola vez. Los dos celulares quedarán con el mismo jardín.</p>
        <div style="height:12px"></div><button class="btn btn-dark btn-block" data-ok>Listo</button>`, (el, close) => { el.querySelector('[data-ok]').onclick = close; });
    } catch (err) { toast(err.message); }
  });
  on('[data-cloud-out]', async () => {
    if (!(await confirmSheet('¿Desconectar este celular?', 'Tus matas se quedan en este celular y la copia en la nube también; solo dejarán de sincronizarse.', 'Desconectar'))) return;
    await cloudLogout(); toast('Este celular ya no está conectado a la nube'); drawCloud();
  });
  const gb = box.querySelector('#g-btn');
  if (gb && cfg.googleClientId) {
    try {
      await loadGsi();
      google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: async (resp) => {
          try { await googleLogin(resp.credential); toast('☁️ ¡Listo! Tu jardín está a salvo con tu cuenta de Google'); router(); }
          catch (err) { toast(err.message); }
          drawCloud();
        },
      });
      google.accounts.id.renderButton(gb, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', locale: 'es', width: Math.min(340, gb.clientWidth || 320) });
    } catch (e) { gb.innerHTML = '<p class="hint">No se pudo cargar el botón de Google.</p>'; }
  }
}

function codeSheet() {
  sheet(`<h2>Recuperar mi jardín</h2><p class="lead">En el celular donde ya tienes Brote ve a Ajustes → <b>Enlazar otro celular</b> y escribe aquí el código que te muestra.</p>
    <input class="input link-input" id="lc" placeholder="ABC 123" maxlength="7" autocapitalize="characters" autocomplete="off" spellcheck="false">
    <div style="height:12px"></div><button class="btn btn-dark btn-block" data-ok>Enlazar</button>`, (el, close) => {
    const inp = el.querySelector('#lc'); setTimeout(() => inp.focus(), 250);
    el.querySelector('[data-ok]').onclick = async (e) => {
      const c = inp.value.replace(/\s/g, '');
      if (c.length < 6) { toast('El código tiene 6 letras o números'); return; }
      e.currentTarget.setAttribute('disabled', ''); e.currentTarget.textContent = 'Trayendo tu jardín…';
      try { await useLinkCode(c); close(); toast('🌱 ¡Tu jardín volvió!'); router(); }
      catch (err) { toast(err.message); e.currentTarget.removeAttribute('disabled'); e.currentTarget.textContent = 'Enlazar'; }
    };
  });
}

// ---------------- Arranque ----------------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
window.addEventListener('hashchange', router);

(async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (DEMO) {
    document.body.classList.add('is-demo');
    const bar = document.createElement('div'); bar.className = 'demo-bar';
    bar.innerHTML = `<span>👀 Cuenta de ejemplo</span><a href="./" target="_top">Salir</a>`;
    document.body.prepend(bar);
    if ((await db.setting('demoSeeded')) !== 3) {
      await wipeAll();
      $view.innerHTML = `<div class="demo-load">${mascot('happy', 'mascot big')}<h2>Preparando la cuenta de ejemplo</h2><p id="dl-t">Buscando fotos de las matas…</p><div class="dl-bar"><span id="dl-p"></span></div></div>`;
      await seedShowcase({ db, uid, savePhoto, onProgress: (f, t) => { const a = document.getElementById('dl-p'); if (a) a.style.width = Math.round(f * 100) + '%'; const b = document.getElementById('dl-t'); if (b) b.textContent = t; } });
    }
  } else askPersistence();
  // Matas antiguas: pasan al riego automático según su especie.
  if (!(await db.setting('migAutoRiego'))) {
    for (const p of await db.all('plants')) {
      if (p.waterAuto === undefined) {
        const sp = await speciesById(p.speciesId);
        if (sp) { p.waterAuto = true; await syncCare(p, sp); } else p.waterAuto = true;
        await db.put('plants', p);
      }
    }
    await db.set('migAutoRiego', true);
  }
  if (!DEMO) onLocalChange(scheduleCalFeed);
  state.prevOpen = await db.setting('lastOpen', null) || Date.now();
  db.set('lastOpen', Date.now());
  const city0 = await db.setting('city', null);
  if (city0) loadWeather(city0).then((w) => { if (w && /^#\/?$/.test(location.hash || '#/') && !document.querySelector('.sheet')) router(); updateBadge(); });
  await router();
  updateBadge();
  setTimeout(openingAlert, 500);
  const quietRoute = () => /^#\/(|agenda|guias|mata\/[^/]+)?$/.test(location.hash.split('?')[0]) || location.hash === '';
  window.addEventListener('brote-synced', () => { updateBadge(); if (quietRoute() && !document.querySelector('.sheet')) router(); });
  const autoSync = async () => { if (!DEMO && await isConnected()) syncNow().catch(() => {}); };
  setTimeout(autoSync, 1500);
  setInterval(autoSync, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { updateBadge(); openingAlert(); if (location.hash.startsWith('#/escanear') && state.scan && !state.scan.photoId) router(); } else pauseCamera(); });
})();
