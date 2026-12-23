// Almacenamiento local en el celular (IndexedDB). Nada sale del dispositivo salvo las fotos
// que tú mandas a analizar con tu propia clave de Gemini.
// La cuenta de ejemplo (?demo) usa otra base de datos: nunca toca el jardín real.
export const DEMO = (() => { try { return new URLSearchParams(location.search).has('demo'); } catch { return false; } })();
const DB_NAME = DEMO ? 'brote-demo' : 'brote';
const DB_VERSION = 4;
const STORES = ['plants', 'species', 'events', 'photos', 'settings', 'tombstones', 'sightings', 'cuttings'];
// Lo que viaja a la nube. De los ajustes solo algunos.
export const SYNC_STORES = ['plants', 'species', 'events', 'settings', 'photos', 'sightings', 'cuttings'];
export const SYNC_SETTINGS = ['favorites', 'profile', 'city', 'reminders', 'achSeen', 'trip', 'albumShare'];
const listeners = new Set();
export function onLocalChange(fn) { listeners.add(fn); }
const changed = () => listeners.forEach((fn) => { try { fn(); } catch (e) { /* */ } });
const syncable = (name, value) => SYNC_STORES.includes(name) && (name !== 'settings' || SYNC_SETTINGS.includes(value?.key ?? value));

let dbPromise;
function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('plants')) db.createObjectStore('plants', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('species')) db.createObjectStore('species', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('events')) {
        const ev = db.createObjectStore('events', { keyPath: 'id' });
        ev.createIndex('plantId', 'plantId');
      }
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('tombstones')) db.createObjectStore('tombstones', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('sightings')) db.createObjectStore('sightings', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('cuttings')) db.createObjectStore('cuttings', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export const db = {
  async all(name) { return wrap((await store(name)).getAll()); },
  async get(name, id) { return wrap((await store(name)).get(id)); },
  async put(name, value) {
    if (syncable(name, value)) { value._u = Date.now(); }
    await wrap((await store(name, 'readwrite')).put(value));
    if (syncable(name, value)) changed();
    return value;
  },
  async del(name, id) {
    await wrap((await store(name, 'readwrite')).delete(id));
    if (syncable(name, id)) {
      await wrap((await store('tombstones', 'readwrite')).put({ key: name + ':' + id, store: name, id, _u: Date.now() }));
      changed();
    }
  },
  // Cambios que vienen de la nube: se guardan sin marcarlos como nuevos.
  async putRemote(name, value) { return wrap((await store(name, 'readwrite')).put(value)); },
  async delRemote(name, id) { return wrap((await store(name, 'readwrite')).delete(id)); },
  async clear(name) { return wrap((await store(name, 'readwrite')).clear()); },
  async eventsFor(plantId) {
    const s = await store('events');
    const list = await wrap(s.index('plantId').getAll(plantId));
    return list.sort((a, b) => b.date - a.date);
  },
  async setting(key, fallback = null) {
    const row = await this.get('settings', key);
    return row ? row.value : fallback;
  },
  async set(key, value) { return this.put('settings', { key, value }); },
  stores: STORES,
};

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Pide al navegador que no borre los datos si el celular se queda sin espacio.
export async function askPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = await navigator.storage.persisted();
      if (!already) await navigator.storage.persist();
    }
  } catch (e) { /* no pasa nada */ }
}

// ---------- Fotos ----------
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la foto')); };
    img.src = url;
  });
}

function resize(img, max, quality) {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

export async function savePhoto(file) {
  const img = await loadImage(file);
  const blob = await resize(img, 1280, 0.82);
  const thumb = await resize(img, 420, 0.78);
  const id = uid();
  await db.put('photos', { id, blob, thumb, date: Date.now() });
  return id;
}

const urlCache = new Map();
export async function photoURL(id, full = false) {
  if (!id) return null;
  const key = id + (full ? ':f' : ':t');
  if (urlCache.has(key)) return urlCache.get(key);
  const p = await db.get('photos', id);
  if (!p) return null;
  const url = URL.createObjectURL(full ? p.blob : p.thumb);
  urlCache.set(key, url);
  return url;
}

// Para analizar se manda una versión más liviana (1024 px): sube más rápido y la IA ve lo mismo.
export async function photoBase64(id, max = 1024) {
  const p = await db.get('photos', id);
  try {
    const img = await loadImage(p.blob);
    if (Math.max(img.naturalWidth, img.naturalHeight) > max) return blobToBase64(await resize(img, max, 0.8));
  } catch (e) { /* usa la original */ }
  return blobToBase64(p.blob);
}

export function blobToBase64(blob) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.readAsDataURL(blob);
  });
}

export function base64ToBlob(b64, type = 'image/jpeg') {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}

// ---------- Copia de seguridad ----------
export async function exportAll() {
  const out = { app: 'brote', version: 1, date: new Date().toISOString() };
  for (const s of ['plants', 'species', 'events', 'settings', 'sightings', 'cuttings']) out[s] = await db.all(s);
  out.settings = out.settings.filter((r) => r.key !== 'apiKey'); // la clave no viaja en la copia
  const photos = await db.all('photos');
  out.photos = [];
  for (const p of photos) {
    out.photos.push({ id: p.id, date: p.date, blob: await blobToBase64(p.blob), thumb: await blobToBase64(p.thumb) });
  }
  return new Blob([JSON.stringify(out)], { type: 'application/json' });
}

export async function importAll(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'brote') throw new Error('Este archivo no es una copia de Brote.');
  for (const s of ['plants', 'species', 'events', 'sightings', 'cuttings']) for (const row of data[s] || []) await db.put(s, row);
  for (const row of data.settings || []) if (row.key !== 'apiKey') await db.put('settings', row);
  for (const p of data.photos || []) {
    await db.put('photos', { id: p.id, date: p.date, blob: base64ToBlob(p.blob), thumb: base64ToBlob(p.thumb) });
  }
  return (data.plants || []).length;
}

export async function wipeAll() {
  for (const s of STORES) await db.clear(s);
}
