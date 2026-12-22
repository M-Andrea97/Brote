// Jardín en la nube: copia automática y sincronización entre dispositivos.
import { db, SYNC_STORES, SYNC_SETTINGS, blobToBase64, base64ToBlob, onLocalChange } from './db.js';

const RECORD_STORES = SYNC_STORES.filter((s) => s !== 'photos');
let timer = null;
let running = null;
let config = null;

export async function cloudConfig() {
  if (config) return config;
  try { config = await fetch('api/cloud', { cache: 'no-store' }).then((r) => r.json()); } catch (e) { config = { ok: false }; }
  return config;
}

export const cloudToken = () => db.setting('cloudToken', '');
export const isConnected = async () => !!(await cloudToken());

async function call(action, payload = {}) {
  const token = await cloudToken();
  if (!navigator.onLine) throw new Error('Sin internet.');
  const res = await fetch('api/cloud', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ action, ...payload }),
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* */ }
  if (res.status === 401 && token && action !== 'google') {
    await forget();
    throw new Error(data.error || 'Tu sesión venció. Vuelve a conectar la nube.');
  }
  if (!res.ok) throw new Error(data.error || 'No se pudo conectar con la nube.');
  return data;
}

async function connect(data) {
  await db.set('cloudToken', data.token);
  await db.set('cloudInfo', data.info || {});
  await db.set('cloudRev', 0);
  await db.set('cloudPushAt', 0); // la primera vez sube todo
  await syncNow();
  return data.info;
}

async function forget() {
  for (const k of ['cloudToken', 'cloudInfo', 'cloudRev', 'cloudPushAt', 'cloudLastSync']) await db.set(k, null);
}

export async function startAnonymous() { return connect(await call('start')); }
export async function useLinkCode(code) { return connect(await call('link-use', { code })); }
export async function googleLogin(credential) { return connect(await call('google', { credential })); }
export async function createLinkCode() { return call('link-create'); }
export async function refreshInfo() { const d = await call('me'); await db.set('cloudInfo', d.info); return d.info; }
export async function logout() { try { await call('logout'); } catch (e) { /* igual se desconecta */ } await forget(); }

export function scheduleSync(delay = 4000) {
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow().catch(() => {}); }, delay);
}

export async function syncNow() {
  if (running) return running;
  running = (async () => {
    if (!(await cloudToken()) || !navigator.onLine) return { changed: false };
    const startedAt = Date.now();
    const lastPush = (await db.setting('cloudPushAt', 0)) || 0;

    // 1) Subir lo que cambió en este celular.
    const records = [];
    for (const s of RECORD_STORES) {
      for (const row of await db.all(s)) {
        if (s === 'settings' && !SYNC_SETTINGS.includes(row.key)) continue;
        if ((row._u || 1) > lastPush) {
          const id = s === 'settings' ? row.key : row.id;
          const { _u, ...data } = row;
          records.push({ store: s, id, data, updated: _u || startedAt, deleted: false });
        }
      }
    }
    const tombs = (await db.all('tombstones')).filter((t) => t._u > lastPush);
    for (const t of tombs) if (t.store !== 'photos') records.push({ store: t.store, id: t.id, updated: t._u, deleted: true });
    for (let i = 0; i < records.length; i += 300) await call('push', { records: records.slice(i, i + 300) });

    const photos = (await db.all('photos')).filter((p) => (p._u || p.date || 1) > lastPush);
    const photoTombs = tombs.filter((t) => t.store === 'photos');
    let batch = [];
    const flush = async () => { if (batch.length) { await call('push', { photos: batch }); batch = []; } };
    for (const p of photos) {
      batch.push({ id: p.id, updated: p._u || p.date || startedAt, full: await blobToBase64(p.blob), thumb: await blobToBase64(p.thumb) });
      if (batch.length >= 3) await flush();
    }
    for (const t of photoTombs) { batch.push({ id: t.id, updated: t._u, deleted: true }); if (batch.length >= 3) await flush(); }
    await flush();
    await db.set('cloudPushAt', startedAt);

    // 2) Bajar lo que cambió en otros celulares.
    let changed = false;
    let rev = (await db.setting('cloudRev', 0)) || 0;
    for (let round = 0; round < 10; round++) {
      const d = await call('pull', { since: rev });
      for (const r of d.records) {
        const key = r.store === 'settings' ? r.id : r.id;
        const local = await db.get(r.store, key);
        if (local && (local._u || 0) > r.updated) continue; // lo de aquí es más nuevo
        if (r.deleted) { if (local) { await db.delRemote(r.store, key); changed = true; } continue; }
        if (local && local._u === r.updated) continue;
        await db.putRemote(r.store, { ...r.data, _u: r.updated });
        changed = true;
      }
      const missing = [];
      for (const p of d.photos) {
        const local = await db.get('photos', p.id);
        if (p.deleted) { if (local) { await db.delRemote('photos', p.id); changed = true; } continue; }
        if (!local) missing.push(p.id);
      }
      for (let i = 0; i < missing.length; i += 6) {
        const got = await call('photo', { ids: missing.slice(i, i + 6) });
        for (const p of got.photos) {
          await db.putRemote('photos', { id: p.id, blob: base64ToBlob(p.full), thumb: base64ToBlob(p.thumb), date: p.updated, _u: p.updated });
          changed = true;
        }
      }
      rev = d.rev;
      if (!d.more) break;
    }
    await db.set('cloudRev', rev);
    await db.set('cloudLastSync', Date.now());
    if (changed) window.dispatchEvent(new CustomEvent('brote-synced'));
    return { changed };
  })();
  try { return await running; } finally { running = null; }
}

// Copia automática: cada cambio se sube a los pocos segundos.
onLocalChange(() => { cloudToken().then((t) => { if (t) scheduleSync(4000); }); });
