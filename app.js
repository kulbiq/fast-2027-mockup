'use strict';
// Cisza WRO - mockup. All values are fictional (data.json). ?h=12.5 pins the clock for repeatable takes.

const LEVELS = [
  { max: 45, k: 'q', word: 'cicho' },
  { max: 55, k: 'm', word: 'umiarkowanie' },
  { max: 70, k: 'l', word: 'głośno' },
  { max: Infinity, k: 'x', word: 'bardzo głośno' },
];
const level = db => LEVELS.find(l => db < l.max);
const col = k => `var(--${k})`;
const $ = id => document.getElementById(id);
const urlHour = new URLSearchParams(location.search).get('h');

function hourNow() {
  const pinned = parseFloat(urlHour ?? localStorage.getItem('demoHour'));
  if (!isNaN(pinned)) return pinned;
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
}

// periodic Catmull-Rom through the 24 hourly values; the chart and the "now" value both use it
function curveAt(c, t) {
  const i = Math.floor(t), u = t - i, n = c.length;
  const p0 = c[(i - 1 + n) % n], p1 = c[i % n], p2 = c[(i + 1) % n], p3 = c[(i + 2) % n];
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
}
// small live wobble so numbers breathe like a real feed (about ±0.45 dB)
const wobble = (seed, t) => 0.3 * Math.sin(t / 5300 + seed) + 0.15 * Math.sin(t / 2100 + seed * 3.1);

let data, map, sel = null; // sel = { park, sensor? }
const sensorMarks = [], parkLayers = {}, pills = {};

fetch('data.json').then(r => r.json()).then(d => { data = d; init(); });

function liveDb(park, sensor) {
  const off = sensor ? sensor.offset : 0;
  const seed = sensor ? sensor.lat * 1e4 : park.curve[0];
  return curveAt(park.curve, hourNow()) + off + wobble(seed, Date.now());
}

async function init() {
  const all = L.latLngBounds(data.parks.flatMap(p => p.polygons.flat()));
  const limits = L.latLngBounds([51.045, 16.95], [51.145, 17.15]); // inside the self-hosted tile area (map/style.json bounds)
  map = L.map('map', {
    zoomControl: false, attributionControl: true, minZoom: 12, maxZoom: 17,
    maxBounds: limits, maxBoundsViscosity: 1, zoomSnap: 0.25, bounceAtZoomLimits: false,
  });
  map.attributionControl.setPrefix(false);
  // Positron basemap: OpenFreeMap vector tiles, self-hosted under map/ so it works offline
  // app:// requests are fetched on the main thread, so they always go through the service worker (worker fetches may not on iOS)
  maplibregl.addProtocol('app', async (params, ctl) => {
    const r = await fetch(params.url.slice(6), { signal: ctl.signal });
    if (!r.ok) throw new Error(r.status + ' ' + params.url);
    return { data: params.type === 'json' ? await r.json() : await r.arrayBuffer() };
  });
  const style = await fetch('map/style.json').then(r => r.json());
  const gl = L.maplibreGL({ style, interactive: false });
  // ponytail: plugin throttles GL to 30 fps; redraw synchronously each Leaflet frame so overlays never swim during flyTo
  gl._throttledUpdate = function () { this._update(); this._glMap?.redraw(); };
  gl.addTo(map);

  L.heatLayer(data.heat, {
    radius: 13, blur: 18, maxZoom: 17, max: 1.4, minOpacity: 0, // ponytail: leaflet.heat ignores `pane`; it draws into overlayPane, under the parks
    gradient: { 0.2: '#e0a92a', 0.5: '#ec7a2f', 0.9: '#d23c25' },
  }).addTo(map);

  for (const park of data.parks) {
    const poly = L.polygon(park.polygons.map(r => [r]), { className: 'park', interactive: true }).addTo(map);
    poly.on('click', e => { L.DomEvent.stop(e); select(park); });
    parkLayers[park.id] = poly;
    const c = poly.getBounds();
    const pill = L.marker([c.getNorth(), c.getCenter().lng], {
      icon: L.divIcon({ className: 'pill', html: '<span><i></i><b></b><em></em></span>' }),
      zIndexOffset: 1000,
    }).addTo(map).on('click', () => select(park));
    pills[park.id] = pill;
    park.sensors.forEach((s, i) => {
      const m = L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: 'sensor', html: `<span class="dot" style="--d:${(i * 0.37) % 2.6}s"></span>` }),
      }).addTo(map).on('click', () => select(park, map.getZoom() < 13.5 ? null : s)); // zoomed out, a finger on a park hits a dot: open the park
      sensorMarks.push({ m, park, s });
    });
  }
  L.marker(data.me, { icon: L.divIcon({ className: 'me', html: '<span></span>' }), interactive: false }).addTo(map);

  map.fitBounds(all, { paddingTopLeft: [60, 190], paddingBottomRight: [60, 40] });
  map.on('zoomend', zoomClass); zoomClass();
  map.on('moveend zoomend', keepPillsOnScreen);
  map.on('click', closeSheet);

  tick(); setInterval(tick, 2000);
  wireUi();
}

