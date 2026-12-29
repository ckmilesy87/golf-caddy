const { useState, useEffect, useRef, useCallback } = React;
const cx = (...a) => a.filter(Boolean).join(' ');
const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();

// ---------- Storage: every change is written to localStorage straight away ----------
const KEY = 'fairway.v1.';
const read = (k, fallback) => { try { const v = localStorage.getItem(KEY + k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };
function useStored(name, fallback, onFail) {
  const [v, set] = useState(() => read(name, fallback));
  useEffect(() => {
    try { localStorage.setItem(KEY + name, JSON.stringify(v)); onFail(name, false); } catch { onFail(name, true); }
  }, [v]);
  useEffect(() => { // keep a second open tab in step instead of letting it overwrite newer scores
    const f = e => { if (e.key === KEY + name && e.newValue != null) set(JSON.parse(e.newValue)); };
    addEventListener('storage', f); return () => removeEventListener('storage', f);
  }, []);
  return [v, set];
}

// ---------- GPS ----------
const GPS_OPTS = { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 };
const toFix = p => ({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy * YD, t: Date.now() });
const gpsProblem = e => e.code === 1
  ? (framed ? 'This preview cannot use GPS. Open the app from its own web address to use the rangefinder.'
    : 'Location is blocked for this page. Tap the icon beside the web address, open Permissions and allow Location, then try again.')
  : e.code === 3 ? 'Still searching for a GPS signal. Keep the phone clear of your pocket.' : 'No GPS signal right now. Check that Location is on for this phone.';

function useGps() {
  const [on, setOn] = useState(false), [fix, setFix] = useState(null), [err, setErr] = useState('');
  const start = useCallback(() => {
    if (!window.isSecureContext) return setErr('GPS needs a secure page. Open the app from an https:// address.');
    if (!navigator.geolocation) return setErr('This browser has no GPS support.');
    setErr(''); setOn(true);
  }, []);
  useEffect(() => { // resume without a tap when permission was already given
    navigator.permissions?.query({ name: 'geolocation' }).then(p => p.state === 'granted' && start()).catch(() => {});
  }, []);
  useEffect(() => {
    if (!on) return;
    let id = null;
    const stop = () => { if (id != null) navigator.geolocation.clearWatch(id); id = null; };
    const go = () => {
      stop();
      if (document.hidden) return; // save battery while the phone is locked
      id = navigator.geolocation.watchPosition(p => { setFix(toFix(p)); setErr(''); },
        e => { setErr(gpsProblem(e)); if (e.code === 1) { setOn(false); setFix(null); } }, GPS_OPTS);
    };
    go(); document.addEventListener('visibilitychange', go);
    return () => { stop(); document.removeEventListener('visibilitychange', go); };
  }, [on]);
  // A position no more than 5 seconds old, for pinning and marking.
  const spot = useCallback(() => new Promise(res => {
    if (fix && Date.now() - fix.t < 5000) return res(fix);
    if (!window.isSecureContext || !navigator.geolocation) { start(); return res(null); }
    navigator.geolocation.getCurrentPosition(p => { const f = toFix(p); setFix(f); setErr(''); setOn(true); res(f); },
      e => { setErr(gpsProblem(e)); res(null); }, { ...GPS_OPTS, maximumAge: 0 });
  }), [fix, start]);
  return { on, fix, err, start, spot };
}

// ---------- Small pieces ----------
const Seg = ({ label, options, value, onPick, cls }) => (
  <div className={cx('seg', cls)} role="group" aria-label={label}>
    {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>{text}</button>)}
  </div>);
const Field = ({ id, label, hint, bad, ...p }) => (
  <label className="field" htmlFor={id}><span>{label}</span><input id={id} autoComplete="off" aria-invalid={!!bad || undefined} {...p} />{(bad || hint) && <small className={bad ? 'bad' : ''}>{bad || hint}</small>}</label>);
function Confirm({ children, ask, onYes, className }) {
  const [arm, setArm] = useState(false);
  useEffect(() => { if (arm) { const t = setTimeout(() => setArm(false), 4000); return () => clearTimeout(t); } }, [arm]);
  return <button type="button" className={cx(className, arm && 'danger')} onClick={() => arm ? (setArm(false), onYes()) : setArm(true)}>{arm ? ask : children}</button>;
}

// ---------- Setup ----------
function Setup({ draft, setDraft, courses, setCourses, round, past, setPast, onStart, onApply, onFinish, onOpen, goPlay, say, bag, setBag }) {
  const [tried, setTried] = useState(false);
  const set = patch => setDraft(d => ({ ...d, ...patch }));
  const rt = draft.ratings[draft.layout], idx = layoutHoles(draft.layout);
  const setRt = patch => set({ ratings: { ...draft.ratings, [draft.layout]: { ...rt, ...patch } } });
  const setPar = (i, par) => set({ holes: draft.holes.map((h, k) => k === i ? { ...h, par } : h) });
  // Picking a stroke index already in use swaps the two holes, so 1-18 stays unique.
  const setSi = (i, si) => set({ holes: draft.holes.map((h, k) => k === i ? { ...h, si } : h.si === si ? { ...h, si: draft.holes[i].si } : h) });
  const setYd = (i, t) => set({ holes: draft.holes.map((h, k) => k === i ? { ...h, yd: t.replace(/\D/g, '').slice(0, 3) === '' ? null : +t.replace(/\D/g, '').slice(0, 3) } : h) });
  const nine = draft.layout !== 'all', r = num(rt.rating), s = num(rt.slope), ix = parseIndex(draft.index);
  const bad = {
    name: tried && !draft.name.trim() ? 'Enter a course name' : '',
    rating: r !== null && !(nine ? r >= 25 && r <= 45 : r >= 50 && r <= 90) ? (nine ? 'Use the 9-hole rating, about 30 to 40' : 'Use the 18-hole rating, about 60 to 80') : '',
    slope: s !== null && !(s >= 55 && s <= 155) ? 'Slope runs from 55 to 155' : '',
    index: ix !== null && isNaN(ix) ? 'Use a number such as 14.2 or +1.5' : '',
  };
  const ok = () => {
    setTried(true);
    if (draft.name.trim() && !bad.rating && !bad.slope && !bad.index) return true;
    say('Fix the highlighted fields first'); document.getElementById('course-name').scrollIntoView({ block: 'center' }); return false;
  };
  const save = () => {
    if (!ok()) return;
    const { index, ...course } = draft, k = courseKey(draft);
    setCourses(cs => [...cs.filter(c => courseKey(c) !== k), course].sort((a, b) => a.name.localeCompare(b.name)));
    say('Course saved on this phone');
  };
  const load = c => { setDraft(d => ({ ...blankCourse(), ...structuredClone(c), index: d.index })); setTried(false); say(c.name + ' loaded'); };
  const st = round && stats(rows(round));
  return <main>
    <h1>Round setup</h1>
    {round && <section className="live">
      <div><b>{round.course.name}</b><span>{st.played ? `${fmtToPar(st.toPar)} after ${st.played} of ${st.holes} holes` : 'No scores yet'}</span></div>
      <button type="button" className="primary" onClick={goPlay}>Continue round</button>
      <Confirm className="ghost" ask="Tap again to finish" onYes={onFinish}>Finish and file round</Confirm>
    </section>}
    <section>
      <h2>Courses</h2>
      <GarnantCard onLoad={load} />
      <button type="button" className="ghost" onClick={() => load(SAMPLE)}>Load Sample Championship Course</button>
      {courses.map(c => <div className="item" key={courseKey(c)}>
        <button type="button" onClick={() => load(c)}><b>{c.name}</b><span>{c.tee || 'No tee named'}, par {c.holes.reduce((t, h) => t + h.par, 0)}, {c.holes.filter(h => h.green).length} greens pinned</span></button>
        <Confirm className="ghost" ask="Sure?" onYes={() => setCourses(cs => cs.filter(x => courseKey(x) !== courseKey(c)))}>Delete</Confirm>
      </div>)}
    </section>
    <section>
      <h2>Course details</h2>
      <Field id="course-name" label="Course name" value={draft.name} bad={bad.name} onChange={e => set({ name: e.target.value })} />
      <Field id="tee" label="Tee box" placeholder="Blue, White, Gold" value={draft.tee} onChange={e => set({ tee: e.target.value })} />
      <Seg label="Holes" options={Object.entries(LAYOUTS)} value={draft.layout} onPick={layout => set({ layout })} />
      <div className="two">
        <Field id="rating" label={nine ? '9-hole rating' : 'Course rating'} inputMode="decimal" placeholder={nine ? '35.6' : '71.3'} value={rt.rating} bad={bad.rating} onChange={e => setRt({ rating: e.target.value.replace(',', '.') })} />
        <Field id="slope" label="Slope rating" inputMode="numeric" placeholder="128" value={rt.slope} bad={bad.slope} onChange={e => setRt({ slope: e.target.value })} />
      </div>
      <Field id="index" label="Your Handicap Index (optional)" value={draft.index} placeholder="14.2" bad={bad.index} hint="Sets the WHS maximum score on each hole. Without it, each hole is capped at par + 5." onChange={e => set({ index: e.target.value })} />
    </section>
    <section>
      <h2>Holes <span className="aside">Par {idx.reduce((t, i) => t + draft.holes[i].par, 0)}</span></h2>
      <p className="note">Picking a stroke index that is already used swaps the two holes.</p>
      <div className="holes">
        <div className="hrow head"><span>Hole</span><span>Par</span><span>Yards</span><span>Index</span></div>
        {idx.map(i => <div className="hrow" key={i}>
          <b>{i + 1}</b>
          <Seg label={`Par for hole ${i + 1}`} options={[[3, '3'], [4, '4'], [5, '5']]} value={draft.holes[i].par} onPick={p => setPar(i, p)} />
          <input id={`yd-${i + 1}`} aria-label={`Yards for hole ${i + 1}`} inputMode="numeric" placeholder="yd" value={draft.holes[i].yd ?? ''} onChange={e => setYd(i, e.target.value)} />
          <select id={`si-${i + 1}`} aria-label={`Stroke index for hole ${i + 1}`} value={draft.holes[i].si} onChange={e => setSi(i, +e.target.value)}>
            {Array.from({ length: 18 }, (_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}
          </select>
        </div>)}
      </div>
      <CardJson {...{ draft, setDraft, say }} />
      <button type="button" className="ghost" onClick={save}>Save Course</button>
      {round && <button type="button" className="ghost" onClick={() => ok() && onApply()}>Apply these details to current round</button>}
      <button type="button" className="primary big" onClick={() => ok() && onStart()}>Start new round</button>
      {round && <p className="note">Your current round is filed under past rounds when you start a new one.</p>}
    </section>
    <section><Bag {...{ bag, setBag }} /></section>
    {past.length > 0 && <section>
      <h2>Past rounds</h2>
      {past.map(p => { const q = stats(rows(p)); return <div className="item" key={p.id}>
        <button type="button" onClick={() => onOpen(p)}><b>{p.course.name}</b><span>{localDate(p.startedAt)}, {q.gross} ({fmtToPar(q.toPar)}), {q.played} holes</span></button>
        <Confirm className="ghost" ask="Sure?" onYes={() => setPast(ps => ps.filter(x => x.id !== p.id))}>Delete</Confirm>
      </div>; })}
    </section>}
  </main>;
}

// ---------- Rangefinder ----------
function Rangefinder({ gps, n, green, mapped, bag, onGreen, shot, onShot, shots, onSaveShot, onDropShot, say }) {
  const [typing, setTyping] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(''), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 5000); return () => clearInterval(t); }, []);
  const { fix } = gps, old = fix && Date.now() - fix.t > 15000;
  const toGreen = fix && (green || mapped) ? Math.round(yardsBetween(fix, green || mapped)) : null;
  const walked = fix && shot ? Math.round(yardsBetween(shot, fix)) : null;
  const at = async (what, f) => { setBusy(what); const p = await gps.spot(); setBusy(''); if (p) f(p); };
  const pin = () => at('pin', p => onGreen({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) }, p.acc > 15 ? `Green pinned, but GPS was only good to ${Math.round(p.acc)} yd` : 'Green pinned'));
  const typed = e => {
    e.preventDefault();
    const c = parseCoords(text);
    if (!c) return say('Use the form 37.12345, -122.54321');
    onGreen(c, 'Green set'); setTyping(false); setText('');
  };
  return <section className="gps" aria-label="GPS rangefinder">
    <div className="yards">
      <div><span>To green center</span><strong id="to-green">{toGreen ?? '--'}<i>yd</i></strong></div>
      {shot && <div><span>This shot</span><strong id="shot-yards">{walked ?? '--'}<i>yd</i></strong></div>}
    </div>
    <p className={cx('note', gps.err && 'warn')} role="status">
      {gps.err || (!gps.on ? 'GPS is off.' : !fix ? 'Finding your position' : old ? 'Position is over 15 seconds old. Waiting for a new one.' : `GPS good to ${Math.round(fix.acc)} yd.`)}
      {!gps.err && fix && !green && !mapped && ` Hole ${n} has no green pinned yet.`}
      {!green && mapped && ' Using the green on the course map.'}
      {toGreen > 1000 && ' That is a long way off, so check this pin.'}
    </p>
    {toGreen > 0 && toGreen <= 1000 && clubText(toGreen, bag) && <p className="advice"><span>Suggested club</span><b>{clubText(toGreen, bag)}</b></p>}
    {!gps.on && <button type="button" className="primary" onClick={gps.start}>Turn on GPS</button>}
    <div className="two">
      <button type="button" className="ghost" disabled={!!busy} onClick={pin}>{busy === 'pin' ? 'Locating' : green ? 'Re-pin Green' : 'Pin Green Center'}</button>
      {shot ? <button type="button" className="primary" disabled={walked == null} onClick={() => { onSaveShot(walked); }}>Save {walked ?? '--'} yd shot</button>
        : <button type="button" className="ghost" disabled={!!busy} onClick={() => at('shot', p => { onShot({ lat: p.lat, lon: p.lon }); say('Spot marked. Walk to your ball.'); })}>{busy === 'shot' ? 'Locating' : 'Measure Shot'}</button>}
    </div>
    <div className="links">
      <button type="button" aria-expanded={typing} onClick={() => { setTyping(!typing); setText(green ? `${green.lat}, ${green.lon}` : ''); }}>Enter green coordinates</button>
      {shot && <button type="button" onClick={() => onShot(null)}>Cancel shot</button>}
    </div>
    {typing && <form onSubmit={typed}>
      <Field id="coords" label="Green latitude, longitude" placeholder="37.12345, -122.54321" value={text} hint="In Google Maps, press and hold on the green and copy the numbers." onChange={e => setText(e.target.value)} />
      <div className="two"><button type="submit" className="primary">Set green</button>
        <button type="button" className="ghost" disabled={!green} onClick={() => { onGreen(null, 'Green removed'); setTyping(false); }}>Remove pin</button></div>
    </form>}
    {shots.length > 0 && <div className="shots"><span>Shots on this hole</span>{shots.map((y, k) =>
      <Confirm key={k} ask="Remove?" onYes={() => onDropShot(k)}>{y} yd</Confirm>)}</div>}
  </section>;
}

