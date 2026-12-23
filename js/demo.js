// Cuenta de ejemplo para mostrar Brote: se abre con ?demo y usa su propia base de datos,
// así nunca toca el jardín real de nadie.
const DAY = 864e5;

async function commonsPhotos(query, n = 3) {
  try {
    const u = 'https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&generator=search&gsrnamespace=6&gsrlimit=12'
      + `&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&prop=imageinfo&iiprop=url|mime&iiurlwidth=720`;
    const d = await (await fetch(u, { signal: AbortSignal.timeout(9000) })).json();
    const pages = Object.values(d.query?.pages || {}).sort((a, b) => a.index - b.index);
    return pages.map((p) => p.imageinfo?.[0]).filter((i) => i && i.mime === 'image/jpeg' && i.thumburl).slice(0, n).map((i) => i.thumburl);
  } catch { return []; }
}
async function wikiThumb(latin) {
  try {
    const d = await (await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(latin.replace(/ /g, '_'))}`, { signal: AbortSignal.timeout(8000) })).json();
    const src = d.originalimage?.source || d.thumbnail?.source;
    return src ? [src.replace(/\/\d+px-/, '/640px-')] : [];
  } catch { return []; }
}
async function fetchBlob(url) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(12000) }); if (!r.ok) return null; const b = await r.blob(); return b.size > 2000 ? b : null; } catch { return null; }
}

export async function seedShowcase({ db, uid, savePhoto, onProgress = () => {} }) {
  const now = Date.now();
  const day = (n) => now - n * DAY;
  const photosFor = async (latin, n) => {
    // La foto principal (la más reciente) es la de Wikipedia, que suele mostrar la mata completa.
    const main = await wikiThumb(latin);
    const extra = n > 1 || !main.length ? await commonsPhotos(`${latin} plant leaves`, main.length ? n - 1 : n) : [];
    const urls = [...extra.filter((u) => !main.includes(u)), ...main];
    const ids = [];
    for (const u of urls) { const b = await fetchBlob(u); if (b) ids.push(await savePhoto(b)); }
    return ids;
  };
  const ev = (plantId, type, date, extra = {}) => db.put('events', { id: uid(), plantId, type, date, ...extra });

  const monthsAgo = (m) => { const d = new Date(); d.setMonth(d.getMonth() - m); d.setHours(10, 0, 0, 0); return d.getTime(); };
  const plants = [
    { key: 'mona', name: 'Mona', speciesId: 'monstera-deliciosa', latin: 'Monstera deliciosa', location: 'Sala', place: 'interior', light: 2, created: day(210), water: 8, lastWatered: day(3), feed: 30, lastFed: day(12), photos: 4 },
    { key: 'lulu', name: 'Lulú', speciesId: 'epipremnum-aureum', latin: 'Epipremnum aureum', location: 'Estudio', place: 'interior', light: 1, created: monthsAgo(5), water: 7, lastWatered: day(7), feed: 30, lastFed: day(25), photos: 2 },
    { key: 'orqui', name: 'Orqui', speciesId: 'phalaenopsis-amabilis', latin: 'Phalaenopsis', location: 'Habitación', place: 'interior', light: 2, created: day(95), water: 7, lastWatered: day(2), feed: 21, lastFed: day(8), photos: 2 },
    { key: 'sabi', name: 'Sabi', speciesId: 'aloe-vera', latin: 'Aloe vera', location: 'Balcón', place: 'balcon', rain: 'si', light: 3, created: day(380), water: 21, lastWatered: day(9), feed: 60, lastFed: day(30), photos: 1 },
    { key: 'rayas', name: 'Rayas', speciesId: 'dracaena-trifasciata', latin: 'Dracaena trifasciata', location: 'Habitación', place: 'interior', light: 1, created: day(60), water: 14, lastWatered: day(5), feed: 60, lastFed: day(40), photos: 1 },
    { key: 'cala', name: 'Cala', speciesId: 'goeppertia-orbifolia', latin: 'Goeppertia orbifolia', location: 'Estudio', place: 'interior', light: 1, created: day(45), water: 5, lastWatered: day(1), feed: 30, lastFed: day(15), photos: 2 },
    { key: 'heli', name: 'Helechito', speciesId: 'nephrolepis-exaltata', latin: 'Nephrolepis exaltata', location: 'Balcón', place: 'balcon', rain: 'no', light: 2, created: day(120), water: 4, lastWatered: day(4), feed: 30, lastFed: day(20), photos: 1 },
  ];
  const ids = {};
  let step = 0; const total = plants.length + 5;
  for (const d of plants) {
    onProgress(++step / total, `Preparando a ${d.name}…`);
    const ph = await photosFor(d.latin, d.photos);
    const p = { id: uid(), name: d.name, speciesId: d.speciesId, location: d.location, place: d.place, rain: d.rain, drainage: 'si', pot: d.key === 'sabi' ? 'barro' : 'plastico', fav: d.key === 'mona' || d.key === 'orqui', light: d.light, waterEvery: d.water, feedEvery: d.feed, lastWatered: d.lastWatered, lastFed: d.lastFed, created: d.created, notes: '', photoId: ph[ph.length - 1] || null };
    ids[d.key] = p.id;
    await db.put('plants', p);
    await ev(p.id, 'created', d.created);
    // Historial de riegos de las últimas semanas
    for (let t = d.lastWatered; t > Math.max(d.created, day(60)); t -= d.water * DAY) await ev(p.id, 'water', t);
    await ev(p.id, 'feed', d.lastFed);
    // Fotos de progreso repartidas en el tiempo
    for (let i = 0; i < ph.length; i++) await ev(p.id, 'photo', ph.length === 1 ? day(6) : d.created + 2 * DAY + (i / (ph.length - 1)) * (now - d.created - 8 * DAY), { photoId: ph[i] });
    d.ph = ph; d.id = p.id;
  }
  const P = Object.fromEntries(plants.map((d) => [d.key, d]));

  // Mona: la estrella del diario de crecimiento
  for (const [n, v] of [[200, 28], [140, 33], [80, 38], [20, 42]]) await ev(ids.mona, 'height', day(n), { value: v, note: `Mide ${v} cm.` });
  for (const n of [170, 120, 75, 30, 1]) await ev(ids.mona, 'leaf', day(n), { note: 'Hoja nueva contigo.' });
  await ev(ids.mona, 'scan', day(60), { photoId: P.mona.ph[1] || null, data: { status: 'Necesita atención', diagnosisConfidence: 'alta', commonName: 'Monstera', latin: 'Monstera deliciosa', idSource: 'Pl@ntNet', idScore: 94, summary: 'Una hoja de abajo está amarilla y el resto se ve firme y brillante.', findings: [{ issue: 'Hoja vieja amarilla', evidence: 'Amarillea desde el borde, sin manchas', action: 'Pódala desde la base y deja secar la tierra antes de regar', box: [560, 80, 900, 420] }], nextSteps: ['Poda la hoja amarilla con tijeras limpias.', 'Espera a que se seque el primer cuarto de la tierra antes de regar.'] } });
  await ev(ids.mona, 'scan', day(6), { photoId: P.mona.ph[P.mona.ph.length - 1] || null, data: { status: 'Sana', diagnosisConfidence: 'alta', commonName: 'Monstera', latin: 'Monstera deliciosa', idSource: 'Pl@ntNet', idScore: 97, trend: 'mejor', summary: 'Hojas firmes, verde intenso y una hoja nueva abriéndose. Se recuperó muy bien.', findings: [], nextSteps: ['Sigue regando cuando el primer cuarto de la tierra esté seco.', 'Gírala un poco cada semana para que crezca pareja.'] } });
  const mona = await db.get('plants', ids.mona);
  mona.chat = [
    { role: 'me', text: '¿Por qué a Mona le salen hojas sin agujeros?' },
    { role: 'bot', text: 'Es normal en hojas jóvenes o con poca luz. Mona está a buena distancia de la ventana; si la acercas un poco más (sin sol directo), las próximas hojas saldrán con más **cortes**.' },
    { role: 'me', text: '¿Ya se recuperó de la hoja amarilla?' },
    { role: 'bot', text: 'Sí. En el diagnóstico de hace 2 meses tenía una hoja vieja amarilla; en el último está **sana** y con una hoja nueva. Vas muy bien 🌿' },
  ];
  await db.put('plants', mona);

  // Mi vivero: los hijitos de Mona
  const kid = (name, method, ago, status, destiny, hist = []) => db.put('cuttings', { id: uid(), parentId: ids.mona, speciesId: 'monstera-deliciosa', name, method, start: day(ago), status, destiny, history: hist, lastCheck: day(Math.min(ago, 3)) });
  await kid('Monita', 'agua', 18, 'raices', 'Me la quedo');
  await kid('Mona Jr.', 'tierra', 70, 'plantado', '');
  await kid('Monstruita', 'agua', 110, 'regalado', 'Regalo para mi mamá', [{ status: 'regalado', date: day(40) }]);
  await kid('Lunita', 'agua', 95, 'regalado', 'Para Caro, por su cumpleaños', [{ status: 'regalado', date: day(25) }]);
  // Tareas de la agenda
  const r0 = await db.get('plants', ids.rayas); r0.todos = [{ id: uid(), kind: 'trasplante', date: day(-3), note: 'Pasarla a una maceta un poco más grande', done: null }]; await db.put('plants', r0);
  const m0 = await db.get('plants', ids.mona); m0.todos = [{ id: uid(), kind: 'poda', date: day(-6), note: 'Quitar la hoja de abajo que está vieja', done: null }]; await db.put('plants', m0);
  await ev(ids.heli, 'check', day(1), { note: 'La tierra seguía húmeda.' });
  // Orqui floreció
  await ev(ids.orqui, 'flower', day(10), { note: '¡Su primera flor contigo!' });
  await ev(ids.orqui, 'leaf', day(40), { note: 'Hoja nueva contigo.' });
  // Lulú y Sabi
  await ev(ids.lulu, 'leaf', day(20), { note: 'Ya van 2 hojas nuevas contigo.' });
  await ev(ids.lulu, 'leaf', day(55), { note: 'Su primera hoja nueva contigo.' });
  await ev(ids.sabi, 'note', day(100), { note: 'Le salió un hijuelo. Lo pasé a otra maceta.' });

  // Cala: plan de recuperación en curso
  await ev(ids.cala, 'scan', day(4), { photoId: P.cala.ph[0] || null, data: { status: 'Necesita atención', diagnosisConfidence: 'media', commonName: 'Calathea orbifolia', latin: 'Goeppertia orbifolia', idSource: 'Pl@ntNet', idScore: 88, summary: 'Varias hojas tienen las puntas secas y marrones; el resto se ve firme.', findings: [{ issue: 'Puntas secas', evidence: 'Bordes marrones y crujientes', action: 'Sube la humedad: agrúpala con otras matas o pon un plato con piedras y agua', box: [120, 520, 420, 900] }], nextSteps: ['Riega con agua reposada o de lluvia.', 'Aléjala del aire seco y sube la humedad.'] } });
  const cala = await db.get('plants', ids.cala);
  cala.recovery = { start: day(4), symptoms: ['puntas'], done: false, steps: [{ d: 1, t: 'Revisión inicial', done: day(4) }, { d: 3, t: 'Comprobar su evolución', done: day(2) }, { d: 7, t: 'Tomar una nueva foto', done: null }, { d: 14, t: 'Comparar resultados', done: null }] };
  await db.put('plants', cala);
  await ev(ids.cala, 'note', day(4), { note: 'Empezó plan de recuperación: puntas secas.' });

  // Álbum de exploración
  const finds = [
    ['Frailejón', 'Espeletia grandiflora', 'Páramo de Sumapaz', 'Cubierto de neblina, junto a la laguna.', 75, 'Asteraceae', [4.28, -74.2, 'Sumapaz', 'Bogotá D.C.']],
    ['Palma de cera', 'Ceroxylon quindiuense', 'Valle de Cocora', 'Altísimas. El árbol nacional.', 48, 'Arecaceae', [4.64, -75.49, 'Salento', 'Quindío']],
    ['Heliconia', 'Heliconia rostrata', 'Minca, Sierra Nevada', 'Colgaba sobre el camino a la cascada.', 30, 'Heliconiaceae', [11.14, -74.12, 'Minca', 'Magdalena']],
    ['Orquídea de mayo', 'Cattleya trianae', 'Jardín Botánico de Bogotá', 'La flor nacional, en el invernadero.', 14, 'Orchidaceae', [4.67, -74.1, 'Bogotá', 'Bogotá D.C.']],
    ['Siete cueros', 'Tibouchina lepidota', 'Sendero La Vieja, Bogotá', 'Flores moradas por todo el sendero.', 3, 'Melastomataceae', [4.64, -74.05, 'Bogotá', 'Bogotá D.C.']],
  ];
  for (const [name, latin, place, note, ago, family, g] of finds) {
    onProgress(++step / total, `Guardando hallazgos: ${name}…`);
    const ph = await photosFor(latin, 1);
    if (!ph.length) continue;
    await db.put('sightings', { id: uid(), photoId: ph[0], date: day(ago), place, note, commonName: name, latin, family, geo: { lat: g[0], lon: g[1], city: g[2], admin: g[3], country: 'Colombia' }, geoTried: true, score: 70 + Math.round(Math.random() * 25) });
  }

  // Hogar, ciudad, recordatorios y lista de deseos
  await db.set('profile', { dogs: true, cats: false, kids: false, time: 'medio', exp: 'algo' });
  await db.set('city', { name: 'Bogotá', admin: 'Bogotá D.C.', country: 'Colombia', lat: 4.61, lon: -74.08 });
  await db.set('reminders', { open: true, water: true, feed: true, sos: true, weather: true, hour: '08:00' });
  await db.set('favorites', ['ficus-lyrata', 'anthurium-andraeanum', 'chamaedorea-elegans']);
  await db.set('achSeen', ['first', 'month', 'five', 'flower', 'hunter', 'year']);
  await db.set('lastOpen', now);
  await db.set('demoSeeded', 3);
}