function zoomClass() {
  const z = map.getZoom(), el = map.getContainer();
  el.classList.toggle('z-far', z < 13.5);
  el.classList.toggle('z-near', z >= 15);
}

// refresh every number on screen from the same function
function tick() {
  for (const { m, park, s } of sensorMarks) {
    const el = m.getElement()?.firstChild; if (!el) continue;
    el.style.setProperty('--c', col(level(liveDb(park, s)).k));
    el.classList.toggle('sel', sel?.sensor === s);
  }
  for (const park of data.parks) {
    const db = liveDb(park), lv = level(db), el = pills[park.id].getElement()?.firstChild;
    if (!el) continue;
    el.style.setProperty('--c', col(lv.k));
    el.querySelector('b').textContent = park.name.replace('Park ', '');
    el.querySelector('em').textContent = `${Math.round(db)} dB`;
  }
  if (sel) renderNow();
  keepPillsOnScreen();
}

// slide a park label sideways when it would run off the screen edge; its arrow keeps pointing at the park
function keepPillsOnScreen() {
  const w = map.getSize().x;
  for (const id in pills) {
    const el = pills[id].getElement()?.firstChild; if (!el) continue;
    const x = map.latLngToContainerPoint(pills[id].getLatLng()).x, half = el.offsetWidth / 2;
    const dx = x < 0 || x > w ? 0 : Math.max(12 + half - x, Math.min(0, w - 12 - half - x)); // park off screen: leave its label alone
    el.style.setProperty('--dx', `${dx}px`);
  }
}

/* ---------- sheet ---------- */
function select(park, sensor = null) {
  showTab('map');
  endRoute();
  sel = { park, sensor };
  for (const id in parkLayers) parkLayers[id].getElement().classList.toggle('sel', id === park.id);
  $('s-over').textContent = sensor ? `Czujnik ${sensor.id} · ${sensor.label}` : `Park · ${park.sensors.length} czujników`;
  $('s-name').textContent = park.name;
  $('s-hint').textContent = park.hint;
  renderNow(); renderChart();
  const sheet = $('sheet');
  sheet.style.transform = '';
  sheet.classList.add('open');
  tick();
  map.flyToBounds(parkLayers[park.id].getBounds(), {
    paddingTopLeft: [28, 140], paddingBottomRight: [28, sheet.offsetHeight + 16], maxZoom: 16.5, duration: 1.2,
  });
}

function closeSheet() {
  if (!sel) return;
  sel = null;
  $('sheet').classList.remove('open');
  for (const id in parkLayers) parkLayers[id].getElement().classList.remove('sel');
  tick();
}

function renderNow() {
  const db = liveDb(sel.park, sel.sensor), lv = level(db);
  const el = $('s-now');
  el.style.setProperty('--c', col(lv.k));
  el.style.setProperty('--ci', `var(--${lv.k}-ink)`);
  el.innerHTML = `<i></i><span>Teraz: <span class="w">${lv.word}</span> · <span class="v">${Math.round(db)}&nbsp;dB</span></span>`;
  const dot = $('s-chart').querySelector('.now-dot');
  if (dot) { const [x, y] = pt(hourNow(), db); dot.setAttribute('cx', x); dot.setAttribute('cy', y); }
}

// chart geometry: 0-24 h across, 30-75 dB up
const X0 = 30, X1 = 332, Y0 = 112, Y1 = 22, DMIN = 30, DMAX = 80;
const pt = (h, db) => [X0 + (h / 24) * (X1 - X0), Y0 - ((Math.min(DMAX, Math.max(DMIN, db)) - DMIN) / (DMAX - DMIN)) * (Y0 - Y1)];