// ---------- Hole view ----------
function Counter({ label, value, onChange, hint }) {
  return <div className="counter"><div><b>{label}</b><span>{hint}</span></div>
    <button type="button" aria-label={`Remove one: ${label}`} disabled={!value} onClick={() => onChange(value - 1)}>−</button>
    <output aria-label={label}>{value}</output>
    <button type="button" className="add" aria-label={`Add one: ${label}`} onClick={() => onChange(value + 1)}>+1</button></div>;
}
function Play({ round, hole, setHole, log, setGreen, setShot, gps, say, bag, mapped, goMap }) {
  const idx = layoutHoles(round.course.layout), pos = idx.indexOf(hole), rs = rows(round), s = stats(rs);
  const h = round.course.holes[hole], l = round.log[hole], strip = useRef(null);
  const put = patch => log(hole, patch);
  useEffect(() => {
    const bar = strip.current, b = bar?.querySelector('[aria-current]');
    if (b) bar.scrollLeft = b.offsetLeft - bar.clientWidth / 2 + b.offsetWidth / 2;
  }, [hole]);
  const go = d => {
    // Moving on from a hole with something logged keeps the default par score.
    if (d > 0 && l.score == null && hasLog(l)) { put({ score: h.par }); say(`Hole ${hole + 1} saved as par ${h.par}`); }
    setHole(idx[pos + d]); scrollTo(0, 0);
  };
  const shown = l.score ?? h.par, kind = scoreKind(shown, h.par), auto = autoGir(h.par, l), gir = girOf(h.par, l);
  const flipGir = () => {
    const next = auto == null ? (l.gir == null ? true : l.gir ? false : null) : !gir;
    put({ gir: next === auto ? null : next });
  };
  const putt = v => {
    const p = v < 4 ? (l.putts === v ? null : v) : l.putts >= 4 ? (l.putts >= 9 ? 4 : l.putts + 1) : 4;
    put({ putts: p, ...(p != null && l.score == null ? { score: h.par } : {}) });
  };
  return <main className="play">
    <header>
      <button type="button" className="nav" aria-label="Previous hole" disabled={pos === 0} onClick={() => go(-1)}><Arrow left /></button>
      <div className="now"><h1>Hole {hole + 1}</h1><p>Par {h.par}{h.yd ? <span>{h.yd} yd</span> : null}<span>Index {h.si}</span></p></div>
      <div className="total" aria-label="Score to par"><strong id="to-par">{fmtToPar(s.toPar)}</strong><span>{s.played ? `thru ${s.played}` : 'to par'}</span></div>
      <button type="button" className="nav" aria-label="Next hole" disabled={pos === idx.length - 1} onClick={() => go(1)}><Arrow /></button>
    </header>
    <nav className="strip" ref={strip} aria-label="Jump to hole">{rs.map(r => <button key={r.i} type="button" aria-label={`Hole ${r.n}${r.score != null ? `, scored ${r.score}` : ''}`} aria-current={r.i === hole ? 'true' : undefined} onClick={() => setHole(r.i)}>
      {r.n}<small className={r.score != null ? 'k-' + scoreKind(r.score, r.par) : ''}>{r.score != null ? fmtToPar(r.score - r.par) : '·'}</small></button>)}</nav>

    <button type="button" className="ghost" onClick={goMap}>See hole {hole + 1} from above</button>
    <Rangefinder key={hole} {...{ gps, say, bag, mapped }} n={hole + 1} green={h.green} onGreen={(g, msg) => setGreen(hole, g, msg)}
      shot={round.shot} onShot={setShot} shots={l.shots} onSaveShot={y => { put({ shots: [...l.shots, y] }); setShot(null); say(`${y} yd shot saved`); }}
      onDropShot={k => put({ shots: l.shots.filter((_, i) => i !== k) })} />

    <section className={cx('score', 'k-' + kind, l.score == null && 'unset')}>
      <h2>Score</h2>
      <div className="stepper">
        <button type="button" aria-label="One stroke fewer" disabled={shown <= 1} onClick={() => put({ score: shown - 1 })}>−</button>
        <button type="button" className="val" aria-label={l.score == null ? `Confirm par ${h.par}` : `Score ${shown}`} onClick={() => l.score == null && put({ score: h.par })}>
          <strong id="score">{shown}</strong><span>{l.score == null ? 'Tap to confirm par' : scoreName(shown, h.par)}</span></button>
        <button type="button" aria-label="One stroke more" disabled={shown >= 20} onClick={() => put({ score: shown + 1 })}>+</button>
      </div>
    </section>
    <section>
      <h2>Putts</h2>
      <Seg label="Putts" cls="tall" options={[[0, '0'], [1, '1'], [2, '2'], [3, '3'], [4, l.putts > 4 ? String(l.putts) : '4+']]} value={l.putts == null ? null : Math.min(l.putts, 4)} onPick={putt} />
      {l.putts != null && l.score != null && l.putts >= l.score && <p className="note warn">You have {l.putts} putts in a score of {l.score}. Check both.</p>}
    </section>
    {h.par > 3 && <section>
      <h2>Fairway</h2>
      <Seg label="Fairway" cls="tall fw" options={[['L', 'Miss Left'], ['H', 'Hit'], ['R', 'Miss Right'], ['S', 'Short / Other']]} value={l.fw} onPick={v => put({ fw: l.fw === v ? null : v })} />
    </section>}
    <section>
      <button type="button" id="gir" className={cx('gir', gir != null && (gir ? 'yes' : 'no'))} aria-pressed={gir === true} onClick={flipGir}>
        <span><b>Green in regulation</b><small>{l.gir != null ? 'Set by you' : auto == null ? 'Worked out once putts are in' : 'Worked out from score and putts. Tap to change.'}</small></span>
        <strong>{gir == null ? '--' : gir ? 'Yes' : 'No'}</strong></button>
    </section>
    <section className="counters">
      <Counter label="Penalty strokes" hint="Already part of your score" value={l.pen} onChange={pen => put({ pen })} />
      <Counter label="Bunker shots" hint="Already part of your score" value={l.sand} onChange={sand => put({ sand })} />
    </section>
    {pos < idx.length - 1 && <button type="button" className="primary big" onClick={() => go(1)}>Next: hole {idx[pos + 1] + 1}</button>}
  </main>;
}
const Arrow = ({ left }) => <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d={left ? 'M15 4 7 12l8 8' : 'M9 4l8 8-8 8'} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>;

