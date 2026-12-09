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

let data, map, limits, meMarker, meReal = false, tripOn = false, sel = null; // sel = { park, sensor? }; meReal: the dot is the phone's own position
const sensorMarks = [], parkLayers = {}, pills = {};

fetch('data.json').then(r => r.json()).then(d => { data = d; init(); });

function liveDb(park, sensor) {
  const off = sensor ? sensor.offset : 0;
  const seed = sensor ? sensor.lat * 1e4 : park.curve[0];
  return curveAt(park.curve, hourNow()) + off + wobble(seed, Date.now());
}

async function init() {
  const all = L.latLngBounds(data.parks.flatMap(p => p.polygons.flat()));
  limits = L.latLngBounds([51.045, 16.95], [51.145, 17.15]); // inside the self-hosted tile area (map/style.json bounds)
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
  meMarker = L.marker(data.me, { icon: L.divIcon({ className: 'me', html: '<span></span>' }), interactive: false }).addTo(map); // demo point until the phone shares its position

  map.fitBounds(all, { paddingTopLeft: [60, 190], paddingBottomRight: [60, 40] });
  // street noise as a GL heatmap: drawn in the same frame as the basemap, radius in metres (doubles per zoom level), so it scales with pinch zoom
  const glMap = gl.getMaplibreMap(); // exists once the Leaflet map has a view
  glMap.once('load', () => {
    glMap.addSource('noise', { type: 'geojson', data: { type: 'FeatureCollection', features: data.heat.map(([lat, lng, w]) => ({ type: 'Feature', properties: { w }, geometry: { type: 'Point', coordinates: [lng, lat] } })) } });
    glMap.addLayer({ id: 'noise', type: 'heatmap', source: 'noise', paint: { // GL zoom = Leaflet zoom - 1 (512 px tiles)
      'heatmap-weight': ['get', 'w'],
      'heatmap-radius': ['interpolate', ['exponential', 2], ['zoom'], 11, 2.4, 16, 77],
      'heatmap-intensity': 0.3,
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(224,169,42,0)', 0.25, 'rgba(224,169,42,.55)', 0.55, '#ec7a2f', 0.9, '#d23c25'],
      'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 12.3, 0, 13, 0.45], // hidden zoomed out, where it would be a smear
    } }, 'waterway_line_label'); // under the street names
  });
  map.on('zoomend', zoomClass); zoomClass();
  map.on('moveend zoomend', keepPillsOnScreen);
  map.on('click', closeSheet);

  tick(); setInterval(tick, 2000);
  wireUi();
  autoLocate();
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

// slide a park label sideways when it would run off the screen edge (its arrow keeps pointing at the park),
// and hide a label that would cover an earlier one in data.json (zoomed out, the garden sits on top of Słowackiego)
function keepPillsOnScreen() {
  const w = map.getSize().x, shown = [];
  for (const id in pills) {
    const el = pills[id].getElement()?.firstChild; if (!el) continue;
    const { x, y } = map.latLngToContainerPoint(pills[id].getLatLng()), pw = el.offsetWidth, half = pw / 2;
    const off = x < 0 || x > w; // park off screen: hide its label rather than leave a sliver at the edge
    const dx = off ? 0 : Math.max(12 + half - x, Math.min(0, w - 12 - half - x));
    el.style.setProperty('--dx', `${dx}px`);
    const r = { l: x + dx - half - 4, r: x + dx + half + 4, t: y - el.offsetHeight, b: y + 5 }; // label box plus its arrow
    const hit = off || shown.some(o => r.l < o.r && o.l < r.r && r.t < o.b && o.t < r.b);
    pills[id].getElement().classList.toggle('hid', hit);
    if (!hit) shown.push(r);
  }
}

/* ---------- sheet ---------- */
function select(park, sensor = null) {
  showTab('map');
  endRoute(); endTrip();
  sel = { park, sensor };
  for (const id in parkLayers) parkLayers[id].getElement().classList.toggle('sel', id === park.id);
  $('s-over').textContent = sensor ? `Czujnik ${sensor.id} · ${sensor.label}` : `${park.name.split(' ')[0]} · ${park.sensors.length} czujników`;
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

/* ---------- location ---------- */
let watchId = null, toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3500);
}
// ask once per launch when the browser would prompt anyway (iOS web apps forget the answer between launches); never nag after a "no"
async function autoLocate() {
  const state = await navigator.permissions?.query({ name: 'geolocation' }).then(p => p.state, () => 'prompt') ?? 'prompt';
  if (state !== 'denied') setTimeout(() => locate(false), 900);
}
function locate(fly) {
  const btn = $('locate');
  if (!navigator.geolocation) { if (fly) toast('Lokalizacja niedostępna na tym urządzeniu'); return; }
  if (meReal && !tripOn) { if (fly) map.flyTo(meMarker.getLatLng(), 16, { duration: 1 }); return; }
  btn.classList.add('busy');
  let first = true;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition(p => {
    btn.classList.remove('busy');
    const ll = L.latLng(p.coords.latitude, p.coords.longitude);
    if (!limits.contains(ll)) { // ponytail: no map or routes outside the city; keep the demo point
      navigator.geolocation.clearWatch(watchId); watchId = null;
      toast('Jesteś poza Wrocławiem. Pokazuję przykładowe miejsce.');
      if (fly) map.flyTo(meMarker.getLatLng(), 15, { duration: 1 });
      return;
    }
    meReal = true; btn.classList.add('on');
    if (!tripOn) meMarker.setLatLng(ll); // the scripted trip keeps its own dot, so every take is the same
    if (first && fly) map.flyTo(ll, 16, { duration: 1 });
    first = false;
  }, err => {
    btn.classList.remove('busy');
    navigator.geolocation.clearWatch(watchId); watchId = null;
    if (fly) toast(err.code === 1 ? 'Brak zgody na lokalizację. Włącz ją w ustawieniach.' : 'Nie udało się ustalić pozycji');
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
}

/* ---------- route ---------- */
// from the real position: online walking route, straight line when offline; from the demo point: the route baked into data.json
async function routeTo(park) {
  if (!meReal) return data.routes[park.id];
  const from = meMarker.getLatLng();
  const to = park.polygons.flat().map(c => L.latLng(c)).reduce((a, b) => (from.distanceTo(a) < from.distanceTo(b) ? a : b));
  try {
    const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    const r = (await fetch(url, { signal: AbortSignal.timeout(6000) }).then(x => x.json())).routes[0];
    return { line: r.geometry.coordinates.map(([x, y]) => [y, x]), meters: r.distance, minutes: Math.max(1, Math.round(r.distance / 80)) };
  } catch {
    const meters = from.distanceTo(to);
    return { line: [from, to], meters, minutes: Math.max(1, Math.round(meters * 1.3 / 80)), straight: true };
  }
}

let routeLayer = null, routeSeq = 0;
async function startRoute() {
  const park = sel.park, seq = ++routeSeq;
  closeSheet();
  $('r-time').textContent = 'Wyznaczam trasę…'; $('r-to').textContent = park.name;
  $('route').classList.add('open');
  const r = await routeTo(park);
  if (seq !== routeSeq) return; // ended or replaced while the route was loading
  routeLayer = L.layerGroup([
    L.polyline(r.line, { className: 'route-casing', interactive: false }),
    L.polyline(r.line, { className: 'route-line', interactive: false }),
  ]).addTo(map);
  $('r-time').textContent = `${r.minutes} min pieszo`;
  $('r-to').textContent = `${(r.meters / 1000).toFixed(1).replace('.', ',')} km${r.straight ? ' w linii prostej' : ''} · ${park.name}`;
  map.flyToBounds(L.latLngBounds(r.line).extend(parkLayers[park.id].getBounds()), {
    paddingTopLeft: [40, 160], paddingBottomRight: [40, 140], maxZoom: 16.5, duration: 1.1,
  });
}
function endRoute() {
  routeSeq++;
  if (routeLayer) { routeLayer.remove(); routeLayer = null; }
  $('route').classList.remove('open');
}

/* ---------- trip: where to -> quieter route -> guidance -> minutes in quiet ---------- */
// ponytail: one scripted trip baked into data.json, so every take shows the same proposal whatever is typed
const ICON = {
  tram: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="13" rx="3"/><path d="M5 11h14M9 21l1.5-4M15 21l-1.5-4M9 2h6"/></svg>',
  park: '<svg viewBox="0 0 24 24"><path d="M12 22v-5"/><path d="M12 2 5 13h14z"/></svg>',
  leaf: '<svg viewBox="0 0 24 24"><path d="M5 19c8 0 14-6 14-14C11 5 5 11 5 19z"/><path d="M5 19 13 11"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><circle cx="13.5" cy="4.5" r="1.8"/><path d="m9 21 2.5-6.5L14 17v4M7.5 11.5 10 8l3.5.5 2 3 2 .5M11.5 14.5l1-6"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21c-4-3.5-7-7-7-11a7 7 0 0 1 14 0c0 4-3 7.5-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
};
const esc = s => s.replace(/[&<>"]/g, c => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`);
const km = m => (m / 1000).toFixed(1).replace('.', ',') + ' km';
let tripLayer = null, tripPath = [], tripStep = -1, tripAnim = 0;

function endTrip() {
  if (!tripOn) return;
  tripOn = false; tripStep = -1; cancelAnimationFrame(tripAnim);
  for (const id of ['find', 'guide', 'done']) $(id).classList.remove('on');
  for (const id of ['trip', 'g-bar', 'done']) $(id).classList.remove('open');
  $('f-q').blur();
  if (tripLayer) { tripLayer.remove(); tripLayer = null; }
  parkLayers.szczytnicki.getElement().classList.remove('sel');
  $('app').classList.remove('trip-on'); map.invalidateSize({ pan: false }); map.setMaxBounds(limits);
  if (!meReal) meMarker.setLatLng(data.me);
}

function openFind() {
  closeSheet(); endRoute(); endTrip(); showTab('map');
  tripOn = true;
  // the tab bar will hide, so the map reaches the bottom edge. maxBounds off for the trip: its corrective pan after a resize cancels a flyToBounds that starts while it runs
  map.setMaxBounds(null); map.stop();
  $('app').classList.add('trip-on'); map.invalidateSize({ pan: false });
  $('f-q').value = ''; renderFind();
  $('find').classList.add('on');
  $('f-q').focus(); // in the tap itself, or iOS will not open the keyboard
}

function renderFind() {
  const t = data.trip, q = $('f-q').value.trim(), at = t.dest.name.toLowerCase().indexOf(q.toLowerCase());
  const name = q && at >= 0 ? esc(t.dest.name.slice(0, at)) + `<u>${esc(t.dest.name.slice(at, at + q.length))}</u>` + esc(t.dest.name.slice(at + q.length)) : esc(t.dest.name);
  const dest = `<button class="row place" data-go="trip"><i class="ico">${ICON.pin}</i><div><b>${name}</b><small>${t.dest.area}</small></div><strong>${t.fast.minutes}<em> min</em></strong></button>`;
  const park = id => { const p = data.parks.find(x => x.id === id); return `<button class="row place" data-go="${id}"><i class="ico">${ICON.park}</i><div><b>${p.name}</b><small>${p.hint}</small></div></button>`; };
  $('f-h').textContent = q ? 'Wyniki' : 'Ostatnie';
  $('f-list').innerHTML = q ? dest : dest + park('slowackiego') + park('botaniczny'); // any typed text finds the scripted destination
}

function showTrip() {
  const t = data.trip;
  $('find').classList.remove('on'); $('f-q').blur();
  if (tripLayer) tripLayer.remove();
  parkLayers.szczytnicki.getElement().classList.add('sel'); // the park the quiet route crosses
  meMarker.setLatLng(t.start);
  tripPath = [...t.tram.path, ...t.quiet.path];
  const pin = (ll, cls, html) => L.marker(ll, { icon: L.divIcon({ className: cls, html }), interactive: false, zIndexOffset: 900 });
  tripLayer = L.layerGroup([
    L.polyline(t.fast.path, { className: 'trip-fast', interactive: false }),
    L.polyline(t.tram.path, { className: 'trip-tram', interactive: false }),
    L.polyline(t.quiet.path, { className: 'route-casing', interactive: false }),
    L.polyline(t.quiet.path, { className: 'route-line', interactive: false }),
    pin(t.quiet.path[0], 'stop-pin', `<span>${ICON.tram}${t.tram.stop}</span>`),
    pin(t.dest.ll, 'dest-pin', `<span>${ICON.pin}</span>`),
  ]).addTo(map);
  $('t-over').textContent = `Do: ${t.dest.name} · ${t.dest.area.split(',')[0]}`;
  $('t-q-via').textContent = t.quiet.via;
  $('t-q-min').textContent = `${t.quiet.minutes} min`;
  $('t-q-plus').textContent = `+${t.quiet.minutes - t.fast.minutes} min`;
  $('t-q-calm').textContent = `${t.quiet.quietMinutes} min w ciszy`;
  $('t-q-db').textContent = `śr. ${t.quiet.db} dB`;
  $('t-f-via').textContent = t.fast.via;
  $('t-f-min').textContent = `${t.fast.minutes} min`;
  $('t-f-db').textContent = `${t.fast.db} dB`;
  $('t-legs').innerHTML = `<span class="leg">${ICON.tram}${t.tram.line}</span>${t.tram.minutes} min<span class="sep">›</span>${t.tram.stop}<span class="sep">›</span><span class="walk">${ICON.walk}${t.quiet.walk} min</span>`;
  const sheet = $('trip');
  sheet.classList.add('open');
  map.flyToBounds(L.latLngBounds([...tripPath, ...t.fast.path]), {
    paddingTopLeft: [36, 70], paddingBottomRight: [36, sheet.offsetHeight + 24], maxZoom: 16.5, duration: 1.2,
  });
}

function startGuide() {
  $('trip').classList.remove('open');
  tripLayer.eachLayer(l => l.getElement?.()?.classList.contains('trip-fast') && l.remove()); // only the chosen route stays
  $('guide').classList.add('on'); $('g-bar').classList.add('open');
  tripStep = 0; renderStep();
}

function renderStep() {
  const t = data.trip, s = t.steps[tripStep], lv = level(s.db);
  $('g-ico').innerHTML = ICON[s.icon];
  $('g-title').textContent = s.title;
  $('g-sub').textContent = s.sub;
  const amb = $('g-amb');
  amb.style.setProperty('--c', col(lv.k)); amb.style.setProperty('--ci', `var(--${lv.k}-ink)`);
  amb.innerHTML = `<i></i>Wokół: <b>${s.db} dB · ${lv.word}</b>`;
  $('g-eta').textContent = `${s.left} min`;
  $('g-left').textContent = `do celu · ${km(t.quiet.meters)} pieszo`;
  walkTo(s.at);
  // show the rest of the way from here: the step card covers the top, the bar the bottom
  const i = tripPath.reduce((b, q, k) => (map.distance(q, s.at) < map.distance(tripPath[b], s.at) ? k : b), 0);
  map.flyToBounds(L.latLngBounds(tripPath.slice(i)), { paddingTopLeft: [40, 210], paddingBottomRight: [40, 130], maxZoom: 16.75, duration: 1.1 });
}

// slide the blue dot along the trip path to the next step, so the cut between steps looks like real movement
function walkTo(ll) {
  const near = p => tripPath.reduce((b, q, i) => (map.distance(q, p) < map.distance(tripPath[b], p) ? i : b), 0);
  const a = near(meMarker.getLatLng()), b = near(ll), t0 = performance.now();
  cancelAnimationFrame(tripAnim);
  const frame = now => {
    const u = Math.min(1, (now - t0) / 1100), e = u * (2 - u), f = a + (b - a) * e, i = Math.floor(f), j = Math.min(i + 1, tripPath.length - 1);
    const [p, q] = [tripPath[i], tripPath[j]], w = f - i;
    meMarker.setLatLng([p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w]);
    if (u < 1) tripAnim = requestAnimationFrame(frame);
  };
  tripAnim = requestAnimationFrame(frame);
}

function showDone() {
  const t = data.trip, q = t.quiet;
  $('guide').classList.remove('on'); $('g-bar').classList.remove('open');
  walkTo(t.dest.ll);
  $('d-min').textContent = `${q.quietMinutes} min`;
  $('d-lead').textContent = `${km(q.meters)} pieszo, z tego ${q.parkMeters} m przez Park Szczytnicki.`;
  $('d-park').textContent = `${q.db} dB`;
  $('d-diff').textContent = `${t.fast.db - q.db} dB ciszej`;
  $('d-avg').textContent = `${km(q.meters)}`;
  renderProfile(q.profile);
  $('done').classList.add('open');
  map.flyToBounds(L.latLngBounds(q.path), { paddingTopLeft: [40, 80], paddingBottomRight: [40, $('done').offsetHeight + 20], maxZoom: 16.5, duration: 1.2 });
}

// noise along the walk: same scale and colours as the day chart, the park stretch shaded green
function renderProfile(pr) {
  const n = pr.length - 1, x = i => X0 + (i / n) * (X1 - X0), y = db => 100 - ((Math.min(70, Math.max(30, db)) - 30) / 40) * 80;
  const line = 'M' + pr.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('L');
  const inPark = pr.map(v => v < 48), a = inPark.indexOf(true), b = inPark.lastIndexOf(true);
  const stop = (db, c) => `<stop offset="${((db - 30) / 40).toFixed(3)}" stop-color="${c}"/>`;
  $('d-chart').innerHTML = `
    <defs><linearGradient id="pg" gradientUnits="userSpaceOnUse" x1="0" y1="100" x2="0" y2="20">${stop(44, '#4f9a62') + stop(47, '#e0a92a') + stop(54, '#e0a92a') + stop(57, '#ec7a2f') + stop(68, '#ec7a2f')}</linearGradient></defs>
    <rect x="${x(a)}" y="14" width="${x(b) - x(a)}" height="86" rx="6" fill="#e2efe4"/>
    <text class="park-l" x="${(x(a) + x(b)) / 2}" y="30" text-anchor="middle">Park Szczytnicki</text>
    ${[40, 50, 60].map(v => `<path d="M${X0} ${y(v)}H${X1}" stroke="#dfe7e3"/><text x="${X0 - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <path d="${line}L${X1} 100L${X0} 100Z" fill="#16302a" fill-opacity=".05"/>
    <path d="${line}" stroke="url(#pg)" stroke-width="3" fill="none" stroke-linecap="round"/>
    <text x="${X0}" y="117">${data.trip.tram.stop}</text><text x="${X1}" y="117" text-anchor="end">cel</text>`;
}

function wireTrip() {
  $('f-back').addEventListener('click', endTrip);
  $('f-q').addEventListener('input', renderFind);
  $('f-q').addEventListener('keydown', e => { if (e.key === 'Enter') showTrip(); });
  $('f-list').addEventListener('click', e => {
    const b = e.target.closest('.row'); if (!b) return;
    if (b.dataset.go === 'trip') return showTrip();
    select(data.parks.find(p => p.id === b.dataset.go));
  });
  $('t-go').addEventListener('click', startGuide);
  $('t-quiet').addEventListener('click', startGuide);
  $('g-step').addEventListener('click', () => (++tripStep < data.trip.steps.length ? renderStep() : showDone()));
  $('g-end').addEventListener('click', endTrip);
  $('d-ok').addEventListener('click', endTrip);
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
  for (const b of $('tabs').children) b.addEventListener('click', () => { endTrip(); showTab(b.dataset.tab); if (b.dataset.tab !== 'map') closeSheet(); });
  $('search').addEventListener('click', openFind);
  wireTrip();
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
  $('locate').addEventListener('click', () => locate(true));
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