function renderChart() {
  const { park, sensor } = sel, off = sensor ? sensor.offset : 0;
  const f = h => curveAt(park.curve, h) + off;
  const pts = []; for (let h = 0; h <= 24; h += 0.25) pts.push(pt(h, f(h)));
  const line = 'M' + pts.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L');
  const yAt = db => pt(0, db)[1];
  const stop = (db, c) => `<stop offset="${((db - DMIN) / (DMAX - DMIN)).toFixed(3)}" stop-color="${c}"/>`;
  const grad = stop(44, '#4f9a62') + stop(47, '#e0a92a') + stop(54, '#e0a92a') + stop(57, '#ec7a2f') + stop(68, '#ec7a2f') + stop(71, '#d23c25');
  const bands = park.quiet.map(([a, b]) => { const xa = pt(a, 0)[0], xb = pt(b, 0)[0]; return `<rect x="${xa}" y="${Y1}" width="${xb - xa}" height="${Y0 - Y1}" rx="6" fill="#e2efe4" stroke="none"/>`; }).join('');
  const grid = [40, 50, 60, 70].map(v => `<path d="M${X0} ${yAt(v)}H${X1}" stroke="#dfe7e3" stroke-width="1"/><text x="${X0 - 6}" y="${yAt(v) + 4}" text-anchor="end">${v}</text>`).join('');
  const xs = [0, 6, 12, 18, 24].map(h => `<text x="${pt(h, 0)[0]}" y="${Y0 + 20}" text-anchor="middle">${h}:00</text>`).join('');
  const nh = hourNow(), [nx, ny] = pt(nh, liveDb(park, sensor));
  $('s-chart').innerHTML = `
    <defs><linearGradient id="lg" gradientUnits="userSpaceOnUse" x1="0" y1="${Y0}" x2="0" y2="${Y1}">${grad}</linearGradient>
</defs>
    ${bands}${grid}
    <path d="${line}L${X1} ${Y0}L${X0} ${Y0}Z" fill="#16302a" fill-opacity=".05" stroke="none"/>
    <path d="${line}" stroke="url(#lg)" stroke-width="3" fill="none"/>
    <path d="M${nx} ${Y1}V${Y0}" stroke="#16302a" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="3 4"/>
    <text class="now-l" x="${Math.min(Math.max(nx, X0 + 18), X1 - 18)}" y="${Y1 - 8}" text-anchor="middle">teraz</text>
    ${xs}
    <g class="scrub" style="display:none"><path stroke="#16302a" stroke-width="1"/><circle r="5" fill="#fff" stroke="#16302a" stroke-width="2"/></g>
    <circle class="now-dot" cx="${nx}" cy="${ny}" r="7" fill="${getComputedStyle(document.body).getPropertyValue('--' + level(liveDb(park, sensor)).k)}" stroke="#fff" stroke-width="3"/>`;
  $('s-scrub').textContent = '';
}

// finger scrub on the chart: shows the typical level at any hour
function wireChart() {
  const svg = $('s-chart');
  const move = e => {
    if (!sel) return;
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 340;
    const h = Math.max(0, Math.min(24, ((x - X0) / (X1 - X0)) * 24));
    const db = curveAt(sel.park.curve, h) + (sel.sensor ? sel.sensor.offset : 0);
    const [px, py] = pt(h, db), g = svg.querySelector('.scrub');
    g.style.display = '';
    g.firstElementChild.setAttribute('d', `M${px} ${Y1}V${Y0}`);
    g.lastElementChild.setAttribute('cx', px); g.lastElementChild.setAttribute('cy', py);
    const hh = Math.floor(h) % 24, mm = h % 1 >= 0.5 ? '30' : '00';
    $('s-scrub').textContent = `${hh}:${mm} · ${Math.round(db)} dB`;
  };
  const end = () => { const g = svg.querySelector('.scrub'); if (g) g.style.display = 'none'; $('s-scrub').textContent = ''; };
  svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); move(e); });
  svg.addEventListener('pointermove', e => { if (svg.hasPointerCapture(e.pointerId)) move(e); });
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
}