// ---------- Scorecard and stats ----------
function Nine({ title, rs, onHole }) {
  const tot = f => rs.some(r => f(r) != null) ? rs.reduce((t, r) => t + (f(r) ?? 0), 0) : '';
  const mark = r => r.score == null ? '' : <span className={'mark m-' + scoreKind(r.score, r.par)}>{r.score}</span>;
  const fw = { L: '←', H: '●', R: '→', S: '↓' };
  return <table className="card"><thead><tr><th scope="col">Hole</th>{rs.map(r => <th scope="col" key={r.i}><button type="button" aria-label={`Open hole ${r.n}`} onClick={() => onHole(r.i)}>{r.n}</button></th>)}<th scope="col">{title}</th></tr></thead><tbody>
    <tr><th scope="row">Par</th>{rs.map(r => <td key={r.i}>{r.par}</td>)}<td>{tot(r => r.par)}</td></tr>
    {rs.some(r => r.yd) && <tr className="dim yds"><th scope="row">Yards</th>{rs.map(r => <td key={r.i}>{r.yd}</td>)}<td>{tot(r => r.yd)}</td></tr>}
    <tr className="dim"><th scope="row">Index</th>{rs.map(r => <td key={r.i}>{r.si}</td>)}<td /></tr>
    <tr className="main"><th scope="row">Score</th>{rs.map(r => <td key={r.i}>{mark(r)}</td>)}<td>{tot(r => r.score)}</td></tr>
    <tr><th scope="row">Putts</th>{rs.map(r => <td key={r.i}>{r.putts}</td>)}<td>{tot(r => r.putts)}</td></tr>
    <tr><th scope="row">FW</th>{rs.map(r => <td key={r.i} aria-label={r.fw ? FW[r.fw] : undefined}>{fw[r.fw] || ''}</td>)}<td>{rs.some(r => r.fw) ? rs.filter(r => r.fw === 'H').length : ''}</td></tr>
    <tr><th scope="row">GIR</th>{rs.map(r => <td key={r.i} aria-label={r.gir == null ? undefined : r.gir ? 'Hit' : 'Missed'}>{r.gir == null ? '' : r.gir ? '●' : '○'}</td>)}<td>{rs.some(r => r.gir != null) ? rs.filter(r => r.gir).length : ''}</td></tr>
  </tbody></table>;
}
function Differential({ round }) {
  const d = differential(round), title = d.nine ? '9-hole score differential' : 'WHS score differential';
  return <section className="diff"><div><h2>{title}</h2><strong id="diff">{d.value != null ? d.value.toFixed(1) : '--'}</strong></div>
    {d.need === 'rating' && <p className="note">Add the course rating and slope in Setup, then apply them to this round.</p>}
    {d.need === 'index' && <p className="note">The Handicap Index in Setup is not a valid number.</p>}
    {d.need === 'holes' && <p className="note">Shown when every hole has a score. {d.left} to go.</p>}
    {d.value != null && <>
      <p className="formula">(113 / {d.slope}) x ({d.ags} - {d.rating})</p>
      <p className="note">Adjusted gross score is {d.ags}{d.cut ? `, ${d.cut} below your actual score` : ''}. {d.ch !== null ? `Each hole is capped at net double bogey, using a course handicap of ${d.ch < 0 ? '+' + -d.ch : d.ch}.` : 'Each hole is capped at par + 5, the WHS limit for a player with no Handicap Index. Enter yours in Setup to cap at net double bogey.'}</p>
      {d.nine && <p className="note">This is not an 18-hole differential. The WHS turns it into one by adding an expected score for the other nine, which your handicap service does when you post.</p>}</>}
  </section>;
}
function Card({ round, onHole }) {
  const rs = rows(round), s = stats(rs), front = rs.filter(r => r.i < 9), back = rs.filter(r => r.i > 8);
  const f = (x, n = 2) => x == null ? '--' : x.toFixed(n);
  const T = (label, a) => { const q = stats(a); return <tr key={label}><th scope="row">{label}</th><td>{a.reduce((t, r) => t + r.par, 0)}</td><td className="hot">{q.played ? q.gross : ''}</td><td>{q.played ? fmtToPar(q.toPar) : ''}</td><td>{q.puttHoles ? q.putts : ''}</td></tr>; };
  return <main>
    <h1>Scorecard</h1><p className="note">{round.course.name}{round.course.tee && `, ${round.course.tee} tees`}, {localDate(round.startedAt)}. Tap a hole number to edit it.</p>
    {front.length > 0 && <Nine title="OUT" rs={front} onHole={onHole} />}
    {back.length > 0 && <Nine title="IN" rs={back} onHole={onHole} />}
    <table className="totals"><thead><tr><th scope="col"><span className="sr">Side</span></th><th scope="col">Par</th><th scope="col">Score</th><th scope="col">To par</th><th scope="col">Putts</th></tr></thead>
      <tbody>{front.length > 0 && T('OUT', front)}{back.length > 0 && T('IN', back)}{T('TOT', rs)}</tbody></table>
    <p className="key">{[['eagle', 3, 'Eagle'], ['birdie', 3, 'Birdie'], ['bogey', 5, 'Bogey'], ['double', 6, 'Double+']].map(([k, n, t]) => <span key={k}><i className={'mark m-' + k}>{n}</i>{t}</span>)}</p>
    <section><h2>Performance</h2>
      {[['Fairways hit', s.fir, 'fir'], ['Greens in regulation', s.gir, 'girp'], ['Scrambling', s.scramble, 'scr']].map(([n, x, id]) =>
        <div className="bar" key={id}><span>{n}</span><b id={id}>{x.pct == null ? '--' : x.pct + '%'}</b><div><i style={{ width: (x.pct || 0) + '%' }} /></div><small>{x.of ? `${x.hit} of ${x.of}` : id === 'scr' ? 'No missed greens yet' : 'Nothing logged yet'}</small></div>)}
      <dl><div><dt>Total putts</dt><dd id="putts">{s.puttHoles ? s.putts : '--'}</dd></div><div><dt>Putts per GIR</dt><dd id="ppg">{f(s.puttsPerGir)}</dd></div>
        {s.byPar.map(p => <div key={p.par}><dt>Par {p.par} average</dt><dd id={'avg' + p.par}>{f(p.avg)}</dd></div>)}
        <div><dt>Penalties</dt><dd>{s.pen}</dd></div></dl>
    </section>
    <Differential round={round} />
  </main>;
}

