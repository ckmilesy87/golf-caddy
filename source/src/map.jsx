// ---------- Map data: fetched once per course, then kept in IndexedDB ----------
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// Public servers, tried in order. Swap these for another Overpass address if one stops accepting the app.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const memo = new Map(); // stands in when the browser refuses IndexedDB
let dbp = null;
const openDb = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('fairway-maps', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function cache(key, value) { // one argument reads, two write
  if (value !== undefined) memo.set(key, value); else if (memo.has(key)) return memo.get(key);
  try {
    const db = await openDb();
    return await new Promise((ok, no) => {
      const s = db.transaction('kv', value === undefined ? 'readonly' : 'readwrite').objectStore('kv');
      const r = value === undefined ? s.get(key) : s.put(value, key);
      r.onsuccess = () => ok(value === undefined ? r.result : value); r.onerror = () => no(r.error);
    });
  } catch { return value; }
}
const PREVIEW = 'This preview cannot reach map services. Open the app from its own web address.';
async function getJson(url, opts, ms) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: stop.signal });
    if (!r.ok) throw Object.assign(new Error('status'), { status: r.status });
    return await r.json();
  } finally { clearTimeout(t); }
}
const netProblem = (e, what) => framed ? PREVIEW : !navigator.onLine ? `No internet connection. ${what} needs one.`
  : [429, 504].includes(e?.status) ? 'The free map server is busy. Wait a minute, then try again.' : `${what} did not load. Check your signal, then try again.`;

let lastAsk = 0; // Nominatim allows one request a second
async function askNominatim(q) {
  const wait = lastAsk + 1100 - Date.now();
  lastAsk = Math.max(Date.now(), lastAsk + 1100);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  return getJson(`${NOMINATIM}?${new URLSearchParams({ q, countrycodes: 'gb', format: 'jsonv2', limit: 20 })}`, {}, 15000);
}
async function findCourses(text) {
  const q = text.trim().replace(/\s+/g, ' '), key = 'search:' + q.toLowerCase(), old = await cache(key);
  if (old && Date.now() - old.at < 30 * 864e5) return old.list;
  const seen = new Map();
  const add = rs => rs.filter(r => r.type === 'golf_course' && r.osm_type).forEach(r => {
    const id = `${r.osm_type}/${r.osm_id}`, [s, n, w, e] = r.boundingbox.map(Number);
    if (!seen.has(id)) seen.set(id, { id, name: r.name || 'Unnamed golf course', where: r.display_name.split(', ').slice(1).join(', '), bbox: [s, w, n, e] });
  });
  add(await askNominatim(q));
  // A place name alone finds the town, so ask for the courses around it as well.
  if (!/\bgolf\b/i.test(q) || !seen.size) add(await askNominatim(`golf course near ${q.replace(/\bgolf( (club|course))?\b/gi, '').trim() || q}`));
  const list = [...seen.values()];
  if (list.length) await cache(key, { at: Date.now(), list });
  return list;
}
async function fetchLayout(osm) {
  let err;
  for (const url of OVERPASS) {
    try {
      const j = await getJson(url, { method: 'POST', body: new URLSearchParams({ data: overpassQuery(osm) }) }, 40000);
      if (/error|timed out/i.test(j.remark || '')) throw Object.assign(new Error(j.remark), { status: 504 });
      return await cache('course:' + osm.id, { at: Date.now(), geo: toGeoJSON(j, osm.id) });
    } catch (e) { err = e; }
  }
  throw err;
}
// The linked course's map. Reads the saved copy; load() goes to the network.
function useLayout(osm) {
  const id = osm?.id ?? null, [s, set] = useState({ id: null }), now = useRef(null), busy = useRef(null);
  now.current = id;
  useEffect(() => {
    if (!id) return;
    set({ id, status: 'reading' });
    cache('course:' + id).then(v => now.current === id && set(p => p.id === id && p.status !== 'reading' ? p : { id, status: v ? 'ready' : 'none', ...v }));
  }, [id]);
  const load = useCallback(async () => {
    if (!osm || busy.current === osm.id) return;
    busy.current = osm.id; set(p => ({ ...p, id: osm.id, status: 'loading', error: '' }));
    try { const v = await fetchLayout(osm); if (now.current === osm.id) set({ id: osm.id, status: 'ready', ...v }); return v; }
    catch (e) { if (now.current === osm.id) set(p => ({ ...p, status: 'failed', error: netProblem(e, 'The course map') })); }
    finally { if (busy.current === osm.id) busy.current = null; }
  }, [id]);
  const mine = s.id === id && id ? s : { status: id ? 'reading' : 'unlinked' };
  const holes = React.useMemo(() => mine.geo ? readHoles(mine.geo) : [], [mine.geo]);
  return { ...mine, holes, load };
}

