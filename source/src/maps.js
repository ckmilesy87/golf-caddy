// ---------- Course maps: pure logic (no React, no browser APIs) ----------

// Garnant scorecard as listed by GolfPass (golfpass.com/courses/19928-garnant-golf-club), read 29 Dec 2026.
const GARNANT = {
  par: [4, 5, 5, 4, 3, 4, 4, 3, 5, 4, 4, 5, 4, 4, 3, 4, 3, 4],
  men: [12, 14, 6, 4, 16, 18, 2, 8, 10, 11, 15, 1, 7, 3, 17, 5, 13, 9],
  women: [16, 12, 2, 4, 14, 18, 6, 8, 10, 15, 13, 1, 5, 3, 17, 7, 11, 9],
  yd: {
    White: [339, 449, 496, 406, 159, 299, 410, 148, 516, 369, 392, 552, 364, 410, 162, 385, 172, 351],
    Yellow: [335, 440, 462, 387, 150, 270, 379, 148, 487, 348, 372, 515, 337, 379, 143, 363, 146, 329],
    Red: [320, 396, 377, 365, 141, 256, 343, 126, 383, 326, 357, 450, 250, 353, 129, 349, 130, 242],
    Black: [339, 449, 510, 406, 159, 299, 433, 176, 565, 369, 392, 578, 364, 410, 162, 385, 172, 376],
  },
  sets: [['White', 'men', '71.3', '125'], ['Yellow', 'men', '67.4', '116'], ['Yellow', 'women', '69.4', '121'], ['Red', 'women', '72.2', '139'], ['Black', 'men', '72.0', '127']],
  osm: { id: 'way/108531926', name: 'Garnant Golf Club', bbox: [51.794318, -3.9174271, 51.8010703, -3.9029058] },
};
function garnantCourse(k) {
  const [tee, who, rating, slope] = GARNANT.sets[k], c = blankCourse();
  return { ...c, name: 'Garnant Golf Club', tee: `${tee} ${who}'s`, osm: GARNANT.osm, ratings: { ...c.ratings, all: { rating, slope } },
    holes: c.holes.map((h, i) => ({ ...h, par: GARNANT.par[i], si: GARNANT[who][i], yd: GARNANT.yd[tee][i] })) };
}

// ---------- Geometry. GeoJSON order is [lon, lat]; the rest of the app uses {lat, lon}. ----------
const ll = c => ({ lat: c[1], lon: c[0] });
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function inRing(p, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
const polysOf = g => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
const inGeom = (p, g) => polysOf(g).some(([outer, ...holes]) => inRing(p, outer) && !holes.some(h => inRing(p, h)));
const pointsOf = g => g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : polysOf(g).flatMap(p => p[0]);
// Area centroid of the largest ring, measured from its first point to keep precision.
function centroid(g) {
  if (g.type === 'Point') return g.coordinates;
  let best = null;
  for (const [ring] of polysOf(g)) {
    const [ox, oy] = ring[0]; let a = 0, x = 0, y = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0] - ox, ay = ring[i][1] - oy, bx = ring[i + 1][0] - ox, by = ring[i + 1][1] - oy, k = ax * by - bx * ay;
      a += k; x += (ax + bx) * k; y += (ay + by) * k;
    }
    if (!best || Math.abs(a) > best.a) best = { a: Math.abs(a), c: a ? [ox + x / (3 * a), oy + y / (3 * a)] : ring[0] };
  }
  return best ? best.c : null;
}
const lineYards = cs => cs.slice(1).reduce((t, c, i) => t + yardsBetween(ll(cs[i]), ll(c)), 0);
const nearYards = (p, g) => inGeom(p, g) ? 0 : Math.min(...pointsOf(g).map(c => yardsBetween(ll(p), ll(c))));