// ---------- Export ----------
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {} a.remove(); return ok;
  }
}
function Export({ round, say, onFinish }) {
  const report = toReport(round), s = stats(rows(round));
  const copy = async (t, done) => say(await copyText(t) ? done : 'Copying is blocked here. Press and hold the text below to copy it.');
  const csv = () => {
    if (framed) return copy(toCsv(round), 'CSV copied');
    const url = URL.createObjectURL(new Blob(['\ufeff' + toCsv(round)], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
    a.href = url; a.download = `golf-${localDate(round.startedAt)}-${round.course.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'round'}.csv`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); say('CSV downloaded');
  };
  return <main><h1>Export</h1>
    {s.played < s.holes && <p className="note">{s.played} of {s.holes} holes have a score so far.</p>}
    <button type="button" className="primary big" onClick={() => copy(report, 'Round report copied')}>Copy Round Report</button>
    <button type="button" className="ghost big" onClick={csv}>{framed ? 'Copy CSV' : 'Export CSV'}</button>
    <section><h2>Report preview</h2><pre id="report" tabIndex="0">{report}</pre></section>
    <Confirm className="ghost big" ask="Tap again to finish" onYes={onFinish}>Finish and file round</Confirm>
  </main>;
}

// ---------- App ----------
const TABS = [['setup', 'Setup', 'M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4'], ['play', 'Play', 'M7 21V3l11 4.5L7 12M4 21h8'], ['map', 'Map', 'M9 4 3 6.500v14L9 18l6 2.500 6-2.500v-14L15 6.500zM9 4v14M15 6.500v14'], ['card', 'Card', 'M4 4h16v16H4zM4 10h16M10 4v16'], ['export', 'Export', 'M12 15V3M7 8l5-5 5 5M4 14v6h16v-6']];
function App() {
  const [failed, setFailed] = useState({});
  const onFail = useCallback((k, bad) => setFailed(f => !!f[k] === bad ? f : { ...f, [k]: bad }), []);
  const [courses, setCourses] = useStored('courses', [], onFail);
  const [round, setRound] = useStored('round', null, onFail);
  const [past, setPast] = useStored('past', [], onFail);
  const [draft, setDraft] = useStored('draft', blankCourse(), onFail);
  const [view, setView] = useStored('view', { tab: 'setup', hole: 0 }, onFail);
  const [toast, setToast] = useState(null), gps = useGps();
  const say = useCallback((msg, undo) => setToast({ msg, undo, id: Math.random() }), []);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), toast.undo ? 7000 : 2000); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => { navigator.storage?.persist?.().catch(() => {}); }, []);
  const [bag, setBag] = useStored('bag', emptyBag(), onFail), [mapKey, setMapKey] = useStored('mapkey', '', onFail);
  const course = round ? round.course : draft, layout = useLayout(course.osm);
  const tab = round || view.tab === 'map' ? view.tab : 'setup';
  const go = (t, hole) => { setView(v => ({ tab: t, hole: hole ?? v.hole })); scrollTo(0, 0); };
  const holes = round ? layoutHoles(round.course.layout) : [], hole = holes.includes(view.hole) ? view.hole : holes[0];

  const file = r => { if (r && r.log.some(hasLog)) setPast(ps => [r, ...ps.filter(p => p.id !== r.id)]); };
  const start = () => {
    file(round);
    const course = structuredClone(draft);
    setRound({ id: Date.now().toString(36), startedAt: Date.now(), course, log: Array.from({ length: 18 }, emptyLog), shot: null });
    go('play', layoutHoles(course.layout)[0]);
  };
  const log = (i, patch) => setRound(r => ({ ...r, log: r.log.map((l, k) => k === i ? { ...l, ...patch } : l) }));
  // A pin is kept on the round, the saved course and the setup form, so it is there next time.
  const patchCourse = on => {
    const key = courseKey(course);
    if (round) setRound(r => ({ ...r, course: on(r.course) }));
    setCourses(cs => cs.map(c => courseKey(c) === key ? on(c) : c));
    setDraft(d => !round || courseKey(d) === key ? on(d) : d);
  };
  const setGreen = (i, green, msg) => {
    const before = course.holes[i].green;
    const put = g => patchCourse(c => ({ ...c, holes: c.holes.map((h, k) => k === i ? { ...h, green: g } : h) }));
    put(green); say(msg, before && (() => put(before)));
  };
  // Mid-round, the map joins the course being played. Otherwise picking a course sets it up for the next round.
  const linkCourse = ({ id, name, bbox }) => {
    const osm = { id, name, bbox };
    if (round) { const old = course.osm; patchCourse(c => ({ ...c, osm })); return say(`Map linked to ${course.name}`, () => patchCourse(c => ({ ...c, osm: old }))); }
    const old = draft, saved = courses.find(c => c.osm?.id === id), untitled = !draft.name.trim() || courseKey(draft).split('|')[0] === name.trim().toLowerCase();
    setDraft(saved ? { ...blankCourse(), ...structuredClone(saved), index: draft.index } : untitled ? { ...draft, name: draft.name.trim() || name, osm } : { ...blankCourse(), name, osm, index: draft.index });
    say(`${name} is set up for your next round`, () => setDraft(old));
  };
  const mapped = round ? mappedHole(layout.holes, hole, course.holes[hole].way).hole : null;
  const finish = () => { file(round); setRound(null); go('setup', 0); say('Round filed under past rounds'); };
  const open = p => { file(round); setPast(ps => ps.filter(x => x.id !== p.id)); setRound(p); setDraft(structuredClone(p.course)); go('card', 0); };
  return <>
    {Object.values(failed).some(Boolean) && <p className="alarm" role="alert">This browser is not saving data. Scores will be lost if you close or refresh the page.</p>}
    {tab === 'setup' && <Setup {...{ draft, setDraft, courses, setCourses, round, past, setPast, say, bag, setBag }} onStart={start} onFinish={finish} onOpen={open} goPlay={() => go('play')}
      onApply={() => { setRound(r => ({ ...r, course: structuredClone(draft) })); say('Current round updated'); }} />}
    {tab === 'play' && <Play {...{ round, hole, log, setGreen, gps, say, bag }} mapped={mapped?.hasGreen ? mapped.pin : null} goMap={() => go('map')} setHole={h => setView(v => ({ ...v, hole: h }))} setShot={shot => setRound(r => ({ ...r, shot }))} />}
    {tab === 'map' && <MapView {...{ course, layout, patchCourse, bag, gps, say, mapKey, setMapKey }} live={!!round} hole={hole} setHole={h => setView(v => ({ ...v, hole: h }))}
      onLink={linkCourse} setPin={setGreen} goPlay={() => go('play')} goSetup={() => go('setup')} />}
    {tab === 'card' && <Card round={round} onHole={h => go('play', h)} />}
    {tab === 'export' && <Export {...{ round, say }} onFinish={finish} />}
    {toast && <div className="toast" role="status" key={toast.id}>{toast.msg}{toast.undo && <button type="button" onClick={() => { toast.undo(); setToast(null); }}>Undo</button>}</div>}
    <nav className="tabs" aria-label="Sections">{TABS.map(([id, name, d]) => <button key={id} type="button" disabled={!round && id !== 'setup' && id !== 'map'} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>{name}</button>)}</nav>
  </>;
}