// ---------- Search ----------
function CourseSearch({ onPick }) {
  const [text, setText] = useState(''), [state, setState] = useState({});
  const go = async e => {
    e.preventDefault();
    if (text.trim().length < 3) return setState({ msg: 'Type at least three letters.' });
    setState({ busy: true });
    try { const list = await findCourses(text); setState({ list, msg: list.length ? '' : 'No golf course found. Try the club name, or the nearest town.' }); }
    catch (err) { setState({ msg: netProblem(err, 'Course search') }); }
  };
  return <form onSubmit={go} role="search">
    <Field id="course-search" type="search" enterKeyHint="search" label="Find a course" placeholder="Club name or UK town" value={text} onChange={e => setText(e.target.value)} />
    <button type="submit" className="primary" disabled={state.busy}>{state.busy ? 'Searching' : 'Search'}</button>
    {state.msg && <p className="note warn" role="status">{state.msg}</p>}
    {state.list?.map(c => <button type="button" className="hit" key={c.id} onClick={() => onPick(c)}><b>{c.name}</b><span>{c.where}</span></button>)}
    {state.list?.length > 0 && <p className="note">Search data © OpenStreetMap contributors.</p>}
  </form>;
}

// ---------- The map itself ----------
const LOOK = {
  course: { color: '#1fe08a', weight: 2, dashArray: '6 6', fillColor: '#2f6b3a', fillOpacity: .18 },
  rough: { stroke: false, fillColor: '#2e6b34', fillOpacity: .55 },
  fairway: { color: '#2f8f45', weight: 1, fillColor: '#4fae5a', fillOpacity: .8 },
  water: { color: '#1e6fc4', weight: 1, fillColor: '#3b9bf0', fillOpacity: .85 },
  stream: { color: '#3b9bf0', weight: 3, opacity: .9 },
  tee: { color: '#0b3d1c', weight: 1.5, fillColor: '#9be28a', fillOpacity: .95 },
  green: { color: '#0b5c2a', weight: 1.5, fillColor: '#2bff7e', fillOpacity: .95 },
  bunker: { color: '#a98645', weight: 1, fillColor: '#f0d9a0', fillOpacity: .97 },
};
const ORDER = Object.keys(LOOK), RANK = f => ORDER.indexOf(f.properties.kind);
const OSM_CREDIT = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const BASES = {
  street: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 21, attribution: OSM_CREDIT }),
  sat: key => L.tileLayer('https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery-labels/static/tile/{z}/{y}/{x}?token={key}',
    { key: encodeURIComponent(key), tileSize: 512, zoomOffset: -1, maxNativeZoom: 19, maxZoom: 21, attribution: 'Powered by <a href="https://www.esri.com">Esri</a>, Maxar, Earthstar Geographics' }),
};
const at = p => [p.lat, p.lon];
function CourseMap({ osm, geo, holes, sel, hole, pin, tee, marks, onTap, base, mapKey, fix, onTiles }) {
  const box = useRef(null), m = useRef(null), tap = useRef(null), tiles = useRef(null);
  tap.current = onTap; tiles.current = onTiles;
  useEffect(() => {
    const map = m.current = L.map(box.current, { zoomSnap: .25, zoomControl: false, maxZoom: 21, minZoom: 5 });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    L.control.zoom({ position: 'topright' }).addTo(map);
    const [s, w, n, e] = osm.bbox; map.fitBounds([[s, w], [n, e]], { padding: [16, 16], animate: false });
    map.on('click', e => tap.current({ lat: e.latlng.lat, lon: e.latlng.lng }));
    const ro = new ResizeObserver(() => map.invalidateSize()); ro.observe(box.current);
    return () => { ro.disconnect(); map.remove(); m.current = null; };
  }, [osm.id]);
  useEffect(() => { // background
    if (!BASES[base]) return;
    let bad = 0;
    const l = BASES[base](mapKey).on('tileerror', () => ++bad === 4 && tiles.current(true)).on('tileload', () => tiles.current(false)).addTo(m.current);
    l.setZIndex(0); return () => { l.remove(); };
  }, [base, mapKey, osm.id]);
  useEffect(() => { // course shapes
    if (!geo) return;
    const fs = geo.features.filter(f => RANK(f) >= 0).sort((a, b) => RANK(a) - RANK(b));
    const l = L.geoJSON({ type: 'FeatureCollection', features: fs }, {
      interactive: false, attribution: OSM_CREDIT,
      style: f => f.geometry.type === 'LineString' ? { ...LOOK[f.properties.kind], weight: 3, fill: false } : LOOK[f.properties.kind],
      pointToLayer: (f, p) => L.circleMarker(p, { ...LOOK[f.properties.kind], radius: 5, interactive: false }),
    }).addTo(m.current);
    return () => { l.remove(); };
  }, [geo, osm.id]);
  useEffect(() => { // hole lines, numbers and the chosen pin
    const g = L.layerGroup().addTo(m.current);
    for (const h of holes) {
      const on = hole && h.id === hole.id, faint = sel != null && !on;
      L.polyline(h.line.map(c => [c[1], c[0]]), { color: '#04120c', weight: on ? 7 : 5, opacity: faint ? .2 : .6, interactive: false }).addTo(g);
      L.polyline(h.line.map(c => [c[1], c[0]]), { color: on ? '#ffd23f' : '#fff', weight: on ? 4 : 2.5, opacity: faint ? .35 : 1, interactive: false }).addTo(g);
      if (h.n && !faint) L.marker(at(h.tee), { interactive: false, keyboard: false, icon: L.divIcon({ className: cx('hnum', on && 'on'), html: String(h.n), iconSize: [28, 28] }) }).addTo(g);
    }
    if (pin) L.marker(at(pin), { interactive: false, keyboard: false, icon: L.divIcon({ className: 'flag', html: '<svg viewBox="0 0 24 30" width="24" height="30"><path d="M5 29V2l15 6L5 14" fill="#ff5d4a" stroke="#04120c" stroke-width="2" stroke-linejoin="round"/></svg>', iconSize: [24, 30], iconAnchor: [5, 29] }) }).addTo(g);
    return () => { g.remove(); };
  }, [holes, sel, hole, pin?.lat, pin?.lon, osm.id]);
  useEffect(() => { // measuring points
    const g = L.layerGroup().addTo(m.current);
    const path = [...(tee && marks.length ? [tee] : []), ...marks, ...(pin && marks.length ? [pin] : [])];
    if (path.length > 1) L.polyline(path.map(at), { color: '#fff', weight: 3, dashArray: '2 7', interactive: false }).addTo(g);
    marks.forEach(p => L.circleMarker(at(p), { radius: 9, color: '#04120c', weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(g));
    return () => { g.remove(); };
  }, [marks, tee?.lat, tee?.lon, pin?.lat, pin?.lon, osm.id]);
  useEffect(() => { // you are here
    if (!fix) return;
    const d = L.circleMarker(at(fix), { radius: 8, color: '#fff', weight: 3, fillColor: '#1a7bff', fillOpacity: 1, interactive: false }).addTo(m.current);
    return () => { d.remove(); };
  }, [fix?.lat, fix?.lon, osm.id]);
  const target = hole ? 'h' + hole.id : sel != null && pin ? 'p' + sel + pin.lat + pin.lon : 'all', first = useRef(true);
  useEffect(() => { // glide to the chosen hole
    const [s, w, n, e] = osm.bbox, near = L.latLng(pin?.lat ?? 0, pin?.lon ?? 0);
    const b = hole ? L.latLngBounds(hole.box.map(c => [c[1], c[0]])) : target !== 'all' ? near.toBounds(300) : L.latLngBounds([[s, w], [n, e]]);
    const o = { padding: [28, 28], maxZoom: 19.5 };
    if (first.current || matchMedia('(prefers-reduced-motion: reduce)').matches) m.current.fitBounds(b, { ...o, animate: false }); else m.current.flyToBounds(b, { ...o, duration: .9 });
    first.current = false;
  }, [target, osm.id]);
  return <div className="map" ref={box} role="application" aria-label={sel == null ? `Map of ${osm.name}` : `Map of hole ${sel + 1}`} />;
}

// ---------- Map tab ----------
function MapView({ course, live, hole: playing, setHole, layout, onLink, patchCourse, setPin, bag, gps, say, goPlay, goSetup, mapKey, setMapKey }) {
  const [sel, setSel] = useState(live ? playing : null), [marks, setMarks] = useState([]), [base, setBase] = useState('street');
  const [finding, setFinding] = useState(false), [badTiles, setBadTiles] = useState(false), [keyText, setKeyText] = useState(mapKey);
  const strip = useRef(null), osm = course.osm, { geo, holes, status } = layout;
  useEffect(() => { if (osm && status === 'none') layout.load(); }, [osm?.id, status]);
  useEffect(() => { setMarks([]); setFinding(false); }, [osm?.id]);
  useEffect(() => { const b = strip.current?.querySelector('[aria-current]'); if (b) strip.current.scrollLeft = b.offsetLeft - strip.current.clientWidth / 2 + b.offsetWidth / 2; }, [sel, osm?.id]);
  if (!osm || finding) return <main>
    <h1>Course map</h1>
    <p className="note">{course.name.trim() ? `Find the map for ${course.name}, or pick another course.` : 'Find your course to see it from above.'}</p>
    <CourseSearch onPick={c => { setFinding(false); setSel(live ? playing : null); onLink(c); }} />
    {finding && <button type="button" className="ghost" onClick={() => setFinding(false)}>Back to {osm.name}</button>}
  </main>;
  const h = sel == null ? null : course.holes[sel], { all, hole } = sel == null ? { all: [], hole: null } : mappedHole(holes, sel, h.way);
  const pin = h ? h.green ?? hole?.pin ?? null : null, tee = hole?.tee ?? null;
  const pick = i => { setSel(i); setMarks([]); if (live && i != null) setHole(i); };
  const tap = p => setMarks(ms => tee || pin ? [p] : ms.length === 1 ? [...ms, p] : [p]);
  const yds = (a, b) => Math.round(yardsBetween(a, b)), mark = marks[0];
  const here = gps.fix && pin && yds(gps.fix, pin) <= 1000 ? gps.fix : null;
  const legs = !mark ? [] : tee || pin ? [tee && ['Tee to point', yds(tee, mark)], here && ['You to point', yds(here, mark)], pin && ['Point to pin', yds(mark, pin)]].filter(Boolean) : marks[1] ? [['Between points', yds(marks[0], marks[1])]] : [];
  const long = h ? h.yd ?? hole?.drawn ?? null : null, plan = long ? planHole(long, bag) : [];
  const count = geo ? k => geo.features.filter(f => f.properties.kind === k).length : () => 0;
  const shapes = ['fairway', 'green', 'bunker', 'tee'].reduce((t, k) => t + count(k), 0), numbered = new Set(holes.map(x => x.n).filter(Boolean)).size;
  const fill = fillFromMap(course, holes), blank = isPlaceholder(course);
  const refresh = async () => { const v = await layout.load(); if (v) say('Map updated'); };
  return <main className="maps">
    <header><div><h1>{h ? `Hole ${sel + 1}` : 'All holes'}</h1><p>{osm.name}</p></div>
      {h && <dl><div><dt>Par</dt><dd>{h.par}</dd></div><div><dt>Yards</dt><dd id="map-yards">{long ?? '--'}</dd></div><div><dt>Index</dt><dd>{h.si}</dd></div></dl>}</header>
    <nav className="strip" ref={strip} aria-label="Choose a hole">
      <button type="button" className="all" aria-current={sel == null ? 'true' : undefined} onClick={() => pick(null)}>All</button>
      {layoutHoles(course.layout).map(i => <button key={i} type="button" aria-label={`Hole ${i + 1}`} aria-current={sel === i ? 'true' : undefined} onClick={() => pick(i)}>{i + 1}</button>)}</nav>
    <CourseMap key={osm.id} {...{ osm, geo, holes, sel, hole, pin, tee, marks, base, mapKey }} fix={gps.fix} onTap={tap} onTiles={setBadTiles} />
    {(badTiles && base !== 'plain') && <p className="note warn">{framed ? PREVIEW : base === 'sat' ? 'Satellite pictures are not loading. Check your Esri key and signal.' : 'The background is not loading. Saved course shapes still work.'}</p>}
    <p className="note" role="status">{status === 'loading' || status === 'reading' ? 'Loading the course map' : status === 'failed' ? <span className="warn">{layout.error}</span>
      : status === 'ready' && !numbered && !shapes ? `OpenStreetMap has no holes, greens or bunkers for this course yet. Once it is drawn, tap Refresh map below.`
      : status === 'ready' && numbered < layoutHoles(course.layout).length && sel == null ? `${numbered} numbered hole${numbered === 1 ? '' : 's'} on this map. Everything else that has been drawn is shown.`
      : h && status === 'ready' && !hole && !pin ? `Hole ${sel + 1} has no line on this map.` : tee || pin ? 'Tap the map to measure to any spot.' : 'Tap two spots to measure between them.'}</p>
    {status === 'failed' && <button type="button" className="ghost" onClick={refresh}>Try again</button>}
    {status === 'ready' && !numbered && <a className="btn" href="https://www.fairwaymapper.com" target="_blank" rel="noopener">Draw this course in FairwayMapper</a>}

    {mark && <section className="measure" aria-live="polite">
      {legs.length ? legs.map(([name, y]) => <div key={name}><span>{name}</span><strong>{y}<i>yd</i></strong><small>{clubText(y, bag)}</small></div>) : <p>Now tap a second spot.</p>}
      <div className="two">{h && <button type="button" className="ghost" onClick={() => { setPin(sel, { lat: +mark.lat.toFixed(6), lon: +mark.lon.toFixed(6) }, `Hole ${sel + 1} pin set`); setMarks([]); }}>Set as pin</button>}
        <button type="button" className="ghost" onClick={() => setMarks([])}>Clear</button></div>
    </section>}
    {h && <section className="panel">
      {all.length > 1 && <><h2>Which hole {sel + 1}?</h2><Seg label="Course loop" options={all.map((x, k) => [x.id, x.label || `Option ${k + 1}`])} value={hole.id} onPick={id => patchCourse(c => ({ ...c, holes: c.holes.map((q, i) => i === sel ? { ...q, way: id } : q) }))} /></>}
      {here && <p><b>You to pin: {yds(here, pin)} yd.</b> {clubText(yds(here, pin), bag)}</p>}
      {plan.length > 0 ? <><h2>Suggested clubs from the tee</h2><ol className="plan">{plan.map((c, k) => <li key={k}><b>{c.name}</b><span>{c.yd} yd{c.part ? ', part swing' : ''}</span></li>)}</ol><p className="note">Uses your club distances and hole length only. It does not know about wind, slope or hazards.</p></>
        : !usable(bag).length ? <><p className="note">Add how far you hit each club to get suggestions.</p><button type="button" className="ghost" onClick={goSetup}>Add my club distances</button></>
        : !long && <p className="note">Add this hole's yards in Setup to get club suggestions.</p>}
      {h.yd == null && hole && <p className="note">{hole.drawn} yd is measured along the line on the map, not taken from the scorecard.</p>}
      {live && <button type="button" className="primary big" onClick={goPlay}>Score hole {sel + 1}</button>}
    </section>}
    {fill.changed > 0 && <button type="button" className="ghost" onClick={() => { patchCourse(c => fillFromMap(c, holes).course); say(`${fill.changed} holes filled from the map`, () => patchCourse(c => ({ ...c, holes: course.holes }))); }}>Use the map's par, yards and index ({fill.changed} holes)</button>}
    {blank && <><p className="note">Par and stroke index are placeholders until you fill in the scorecard.</p><button type="button" className="ghost" onClick={goSetup}>Edit scorecard</button></>}
    <section><h2>Background</h2>
      <Seg label="Map background" options={[['street', 'Street'], ['sat', 'Satellite'], ['plain', 'None']]} value={base} onPick={b => { setBadTiles(false); setBase(b); }} />
      {base === 'sat' && <form onSubmit={e => { e.preventDefault(); setMapKey(keyText.trim()); say(keyText.trim() ? 'Key saved on this phone' : 'Key removed'); }}>
        <Field id="esri-key" label="Esri API key" value={keyText} onChange={e => setKeyText(e.target.value)} hint="Satellite pictures need a key from an ArcGIS Location Platform account. It is kept on this phone only." />
        <button type="submit" className="ghost">Save key</button></form>}
    </section>
    <div className="two"><button type="button" className="ghost" disabled={status === 'loading'} onClick={refresh}>{status === 'loading' ? 'Loading' : 'Refresh map'}</button>
      <button type="button" className="ghost" onClick={() => setFinding(true)}>Change course</button></div>
    {layout.at && <p className="note">Course shapes saved on this phone {localDate(layout.at)}.</p>}
  </main>;
}

// ---------- Setup extras ----------
function Bag({ bag, setBag }) {
  const n = usable(bag).length, set = (k, patch) => setBag(b => b.map((c, i) => i === k ? { ...c, ...patch } : c));
  return <details id="bag" open={n ? undefined : true}><summary>Your clubs <span className="aside">{n ? `${n} set` : 'Not set'}</span></summary>
    <p className="note">How far you normally carry each club, in yards. Leave a club empty if you don't carry it.</p>
    {bag.map((c, k) => <div className="club" key={k}>
      <input aria-label={`Club ${k + 1} name`} value={c.name} maxLength="24" onChange={e => set(k, { name: e.target.value })} />
      <input aria-label={`${c.name || 'Club ' + (k + 1)} yards`} inputMode="numeric" placeholder="yd" value={c.yd} onChange={e => set(k, { yd: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
      <button type="button" aria-label={`Remove ${c.name || 'club'}`} onClick={() => setBag(b => b.filter((_, i) => i !== k))}>×</button></div>)}
    <div className="two"><button type="button" className="ghost" onClick={() => setBag(b => [...b, { name: '', yd: '' }])}>Add club</button>
      <button type="button" className="ghost" onClick={() => setBag(b => b.map(c => ({ ...c, yd: c.yd || String(CLUBS.find(x => x[0] === c.name)?.[1] ?? '') })))}>Fill gaps with rough guesses</button></div>
  </details>;
}
function CardJson({ draft, setDraft, say }) {
  const [text, setText] = useState(''), [err, setErr] = useState('');
  const load = t => {
    const r = readCardJson(t, draft);
    if (r.error) return setErr(r.error);
    setErr(''); setText(''); setDraft(r.course); say(`${r.count} holes imported`, () => setDraft(draft));
  };
  const file = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) { const t = await f.text(); setText(t); load(t); } };
  return <details><summary>Import or copy scorecard</summary>
    <label className="field" htmlFor="card-json"><span>Scorecard JSON</span><textarea id="card-json" rows="5" spellCheck="false" value={text} placeholder={'[{"hole":1,"par":4,"yards":339,"si":12}]'} onChange={e => setText(e.target.value)} />
      {err ? <small className="bad" role="alert">{err}</small> : <small>Holes you leave out keep their current values.</small>}</label>
    <div className="two"><button type="button" className="primary" disabled={!text.trim()} onClick={() => load(text)}>Import</button>
      <label className="btn file">Choose file<input type="file" className="sr" accept=".json,application/json" onChange={file} /></label></div>
    <button type="button" className="ghost" onClick={async () => { const t = toCardJson(draft); if (await copyText(t)) say('Scorecard copied'); else setText(t); }}>Copy this scorecard as JSON</button>
  </details>;
}
function GarnantCard({ onLoad }) {
  const [k, setK] = useState(0);
  return <div className="preset"><label className="field" htmlFor="garnant-tee"><span>Garnant Golf Club</span>
    <select id="garnant-tee" value={k} onChange={e => setK(+e.target.value)}>{GARNANT.sets.map(([t, w, r, s], i) => <option key={i} value={i}>{t}, {w}'s rating {r} / {s}</option>)}</select>
    <small>Card copied from GolfPass. Check it against the club's own card.</small></label>
    <button type="button" className="primary" onClick={() => onLoad(garnantCourse(k))}>Load Garnant</button></div>;
}