// ---------- Overpass JSON to GeoJSON ----------
function overpassQuery(osm) {
  const [type, id] = osm.id.split('/');
  // A course mapped as a bare point has no boundary, so look about 1 km around it.
  let [s, w, n, e] = osm.bbox;
  if (type === 'node') { const la = (s + n) / 2, lo = (w + e) / 2; s = la - 0.009; n = la + 0.009; w = lo - 0.015; e = lo + 0.015; }
  return `[out:json][timeout:25][bbox:${[s, w, n, e].map(x => x.toFixed(6)).join(',')}];(${type === 'relation' ? 'rel' : type}(${id});nwr[golf];nwr[natural=water];way[waterway~"^(stream|river|ditch|drain|canal)$"];);out geom;`;
}
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
// Joins the member ways of a multipolygon end to end. Pieces that never close are dropped.
function joinRings(lines) {
  const left = lines.filter(l => l.length > 1).map(l => [...l]), out = [];
  while (left.length) {
    let r = left.pop();
    while (!same(r[0], r[r.length - 1])) {
      const end = r[r.length - 1], k = left.findIndex(l => same(l[0], end) || same(l[l.length - 1], end));
      if (k < 0) break;
      const [l] = left.splice(k, 1);
      r = r.concat((same(l[0], end) ? l : l.reverse()).slice(1));
    }
    if (r.length > 3 && same(r[0], r[r.length - 1])) out.push(r);
  }
  return out;
}
function kindOf(t) {
  const g = t.golf;
  if (g === 'lateral_water_hazard' || g === 'water_hazard') return 'water';
  if (['hole', 'tee', 'fairway', 'green', 'bunker', 'rough'].includes(g)) return g;
  if (t.leisure === 'golf_course') return 'course';
  if (t.natural === 'water') return 'water';
  if (t.waterway) return 'stream';
  return null; // cart paths, pins, clubhouses and so on are not drawn
}
const TAGS = ['ref', 'name', 'par', 'handicap', 'dist', 'distance', 'length', 'golf:course:name', 'course:name'];
function toGeoJSON(json, courseId) {
  const line = g => (g || []).filter(Boolean).map(p => [p.lon, p.lat]);
  const features = [];
  for (const e of json.elements || []) {
    const t = e.tags || {}, kind = kindOf(t), id = `${e.type}/${e.id}`;
    if (!kind || (kind === 'course' && id !== courseId)) continue;
    let geometry = null;
    if (e.type === 'node') geometry = { type: 'Point', coordinates: [e.lon, e.lat] };
    else if (e.type === 'way') {
      const c = line(e.geometry), closed = c.length > 3 && same(c[0], c[c.length - 1]);
      if (kind === 'hole' || kind === 'stream' || !closed) { if (c.length > 1 && (kind === 'hole' || kind === 'stream' || kind === 'water')) geometry = { type: 'LineString', coordinates: c }; }
      else geometry = { type: 'Polygon', coordinates: [c] };
    } else {
      const of = inner => joinRings((e.members || []).filter(m => m.type === 'way' && (m.role === 'inner') === inner).map(m => line(m.geometry)));
      const inner = of(true), polys = of(false).map(o => [o, ...inner.filter(h => inRing(mid(h[0], h[1]), o))]);
      if (polys.length) geometry = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
    }
    if (!geometry) continue;
    const properties = { kind };
    for (const k of TAGS) if (t[k]) properties[k] = String(t[k]).slice(0, 80);
    features.push({ type: 'Feature', id, properties, geometry });
  }
  // The query covers a rectangle, so drop anything belonging to a neighbouring course.
  const edge = features.find(f => f.properties.kind === 'course' && polysOf(f.geometry).length);
  const keep = f => !edge || f === edge || pointsOf(f.geometry).some(p => inGeom(p, edge.geometry)) || inGeom(centroid(f.geometry) || [0, 0], edge.geometry);
  return { type: 'FeatureCollection', features: features.filter(keep) };
}

// ---------- Reading holes out of the map ----------
const intIn = (v, lo, hi) => /^\s*\d+\s*$/.test(v ?? '') && +v >= lo && +v <= hi ? +v : null;
/* OSM has no settled tag or unit for hole length. A stated unit is trusted; a bare number
   is read as yards or metres, whichever is closer to the line drawn on the map. */