// drag the sheet down to dismiss
function wireSheetDrag() {
  const sheet = $('sheet'), grab = $('grab');
  let y0 = null, dy = 0;
  const down = e => { y0 = e.clientY; dy = 0; sheet.classList.add('drag'); grab.setPointerCapture(e.pointerId); };
  grab.addEventListener('pointerdown', down);
  grab.addEventListener('pointermove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
  });
  const up = () => {
    if (y0 === null) return;
    y0 = null; sheet.classList.remove('drag'); sheet.style.transform = '';
    if (dy > 80) closeSheet();
  };
  grab.addEventListener('pointerup', up);
  grab.addEventListener('pointercancel', up);
}

/* ---------- route ---------- */
let routeLayer = null;
function startRoute() {
  const park = sel.park, r = data.routes[park.id];
  closeSheet();
  routeLayer = L.layerGroup([
    L.polyline(r.line, { className: 'route-casing', interactive: false }),
    L.polyline(r.line, { className: 'route-line', interactive: false }),
  ]).addTo(map);
  $('r-time').textContent = `${r.minutes} min pieszo`;
  $('r-to').textContent = `${(r.meters / 1000).toFixed(1).replace('.', ',')} km · ${park.name}`;
  $('route').classList.add('open');
  map.flyToBounds(L.latLngBounds(r.line).extend(parkLayers[park.id].getBounds()), {
    paddingTopLeft: [40, 160], paddingBottomRight: [40, 140], maxZoom: 16.5, duration: 1.1,
  });
}
function endRoute() {
  if (routeLayer) { routeLayer.remove(); routeLayer = null; }
  $('route').classList.remove('open');
}

/* ---------- tabs ---------- */
function showTab(t) {
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === t);
  $('p-quiet').classList.toggle('on', t === 'quiet');
  $('p-about').classList.toggle('on', t === 'about');
  if (t === 'quiet') renderQuiet();
}

function renderQuiet() {
  const parks = data.parks.map(p => ({ p, db: liveDb(p) })).sort((a, b) => a.db - b.db);
  $('q-parks').innerHTML = parks.map(({ p, db }) => {
    const lv = level(db);
    return `<button class="row" data-park="${p.id}" style="--c:${col(lv.k)}"><i></i><div><b>${p.name}</b><small>${lv.word}</small></div><strong>${Math.round(db)}<em> dB</em></strong></button>`;
  }).join('');
  const spots = data.parks.flatMap(p => p.sensors.map(s => ({ p, s, db: liveDb(p, s) }))).sort((a, b) => a.db - b.db).slice(0, 5);
  $('q-spots').innerHTML = spots.map(({ p, s, db }) => {
    const lv = level(db);
    return `<button class="row" data-park="${p.id}" data-sensor="${s.id}" style="--c:${col(lv.k)}"><i></i><div><b>${s.label[0].toUpperCase() + s.label.slice(1)}</b><small>${p.name}</small></div><strong>${Math.round(db)}<em> dB</em></strong></button>`;
  }).join('');
}

function wireUi() {
  for (const b of $('tabs').children) b.addEventListener('click', () => { showTab(b.dataset.tab); if (b.dataset.tab !== 'map') closeSheet(); });
  $('search').addEventListener('click', () => { closeSheet(); showTab('quiet'); });
  $('p-quiet').addEventListener('click', e => {
    const b = e.target.closest('.row'); if (!b) return;
    const park = data.parks.find(p => p.id === b.dataset.park);
    select(park, park.sensors.find(s => s.id === b.dataset.sensor) || null);
  });
  $('s-go').addEventListener('click', startRoute);
  const dh = $('demo-hour');
  dh.value = localStorage.getItem('demoHour') ?? '';
  dh.addEventListener('change', () => { dh.value ? localStorage.setItem('demoHour', dh.value) : localStorage.removeItem('demoHour'); tick(); });
  $('r-end').addEventListener('click', endRoute);
  wireChart(); wireSheetDrag();
}

/* ---------- offline ---------- */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
document.addEventListener('gesturestart', e => e.preventDefault()); // iOS page pinch-zoom
document.addEventListener('dblclick', e => { if (!e.target.closest('#map')) e.preventDefault(); });

// tell the crew when everything (app + map) is stored for offline use
async function offlineStatus() {
  const label = $('offline');
  if (!('serviceWorker' in navigator)) { label.textContent = 'Tryb offline: niedostępny w tej przeglądarce'; return; }
  label.textContent = 'Tryb offline: zapisywanie mapy…';
  await navigator.serviceWorker.ready; // active worker = install finished = everything cached
  label.textContent = 'Tryb offline: gotowe, aplikacja i mapa zapisane';
}
offlineStatus();
