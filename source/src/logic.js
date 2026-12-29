// ---------- Pure golf logic (no React, no browser APIs) ----------
const EARTH_M = 6371008.8, YD = 1.0936133;

// Haversine great-circle distance between two {lat, lon} points, in yards.
function yardsBetween(a, b) {
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h))) * YD;
}

// Accepts "37.12345, -122.54321" as copied from a map app.
function parseCoords(text) {
  const m = String(text).trim().match(/^\(?\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*\)?$/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

const LAYOUTS = { all: '18 holes', front: 'Front 9', back: 'Back 9' };
const layoutHoles = l => {
  const from = l === 'back' ? 9 : 0, to = l === 'front' ? 9 : 18;
  return Array.from({ length: to - from }, (_, i) => from + i);
};

const emptyLog = () => ({ score: null, putts: null, fw: null, gir: null, pen: 0, sand: 0, shots: [] });
const hasLog = l => l.score != null || l.putts != null || l.fw != null || l.gir != null || l.pen > 0 || l.sand > 0 || l.shots.length > 0;

const autoGir = (par, l) => l.score == null || l.putts == null ? null : l.score - l.putts <= par - 2;
const girOf = (par, l) => l.gir != null ? l.gir : autoGir(par, l);

const fmtToPar = d => d === 0 ? 'E' : d > 0 ? '+' + d : String(d);
function scoreKind(score, par) {
  const d = score - par;
  return d <= -2 ? 'eagle' : d === -1 ? 'birdie' : d === 0 ? 'par' : d === 1 ? 'bogey' : 'double';
}
function scoreName(score, par) {
  if (score === 1) return 'Hole in one';
  const d = score - par;
  return { '-4': 'Condor', '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double bogey', 3: 'Triple bogey' }[d] || fmtToPar(d);
}

// "+2.1" (golf notation) and "-2.1" both mean a plus handicap, stored as -2.1.
function parseIndex(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return NaN;
  const v = /^[+-]/.test(t) ? -Math.abs(+t) : +t;
  return v >= -10 && v <= 54 ? v : NaN;
}
const num = t => String(t ?? '').trim() === '' ? null : Number(t);

// Every hole in play for a round, joined with what was logged on it.
function rows(round) {
  return layoutHoles(round.course.layout).map(i => {
    const h = round.course.holes[i], l = round.log[i];
    return { i, n: i + 1, ...h, ...l, fw: h.par > 3 ? l.fw : null, girManual: l.gir != null, gir: girOf(h.par, l) };
  });
}

function stats(rs) {
  const done = rs.filter(r => r.score != null);
  const sum = (a, f) => a.reduce((t, r) => t + f(r), 0);
  const pct = (hit, of) => ({ hit, of, pct: of ? Math.round(100 * hit / of) : null });
  const avg = a => a.length ? sum(a, r => r.score) / a.length : null;
  const fw = rs.filter(r => r.par > 3 && r.fw), gir = rs.filter(r => r.gir != null);
  const missed = done.filter(r => r.gir === false), putted = rs.filter(r => r.putts != null);
  const girPutted = putted.filter(r => r.gir === true);
  return {
    played: done.length, holes: rs.length,
    gross: sum(done, r => r.score), toPar: sum(done, r => r.score - r.par),
    fir: pct(fw.filter(r => r.fw === 'H').length, fw.length),
    gir: pct(gir.filter(r => r.gir).length, gir.length),
    scramble: pct(missed.filter(r => r.score <= r.par).length, missed.length),
    putts: sum(putted, r => r.putts), puttHoles: putted.length,
    puttsPerGir: girPutted.length ? sum(girPutted, r => r.putts) / girPutted.length : null,
    byPar: [3, 4, 5].map(p => { const a = done.filter(r => r.par === p); return { par: p, n: a.length, avg: avg(a) }; }),
    miss: { L: fw.filter(r => r.fw === 'L').length, R: fw.filter(r => r.fw === 'R').length, S: fw.filter(r => r.fw === 'S').length },
    pen: sum(rs, r => r.pen), sand: sum(rs, r => r.sand),
  };
}

const halfUp = (x, dp = 0) => { const k = 10 ** dp; return Math.floor(x * k + 0.5 + 1e-9) / k; };

/* WHS score differential = (113 / slope) x (adjusted gross score - course rating).
   Adjusted gross caps each hole: net double bogey with a Handicap Index (Rule 3.1b),
   or par + 5 without one (Rule 3.1a). Nine holes yields a 9-hole differential only. */
function differential(round) {
  const { layout, ratings } = round.course, rs = rows(round);
  const rating = num(ratings[layout].rating), slope = num(ratings[layout].slope), index = parseIndex(round.course.index);
  const nine = rs.length === 9, par = rs.reduce((t, r) => t + r.par, 0);
  const base = { nine, rating, slope };
  if (!(rating > 0) || !(slope >= 55 && slope <= 155)) return { ...base, need: 'rating' };
  if (index !== null && isNaN(index)) return { ...base, need: 'index' };
  const left = rs.filter(r => r.score == null).length;
  if (left) return { ...base, need: 'holes', left };
  let ch = null;
  if (index !== null) ch = halfUp((nine ? halfUp(index / 2, 1) : index) * slope / 113 + (rating - par));
  const rank = [...rs].sort((a, b) => a.si - b.si).map(r => r.i), n = rs.length;
  let ags = 0, cut = 0;
  for (const r of rs) {
    const k = rank.indexOf(r.i);                       // 0 = hardest hole in play
    let cap = r.par + 5;
    if (ch !== null) {
      const got = ch >= 0 ? Math.floor(ch / n) + (k < ch % n ? 1 : 0)
        : -(Math.floor(-ch / n) + (n - 1 - k < -ch % n ? 1 : 0));
      if (got < 4) cap = r.par + 2 + got;
    }
    const s = Math.min(r.score, cap);
    cut += r.score - s; ags += s;
  }
  return { ...base, ch, ags, cut, value: halfUp(113 / slope * (ags - rating), 1) };
}

const FW = { L: 'Miss left', H: 'Hit', R: 'Miss right', S: 'Short/other' };
const localDate = t => { const d = new Date(t), p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const yn = v => v == null ? '' : v ? 'Yes' : 'No';

function toCsv(round) {
  const c = round.course, r = c.ratings[c.layout];
  const cell = v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['Date', 'Course', 'Tee', 'Course Rating', 'Slope Rating', 'Hole', 'Par', 'Stroke Index', 'Score', 'To Par', 'Putts', 'Fairway', 'GIR', 'GIR Source', 'Penalties', 'Sand Shots', 'Measured Shots (yd)', 'Green Latitude', 'Green Longitude'];
  const body = rows(round).map(h => [localDate(round.startedAt), c.name, c.tee, r.rating, r.slope, h.n, h.par, h.si, h.score,
    h.score == null ? '' : h.score - h.par, h.putts, h.par === 3 ? 'N/A' : h.fw ? FW[h.fw] : '', yn(h.gir),
    h.gir == null ? '' : h.girManual ? 'Manual' : 'Auto', h.pen, h.sand, h.shots.join(' '), h.green?.lat, h.green?.lon]);
  return [head, ...body].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

function toReport(round) {
  const c = round.course, r = c.ratings[c.layout], rs = rows(round), s = stats(rs), d = differential(round);
  const pc = x => x.of ? `${x.pct}% (${x.hit}/${x.of})` : 'not recorded';
  const f = (x, n = 2) => x == null ? 'n/a' : x.toFixed(n);
  const L = ['GOLF ROUND REPORT', `Course: ${c.name}${c.tee ? ` (${c.tee} tees)` : ''}`, `Date: ${localDate(round.startedAt)}`,
    `Format: ${LAYOUTS[c.layout]}, par ${rs.reduce((t, h) => t + h.par, 0)}${r.rating ? `, rating ${r.rating}` : ''}${r.slope ? `, slope ${r.slope}` : ''}`];
  if (c.index) L.push(`Handicap Index: ${c.index}`);
  L.push(`Score: ${s.played ? `${s.gross} (${fmtToPar(s.toPar)})` : 'none yet'}, ${s.played} of ${s.holes} holes scored`);
  if (d.value != null) L.push(`${d.nine ? '9-hole score differential (not an 18-hole value)' : 'WHS score differential'}: ${d.value.toFixed(1)} (adjusted gross ${d.ags})`);
  L.push('', 'SUMMARY', `Fairways hit: ${pc(s.fir)}. Misses: left ${s.miss.L}, right ${s.miss.R}, short/other ${s.miss.S}`,
    `Greens in regulation: ${pc(s.gir)}`, `Scrambling: ${pc(s.scramble)}`,
    `Putts: ${s.putts} over ${s.puttHoles} holes. Putts per GIR: ${f(s.puttsPerGir)}`,
    `Penalty strokes: ${s.pen}. Bunker shots: ${s.sand}`,
    `Scoring average: ${s.byPar.map(p => `par 3s`.replace('3', p.par) + ` ${f(p.avg)}`).join(', ')}`, '', 'HOLE BY HOLE');
  for (const h of rs) {
    if (h.score == null && !hasLog(round.log[h.i])) { L.push(`Hole ${h.n} (par ${h.par}, SI ${h.si}): not played`); continue; }
    const p = [h.score == null ? 'no score' : `${h.score}, ${scoreName(h.score, h.par)}`];
    if (h.fw) p.push(`fairway ${FW[h.fw].toLowerCase()}`);
    if (h.gir != null) p.push(h.gir ? 'GIR' : 'missed green');
    if (h.putts != null) p.push(`${h.putts} putt${h.putts === 1 ? '' : 's'}`);
    if (h.pen) p.push(`${h.pen} penalty`);
    if (h.sand) p.push(`${h.sand} sand`);
    if (h.shots.length) p.push(`measured shots ${h.shots.join(', ')} yd`);
    L.push(`Hole ${h.n} (par ${h.par}, SI ${h.si}): ${p.join('; ')}`);
  }
  L.push('', 'Act as my golf coach. Using only the data above, tell me where I lost the most strokes, what pattern my misses show, and the two things to practice first.');
  return L.join('\n');
}

// ---------- Courses ----------
const defaultSi = i => i < 9 ? i * 2 + 1 : (i - 9) * 2 + 2;
const blankCourse = () => ({
  name: '', tee: '', index: '', layout: 'all',
  ratings: { all: { rating: '', slope: '' }, front: { rating: '', slope: '' }, back: { rating: '', slope: '' } },
  holes: Array.from({ length: 18 }, (_, i) => ({ par: 4, si: defaultSi(i), yd: null, green: null })),
  osm: null, // { id: 'way/123', name, bbox: [south, west, north, east] } once a map is linked
});
const SAMPLE = {
  ...blankCourse(), name: 'Sample Championship Course', tee: 'Championship',
  ratings: { all: { rating: '74.2', slope: '138' }, front: { rating: '36.9', slope: '136' }, back: { rating: '37.3', slope: '140' } },
  holes: [[4, 9], [5, 5], [4, 1], [3, 15], [4, 11], [4, 3], [3, 17], [5, 7], [4, 13], [4, 4], [4, 10], [3, 18], [5, 6], [4, 2], [4, 12], [3, 16], [4, 14], [5, 8]]
    .map(([par, si]) => ({ par, si, yd: null, green: null })),
};
const courseKey = c => (c.name.trim() + '|' + c.tee.trim()).toLowerCase();