function taggedYards(p, drawn) {
  const m = String(p.dist ?? p.distance ?? p.length ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*(yds?|yards?|m|metres?|meters?)?$/i);
  if (!m) return null;
  const v = +m[1], yd = v, me = v * YD;
  const out = m[2] ? (/^y/i.test(m[2]) ? yd : me) : Math.abs(me - drawn) < Math.abs(yd - drawn) ? me : yd;
  return out >= 30 && out <= 800 ? Math.round(out) : null;
}
function readHoles(geo) {
  const of = k => geo.features.filter(f => f.properties.kind === k), greens = of('green'), tees = of('tee'), fairways = of('fairway');
  const near = (p, list, max) => {
    let best = null;
    for (const f of list) { const d = nearYards(p, f.geometry); if (d <= max && (!best || d < best.d)) best = { f, d }; }
    return best?.f ?? null;
  };
  return of('hole').filter(f => f.geometry.type === 'LineString').map(f => {
    let c = f.geometry.coordinates;
    const atEnd = near(c[c.length - 1], greens, 40), atStart = near(c[0], greens, 40);
    if (!atEnd && atStart) c = [...c].reverse(); // drawn from green to tee by mistake
    const green = atEnd || atStart, tee = near(c[0], tees, 40), p = f.properties, drawn = Math.round(lineYards(c));
    const played = fairways.filter(w => c.some((q, i) => inGeom(q, w.geometry) || (i && inGeom(mid(c[i - 1], q), w.geometry))));
    return { id: f.id, n: intIn(p.ref, 1, 18), label: p.name || p['golf:course:name'] || p['course:name'] || '', par: intIn(p.par, 3, 5), si: intIn(p.handicap, 1, 18),
      yd: taggedYards(p, drawn), drawn, line: c, tee: ll(c[0]), pin: ll(green ? centroid(green.geometry) : c[c.length - 1]), hasGreen: !!green,
      box: [f, green, tee, ...played].filter(Boolean).flatMap(x => pointsOf(x.geometry)) };
  });
}
// The mapped line for hole index i. Clubs with 27 or 36 holes repeat numbers, so the player's choice is kept.
function mappedHole(holes, i, choice) {
  const all = holes.filter(h => h.n === i + 1);
  return { all, hole: all.find(h => h.id === choice) || all[0] || null };
}
// Copies par, yards and stroke index from the map into a scorecard. Reports how many holes changed.
function fillFromMap(course, holes) {
  const got = course.holes.map((h, i) => mappedHole(holes, i, h.way).hole);
  const si = got.map(h => h?.si), fullSi = si.every(Boolean) && new Set(si).size === 18;
  let changed = 0;
  const out = course.holes.map((h, i) => {
    const g = got[i]; if (!g) return h;
    const next = { ...h, par: g.par ?? h.par, yd: g.yd ?? h.yd ?? null, si: fullSi ? g.si : h.si };
    if (next.par === h.par && next.yd === (h.yd ?? null) && next.si === h.si) return h;
    changed++; return next;
  });
  return { changed, course: { ...course, holes: out } };
}
const isPlaceholder = c => c.holes.every((h, i) => h.par === 4 && h.yd == null && h.si === defaultSi(i));

// ---------- Clubs ----------
const CLUBS = [['Driver', 215], ['3 wood', 195], ['5 wood', 180], ['4 hybrid', 170], ['5 iron', 160], ['6 iron', 150], ['7 iron', 140], ['8 iron', 130], ['9 iron', 120], ['Pitching wedge', 110], ['Gap wedge', 95], ['Sand wedge', 80], ['Lob wedge', 60]];
const emptyBag = () => CLUBS.map(([name]) => ({ name, yd: '' }));
const usable = bag => bag.map(c => ({ name: c.name.trim(), yd: Number(c.yd) })).filter(c => c.name && c.yd >= 10 && c.yd <= 400).sort((a, b) => a.yd - b.yd);
// Closest club to a distance; a tie goes to the longer one, since most misses finish short.
function pickClub(yards, bag) {
  const u = usable(bag);
  if (!u.length || !(yards > 0)) return null;
  const club = u.reduce((b, c) => Math.abs(c.yd - yards) <= Math.abs(b.yd - yards) ? c : b);
  const long = u[u.length - 1], short = u[0];
  return { ...club, fit: yards > long.yd + 10 ? 'far' : yards < short.yd - 10 ? 'part' : 'full', left: Math.round(yards - club.yd) };
}
const clubText = (yards, bag) => {
  const c = pickClub(yards, bag);
  return !c ? '' : c.fit === 'far' ? `${c.name} (${c.yd} yd), leaving about ${c.left} yd` : c.fit === 'part' ? `Part swing with ${c.name} (full is ${c.yd} yd)` : `${c.name} (${c.yd} yd)`;
};
// Longest club until the green is in reach, then the closest club for what is left.
function planHole(yards, bag) {
  const out = []; let left = yards;
  while (left > 0 && out.length < 6) {
    const c = pickClub(left, bag); if (!c) return [];
    out.push(c.fit === 'part' ? { name: c.name, yd: Math.round(left), part: true } : { name: c.name, yd: c.fit === 'far' ? c.yd : Math.round(left) });
    if (c.fit !== 'far') break;
    left -= c.yd;
  }
  return out;
}

// ---------- Scorecard as JSON ----------
const toCardJson = c => JSON.stringify({ name: c.name, tee: c.tee, rating: c.ratings.all.rating, slope: c.ratings.all.slope,
  holes: c.holes.map((h, i) => ({ hole: i + 1, par: h.par, yards: h.yd ?? null, si: h.si })) }, null, 1);
function readCardJson(text, course) {
  let d; try { d = JSON.parse(text); } catch { return { error: 'That is not valid JSON. Check for a missing comma or bracket.' }; }
  const list = Array.isArray(d) ? d : d?.holes;
  if (!Array.isArray(list) || !list.length) return { error: 'No "holes" list found.' };
  if (list.length > 18) return { error: 'More than 18 holes found.' };
  const holes = course.holes.map(h => ({ ...h })), seen = new Set();
  for (const [k, h] of list.entries()) {
    if (!h || typeof h !== 'object') return { error: `Entry ${k + 1} is not a hole.` };
    const n = Number(h.hole ?? h.ref ?? k + 1), at = `Hole ${n}`;
    if (!Number.isInteger(n) || n < 1 || n > 18) return { error: `Entry ${k + 1} has a hole number outside 1 to 18.` };
    if (seen.has(n)) return { error: `${at} appears twice.` };
    seen.add(n);
    const t = holes[n - 1], par = h.par, yd = h.yards ?? h.yd ?? h.distance, si = h.si ?? h.strokeIndex ?? h.handicap;
    if (par != null) { if (![3, 4, 5].includes(+par)) return { error: `${at}: par must be 3, 4 or 5.` }; t.par = +par; }
    if (yd != null && yd !== '') { if (!(+yd >= 30 && +yd <= 800)) return { error: `${at}: yards must be between 30 and 800.` }; t.yd = Math.round(+yd); }
    if (si != null) { if (!Number.isInteger(+si) || +si < 1 || +si > 18) return { error: `${at}: stroke index must be 1 to 18.` }; t.si = +si; }
  }
  if (new Set(holes.map(h => h.si)).size !== 18) return { error: 'Each stroke index from 1 to 18 must be used once.' };
  const str = v => typeof v === 'string' || typeof v === 'number' ? String(v) : null, all = { ...course.ratings.all };
  if (!Array.isArray(d)) { all.rating = str(d.rating) ?? all.rating; all.slope = str(d.slope) ?? all.slope; }
  return { count: seen.size, course: { ...course, name: str(d.name) || course.name, tee: str(d.tee) ?? course.tee, ratings: { ...course.ratings, all }, holes } };
}
