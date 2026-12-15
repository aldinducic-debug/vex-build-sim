// Autonomous planner: write a routine, run it on a simulated Override field with the robot's real drive numbers,
// check it against the auton rules, and export it as VEXcode V5 or PROS + LemLib code.
import { GAME, GOALS, TOGGLES, LOADERS, LOAD_ZONES, QUAD, quadrant, lineDist, startObjects, starts, scoreAuton } from './game.js';

export const EXAMPLE = `// Red, left wall. The robot starts holding its Preload (a red/yellow Pin).
// Units: inches and degrees. Heading 0 faces the far wall, 90 faces the blue side.
speed(80);
drive(6);             // off the wall first, so the turn doesn't scrape it
driveTo(-48, -39);    // line up below the red Goal
turnTo(0);
score();              // place the Preload

driveTo(-40, -40);
turnTo(45);
intake(true);
drive(14);            // drive into the Cup with a yellow Pin and pick both up
driveTo(-33, -24);
turnTo(270);
score();              // the Cup goes on the Preload, then the yellow Pin on top
intake(false);

driveTo(-36, -8);
driveTo(-58, -8);     // in front of the left Toggle
toggle();             // set it to red: yellow Pins in this Quadrant now score for us
drive(-10);           // back off so the Toggle counts
`;

export const API = [
  ['drive(inches)', 'Drive straight. Negative drives backward.'],
  ['turn(degrees)', 'Turn on the spot. Positive turns right (clockwise).'],
  ['turnTo(heading)', 'Face a heading: 0 far wall, 90 blue side, 180 near wall, 270 red side.'],
  ['driveTo(x, y)', 'Turn toward a field point and drive to it. The field centre is 0, 0.'],
  ['intake(on)', 'true runs the intake, false stops it, -1 reverses. It grabs one Pin it drives into.'],
  ['score()', 'Place what the robot holds on the Goal in front: a Cup first if the Goal shows a Pin, then the Pin.'],
  ['toggle()', 'Push the Toggle in front of the robot to your colour.'],
  ['arm(degrees)', 'Move the arm to an angle (takes time, shown on the timeline).'],
  ['wait(seconds)', 'Do nothing for a while.'],
  ['speed(percent)', 'Top speed for the moves after it, 10 to 100.'],
  ['log(text)', 'Write a note to the timeline.'],
];

/* ---------- run the user's code in a worker, so an endless loop can't freeze the page ---------- */
const WORKER = `
const cmds = [];
const where = () => { const m = (new Error().stack || '').split('\\n').map(l => /<anonymous>:(\\d+):\\d+/.exec(l)).find(Boolean); return m ? +m[1] - 2 : 0; };
const push = (c) => { c.line = where(); cmds.push(c); if (cmds.length > 3000) throw new Error('More than 3000 commands. Is there an endless loop?'); };
const num = (v, n) => { v = Number(v); if (!isFinite(v)) throw new Error(n + ' needs a number'); return v; };
const api = {
  drive: d => push({ op: 'drive', d: num(d, 'drive') }),
  turn: a => push({ op: 'turn', a: num(a, 'turn') }),
  turnTo: h => push({ op: 'turnTo', h: num(h, 'turnTo') }),
  driveTo: (x, y) => push({ op: 'driveTo', x: num(x, 'driveTo x'), y: num(y, 'driveTo y') }),
  intake: on => push({ op: 'intake', v: on === -1 ? -1 : on ? 1 : 0 }),
  score: () => push({ op: 'score' }),
  toggle: () => push({ op: 'toggle' }),
  arm: d => push({ op: 'arm', d: num(d, 'arm') }),
  wait: s => push({ op: 'wait', s: Math.max(0, num(s, 'wait')) }),
  speed: p => push({ op: 'speed', p: Math.min(100, Math.max(10, num(p, 'speed'))) }),
  log: t => push({ op: 'log', t: String(t) }),
};
onmessage = e => {
  try { new Function(...Object.keys(api), e.data)(...Object.values(api)); postMessage({ ok: true, cmds }); }
  catch (err) { const m = /<anonymous>:(\\d+):\\d+/.exec(err.stack || ''); postMessage({ ok: false, msg: err.message, line: m ? +m[1] - 2 : 0 }); }
};`;
export function compile(code) {
  return new Promise(res => {
    const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
    const w = new Worker(url); URL.revokeObjectURL(url);
    const kill = setTimeout(() => { w.terminate(); res({ ok: false, msg: 'Your code ran for over 2 seconds without finishing. Is there an endless loop?' }); }, 2000);
    w.onmessage = e => { clearTimeout(kill); w.terminate(); res(e.data); };
    w.onerror = e => { clearTimeout(kill); w.terminate(); res({ ok: false, msg: e.message, line: e.lineno ? e.lineno - 2 : 0 }); e.preventDefault(); };
    w.postMessage(code);
  });
}

/* ---------- simulate ---------- */
// bot: { W, L, v (in/s), a (in/s²), w (deg/s), al (deg/s²), intake: bool, intakeBack: bool, armRate (deg/s) }
export function simulate(cmds, bot, start) {
  const skills = !!start.skills, alliance = start.alliance, limit = skills ? GAME.skillsLen : GAME.autonLen;
  const objects = startObjects(skills);
  const preload = { id: 'preload', kind: 'pin', x: 0, y: 0, c: alliance === 'red' ? ['red', 'yellow'] : ['blue', 'yellow'], held: true };
  objects.push(preload);
  const S = { t: 0, x: start.x, y: start.y, h: start.heading, spd: 1, intake: 0, arm: 0, held: { pin: 'preload', cup: null }, toggles: { top: 'yellow', bottom: 'yellow', left: 'yellow', right: 'yellow' }, violations: [], warnings: [], events: [], resolved: [] };
  const frames = [{ t: 0, x: S.x, y: S.y, h: S.h, line: 0, arm: 0 }];
  const byId = new Map(objects.map(o => [o.id, o]));
  const fwd = h => [Math.sin(h * Math.PI / 180), Math.cos(h * Math.PI / 180)];
  const corners = (x, y, h) => {
    const [fx, fy] = fwd(h), sx = fy, sy = -fx, hl = bot.L / 2, hw = bot.W / 2, out = [];
    for (const [a, b] of [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw], [hl, 0], [-hl, 0], [0, hw], [0, -hw]]) out.push([x + fx * a + sx * b, y + fy * a + sy * b]);
    return out;
  };
  const flagged = new Set();
  const flag = (list, key, text, line) => { if (flagged.has(key)) return; flagged.add(key); list.push({ t: +S.t.toFixed(2), text, line }); };
  let line = 0, out = false;
  const check = () => {
    const cs = corners(S.x, S.y, S.h);
    if (!skills) for (const [px, py] of cs) {
      const d = alliance === 'red' ? lineDist(px, py) : -lineDist(px, py);
      if (d > GAME.lineHalf && Math.abs(px) + Math.abs(py) > GAME.mid) { flag(S.violations, 'line', 'Crossed the Autonomous Line (<SG7>). The opponents get the Autonomous Bonus and Win Point.', line); break; }
    }
    // keep inside the field
    let hit = false;
    for (const [px, py] of cs) {
      const ox = Math.max(0, Math.abs(px) - 72.05), oy = Math.max(0, Math.abs(py) - 72.05);
      if (ox > 0) { S.x -= Math.sign(px) * ox; hit = true; } if (oy > 0) { S.y -= Math.sign(py) * oy; hit = true; }
    }
    if (hit) flag(S.warnings, 'wall' + line, 'Drove into the field wall here. A real robot would stall or slide.', line);
    for (const g of GOALS) if (inBox(g.x, g.y, g.r)) flag(S.warnings, 'goal' + g.id + line, `Bumped into the ${goalName(g)}.`, line);
    // intake: grab one Pin (and the Cup it sits in) that the intake side touches
    if (S.intake > 0 && bot.intake && !S.held.pin) {
      const [fx, fy] = fwd(S.h), dir = bot.intakeBack ? -1 : 1;
      for (const o of objects) {
        if (o.kind !== 'pin' || o.held || o.goal || o.placed) continue;
        const dx = o.x - S.x, dy = o.y - S.y, f = (dx * fx + dy * fy) * dir, s = Math.abs(dx * fy - dy * fx);
        if (f > bot.L / 2 - 2 && f < bot.L / 2 + 2.5 && s < bot.W / 2 * 0.7) {
          if (!skills && sideOfObj(o) === opp(alliance)) { flag(S.violations, 'objopp', 'Took a game object from the opponents’ side of the Autonomous Line (<SG7>).', line); }
          o.held = true; S.held.pin = o.id; S.events.push({ t: S.t, type: 'pick', id: o.id });
          if (o.inCup) { const c = objects.find(q => q.kind === 'cup' && !q.held && !q.goal && Math.hypot(q.x - o.x, q.y - o.y) < 0.5); if (c && !S.held.cup) { c.held = true; S.held.cup = c.id; S.events.push({ t: S.t, type: 'pick', id: c.id }); } }
          break;
        }
      }
    }
    frames.push({ t: +S.t.toFixed(3), x: S.x, y: S.y, h: S.h, line, arm: S.arm });
  };
  const inBox = (px, py, r) => {
    const [fx, fy] = fwd(S.h), dx = px - S.x, dy = py - S.y, f = dx * fx + dy * fy, s = dx * fy - dy * fx;
    return Math.abs(f) < bot.L / 2 + r - 0.3 && Math.abs(s) < bot.W / 2 + r - 0.3;
  };
  const DT = 0.02;
  const profile = (dist, vmax, acc) => { const tA = vmax / acc, dA = acc * tA * tA / 2; return dist >= 2 * dA ? { T: 2 * tA + (dist - 2 * dA) / vmax, tA, vmax, acc } : (tA2 => ({ T: 2 * tA2, tA: tA2, vmax: acc * tA2, acc }))(Math.sqrt(dist / acc)); };
  const posAt = (p, t) => t < p.tA ? p.acc * t * t / 2 : t < p.T - p.tA ? p.acc * p.tA * p.tA / 2 + p.vmax * (t - p.tA) : (p => p.acc * p.tA * p.tA + p.vmax * (p.T - 2 * p.tA) - p.acc * (p.T - t) ** 2 / 2)(p);
  const move = d => {
    const sgn = Math.sign(d), p = profile(Math.abs(d), bot.v * S.spd, bot.a), x0 = S.x, y0 = S.y, [fx, fy] = fwd(S.h);
    for (let t = DT; ; t += DT) { const tt = Math.min(t, p.T), s = posAt(p, tt) * sgn; S.x = x0 + fx * s; S.y = y0 + fy * s; S.t += DT; check(); if (tt >= p.T || S.t >= limit) break; }
  };
  const rotate = a => {
    if (Math.abs(a) < 0.05) return;
    const sgn = Math.sign(a), p = profile(Math.abs(a), bot.w * S.spd, bot.al), h0 = S.h;
    for (let t = DT; ; t += DT) { const tt = Math.min(t, p.T); S.h = norm(h0 + posAt(p, tt) * sgn); S.t += DT; check(); if (tt >= p.T || S.t >= limit) break; }
  };
  const idle = s => { for (let t = 0; t < s && S.t < limit; t += DT) { S.t += DT; check(); } };
  const goalAhead = () => {
    const [fx, fy] = fwd(S.h), dir = bot.intakeBack ? -1 : 1;
    let best = null;
    for (const g of GOALS) { const dx = g.x - S.x, dy = g.y - S.y, f = (dx * fx + dy * fy) * dir, s = Math.abs(dx * fy - dy * fx); if (f > bot.L / 2 - 2 && f < bot.L / 2 + 8 && s < 5 && (!best || f < best.f)) best = { g, f }; }
    return best?.g;
  };
  const stackTop = g => { const st = objects.filter(o => o.goal === g.id).sort((a, b) => a.z - b.z); return st[st.length - 1]; };
  const place = (o, g) => { const top = stackTop(g); o.held = false; o.goal = g.id; o.placed = true; o.x = g.x; o.y = g.y; o.z = (top?.z || 0) + 1; S.events.push({ t: S.t, type: 'place', id: o.id, goal: g.id }); };

  for (const c of cmds) {
    if (S.t >= limit) { out = true; flag(S.warnings, 'time', `Time ran out at ${limit} s. Line ${c.line} and later did not run.`, c.line); break; }
    line = c.line;
    const t0 = S.t, p0 = [S.x, S.y, S.h];
    switch (c.op) {
      case 'drive': move(c.d); break;
      case 'turn': rotate(c.a); break;
      case 'turnTo': rotate(shortest(S.h, c.h)); break;
      case 'driveTo': { const dx = c.x - S.x, dy = c.y - S.y, dist = Math.hypot(dx, dy); if (dist > 0.05) { rotate(shortest(S.h, Math.atan2(dx, dy) * 180 / Math.PI)); move(dist); } break; }
      case 'intake': if (!bot.intake && c.v) flag(S.warnings, 'nointake', 'intake() was called but the robot check says there is no intake.', line); S.intake = c.v; idle(0.05); break;
      case 'score': {
        const g = goalAhead();
        if (!g) { flag(S.warnings, 'noscore' + line, 'score(): no Goal in front of the robot. Face a Goal and get within a few inches.', line); idle(0.2); break; }
        if (!skills && g.type !== 'neutral' && g.type !== 'center' && g.type !== alliance) flag(S.violations, 'sg9', `Touched the opponents’ Goal (<SG9>).`, line);
        if (!skills && QUAD[g.q] && QUAD[g.q] !== alliance) flag(S.violations, 'goalopp', 'Scored in a Goal on the opponents’ side of the Autonomous Line (<SG7>).', line);
        let did = false;
        const top = stackTop(g);
        if (S.held.cup && top && top.kind === 'pin') { place(byId.get(S.held.cup), g); S.held.cup = null; did = true; }
        const top2 = stackTop(g);
        if (S.held.pin && (!top2 || top2.kind === 'cup')) { place(byId.get(S.held.pin), g); S.held.pin = null; did = true; }
        else if (S.held.pin) flag(S.warnings, 'stack' + line, `score(): the ${goalName(g)} already shows a Pin. Put a Cup on it first, then the Pin.`, line);
        if (!S.held.pin && !did) flag(S.warnings, 'empty' + line, 'score(): the robot is not holding anything.', line);
        idle(0.35); break;
      }
      case 'toggle': {
        const [fx, fy] = fwd(S.h); let hit = null;
        for (const tg of TOGGLES) { const dx = tg.x - S.x, dy = tg.y - S.y, f = dx * fx + dy * fy, s = Math.abs(dx * fy - dy * fx); if (f > 0 && f < bot.L / 2 + 6 && s < tg.len / 2 + bot.W / 2) hit = tg; }
        if (!hit) { flag(S.warnings, 'notog' + line, 'toggle(): no Toggle in front. Toggles sit on the middle of each wall; drive up to one.', line); idle(0.2); break; }
        if (!skills && QUAD[hit.q] !== alliance) flag(S.violations, 'togopp', 'Touched a Toggle on the opponents’ side of the Autonomous Line (<SG7>).', line);
        S.toggles[hit.q] = alliance; S.events.push({ t: S.t, type: 'toggle', q: hit.q, to: alliance }); idle(0.35); break;
      }
      case 'arm': { const dd = Math.abs(c.d - S.arm), T = dd / (bot.armRate || 150); const a0 = S.arm; for (let t = 0; t < T && S.t < limit; t += DT) { S.arm = a0 + (c.d - a0) * Math.min(1, t / T); S.t += DT; check(); } S.arm = c.d; break; }
      case 'wait': idle(c.s); break;
      case 'speed': S.spd = c.p / 100; break;
      case 'log': S.events.push({ t: S.t, type: 'log', text: c.t, line }); break;
    }
    S.resolved.push({ ...c, t0, t1: S.t, from: p0, to: [S.x, S.y, S.h] });
  }
  const end = corners(S.x, S.y, S.h);
  S.touchingWall = end.some(([px, py]) => Math.abs(px) > 71.5 || Math.abs(py) > 71.5);
  S.robotInMid = end.some(([px, py]) => Math.abs(px) + Math.abs(py) <= GAME.mid) || Math.abs(S.x) + Math.abs(S.y) <= GAME.mid;
  for (const tg of TOGGLES) { const dx = tg.x - S.x, dy = tg.y - S.y; if (S.toggles[tg.q] !== 'yellow' && Math.hypot(dx, dy) < bot.L / 2 + 3) flag(S.warnings, 'togtouch', 'The robot ends touching a Toggle, so it does not count (<SC4b>). Back away.', line); }
  const score = scoreAuton({ objects, toggles: S.toggles, robotInMid: S.robotInMid, touchingWall: S.touchingWall, violations: S.violations }, alliance, skills);
  if (!skills && S.robotInMid) score.mid = true;
  return { frames, events: S.events, violations: S.violations, warnings: S.warnings, score, T: S.t, limit, out, resolved: S.resolved, skills, alliance, toggles: S.toggles, final: { x: S.x, y: S.y, h: S.h } };
}
const norm = h => ((h % 360) + 360) % 360;
const shortest = (from, to) => { let d = norm(to) - norm(from); if (d > 180) d -= 360; if (d < -180) d += 360; return d; };
const opp = a => a === 'red' ? 'blue' : 'red';
const sideOfObj = o => o.onLine ? 'line' : lineDist(o.x, o.y) > GAME.lineHalf ? 'blue' : lineDist(o.x, o.y) < -GAME.lineHalf ? 'red' : 'line';
const goalName = g => g.type === 'center' ? 'centre Goal' : g.type === 'neutral' ? 'neutral Goal' : `${g.type} Goal`;

/* ---------- draw the field at time t ---------- */
const COL = { red: '#e5484d', blue: '#3d8bfd', yellow: '#f4c430', tile: '#4a4d53', tile2: '#45484e' };
export function draw(ctx, W, H, sim, t, bot, start) {
  const s = Math.min(W, H) / 152, cx = W / 2, cy = H / 2;
  const X = x => cx + x * s, Y = y => cy - y * s;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#2a2c30'; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { ctx.fillStyle = (i + j) % 2 ? COL.tile : COL.tile2; ctx.fillRect(X(-72 + i * 24), Y(72 - j * 24), 24 * s + 0.5, 24 * s + 0.5); }
  // Quadrant tint
  const tri = (pts, c) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.closePath(); ctx.fillStyle = c; ctx.fill(); };
  tri([[-72, 72], [72, 72], [0, 0]], 'rgba(61,139,253,.07)'); tri([[72, 72], [72, -72], [0, 0]], 'rgba(61,139,253,.07)');
  tri([[-72, -72], [72, -72], [0, 0]], 'rgba(229,72,77,.07)'); tri([[-72, 72], [-72, -72], [0, 0]], 'rgba(229,72,77,.07)');
  // Load Zones
  for (const z of LOAD_ZONES) { ctx.strokeStyle = COL[z.color]; ctx.lineWidth = 2; ctx.strokeRect(X(z.x0), Y(z.y1), (z.x1 - z.x0) * s, (z.y1 - z.y0) * s); }
  // tape
  ctx.strokeStyle = '#f2f2f2'; ctx.lineWidth = Math.max(1.5, s * 0.7);
  const seg = (a, b, o = 0) => { const n = [o / Math.SQRT2, -o / Math.SQRT2]; ctx.beginPath(); ctx.moveTo(X(a[0] + n[0]), Y(a[1] - n[1])); ctx.lineTo(X(b[0] + n[0]), Y(b[1] - n[1])); ctx.stroke(); };
  for (const o of [-GAME.lineHalf, GAME.lineHalf]) { seg([-58.8, 58.8], [-12.5, 12.5], o); seg([12.5, -12.5], [58.8, -58.8], o); }
  seg([-58.8, -58.8], [-12.5, -12.5]); seg([12.5, 12.5], [58.8, 58.8]);
  ctx.beginPath(); [[0, 25], [25, 0], [0, -25], [-25, 0]].forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.closePath(); ctx.stroke();
  // perimeter and Alliance Stations
  ctx.strokeStyle = '#8b9099'; ctx.lineWidth = 3; ctx.strokeRect(X(-72), Y(72), 144 * s, 144 * s);
  ctx.fillStyle = COL.red; ctx.fillRect(X(-75.5), Y(40), 2.5 * s, 80 * s); ctx.fillStyle = COL.blue; ctx.fillRect(X(73), Y(40), 2.5 * s, 80 * s);
  // state at time t
  const st = stateAt(sim, t, start);
  for (const tg of TOGGLES) { ctx.fillStyle = COL[st.toggles[tg.q]] || COL.yellow; const w = tg.axis === 'x' ? tg.len : 2.2, h = tg.axis === 'y' ? tg.len : 2.2; ctx.fillRect(X(tg.x - w / 2 + (tg.axis === 'y' ? Math.sign(tg.x) * 1.5 : 0)), Y(tg.y + h / 2 + (tg.axis === 'x' ? Math.sign(tg.y) * 1.5 : 0)), w * s, h * s); }
  for (const l of LOADERS) { ctx.fillStyle = '#d9dce1'; ctx.fillRect(X(l.x - 2.5), Y(l.y + 2.5), 5 * s, 5 * s); ctx.strokeStyle = COL[l.color]; ctx.lineWidth = 2; ctx.strokeRect(X(l.x - 2.5), Y(l.y + 2.5), 5 * s, 5 * s); }
  for (const g of GOALS) {
    const r = (g.type === 'center' ? 3.2 : 2.4) * s; ctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = Math.PI / 8 + k * Math.PI / 4; ctx.lineTo(X(g.x) + r * Math.cos(a), Y(g.y) + r * Math.sin(a)); }
    ctx.closePath(); ctx.fillStyle = g.type === 'red' ? COL.red : g.type === 'blue' ? COL.blue : '#15161a'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.stroke();
    const n = st.inGoal[g.id] || 0; if (n) { ctx.fillStyle = '#fff'; ctx.font = `600 ${Math.max(10, 2.6 * s)}px Inter,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(n, X(g.x), Y(g.y) + 0.3 * s); }
  }
  for (const o of st.objects) if (!o.goal && !o.held && o.kind === 'cup') { ctx.beginPath(); ctx.arc(X(o.x), Y(o.y), GAME.cup.d / 2 * s, 0, 7); ctx.fillStyle = 'rgba(200,204,210,.35)'; ctx.fill(); ctx.strokeStyle = '#c8ccd2'; ctx.lineWidth = 1.2; ctx.stroke(); }
  for (const o of st.objects) if (!o.goal && !o.held && o.kind === 'pin') pinDot(ctx, X(o.x), Y(o.y), GAME.pin.d / 2 * s + 0.5, o.c);
  // path so far
  const fr = sim ? sim.frames : [], col = start.alliance === 'red' ? COL.red : COL.blue;
  if (fr.length) {
    ctx.strokeStyle = col; ctx.globalAlpha = 0.25; ctx.lineWidth = 2; ctx.beginPath(); fr.forEach((f, i) => i ? ctx.lineTo(X(f.x), Y(f.y)) : ctx.moveTo(X(f.x), Y(f.y))); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.beginPath(); for (const f of fr) { if (f.t > t) break; ctx.lineTo(X(f.x), Y(f.y)); } ctx.stroke();
  }
  // robot
  const p = poseAt(sim, t, start);
  ctx.save(); ctx.translate(X(p.x), Y(p.y)); ctx.rotate(p.h * Math.PI / 180);
  ctx.fillStyle = 'rgba(30,32,36,.85)'; ctx.strokeStyle = col; ctx.lineWidth = 2.5;
  ctx.fillRect(-bot.W / 2 * s, -bot.L / 2 * s, bot.W * s, bot.L * s); ctx.strokeRect(-bot.W / 2 * s, -bot.L / 2 * s, bot.W * s, bot.L * s);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -bot.L / 2 * s + 2); ctx.lineTo(-3 * s, -bot.L / 2 * s + 4.5 * s); ctx.lineTo(3 * s, -bot.L / 2 * s + 4.5 * s); ctx.closePath(); ctx.fill();
  if (bot.intake) { ctx.fillStyle = '#3fb86b'; const y = bot.intakeBack ? bot.L / 2 * s - 2 : -bot.L / 2 * s; ctx.fillRect(-bot.W / 2 * s * 0.7, y, bot.W * s * 0.7, 2); }
  const held = st.objects.filter(o => o.held);
  held.forEach((o, i) => { const y = (bot.intakeBack ? 1 : -1) * (bot.L / 2 - 2.5) * s; if (o.kind === 'cup') { ctx.beginPath(); ctx.arc(0, y, GAME.cup.d / 2 * s, 0, 7); ctx.strokeStyle = '#c8ccd2'; ctx.lineWidth = 1.5; ctx.stroke(); } else pinDot(ctx, 0, y, GAME.pin.d / 2 * s + 0.5, o.c); });
  ctx.restore();
  return { p, st };
}
function pinDot(ctx, x, y, r, c) {
  ctx.beginPath(); ctx.arc(x, y, r, Math.PI / 2, Math.PI * 1.5); ctx.fillStyle = COL[c[0]]; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2); ctx.fillStyle = COL[c[1]]; ctx.fill();
  ctx.strokeStyle = '#111'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
}
export function poseAt(sim, t, start) {
  const fr = sim?.frames; if (!fr?.length) return { x: start.x, y: start.y, h: start.heading, line: 0 };
  let lo = 0, hi = fr.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= t) lo = m; else hi = m - 1; }
  return fr[lo];
}
// Replay pick/place/toggle events up to time t.
export function stateAt(sim, t, start) {
  const objects = startObjects(!!start.skills).map(o => ({ ...o }));
  objects.push({ id: 'preload', kind: 'pin', c: start.alliance === 'red' ? ['red', 'yellow'] : ['blue', 'yellow'], held: true, x: 0, y: 0 });
  const by = new Map(objects.map(o => [o.id, o])), toggles = { top: 'yellow', bottom: 'yellow', left: 'yellow', right: 'yellow' };
  for (const e of sim?.events || []) {
    if (e.t > t) break;
    const o = by.get(e.id);
    if (e.type === 'pick' && o) o.held = true;
    if (e.type === 'place' && o) { o.held = false; o.goal = e.goal; }
    if (e.type === 'toggle') toggles[e.q] = e.to;
  }
  const inGoal = {}; for (const o of objects) if (o.goal && o.kind === 'pin') inGoal[o.goal] = (inGoal[o.goal] || 0) + 1;
  return { objects, toggles, inGoal };
}

/* ---------- export ---------- */
const f1 = v => (Math.round(v * 10) / 10).toString();
export function toVEXcode(sim, start, bot) {
  const L = [`// Autonomous routine exported from VEX build sim (Override, ${start.name}).`,
    '// Uses a VEXcode V5 Drivetrain with an Inertial Sensor, plus Intake and Arm motors.',
    '// Check device names, ports and directions before you run it. score() and toggle() need your own code.',
    '', 'void scorePin() {', '  // TODO: release the Pin / Cup with your mechanism', '  Intake.spinFor(reverse, 1, turns);', '}', '',
    'void autonomous(void) {', `  Drivetrain.setHeading(${f1(start.heading)}, degrees);`, '  Drivetrain.setDriveVelocity(100, percent);', '  Drivetrain.setTurnVelocity(100, percent);'];
  for (const c of sim.resolved) {
    const dh = c.to[2], dist = Math.hypot(c.to[0] - c.from[0], c.to[1] - c.from[1]);
    switch (c.op) {
      case 'drive': L.push(`  Drivetrain.driveFor(${c.d >= 0 ? 'forward' : 'reverse'}, ${f1(Math.abs(c.d))}, inches);`); break;
      case 'turn': L.push(`  Drivetrain.turnFor(${c.a >= 0 ? 'right' : 'left'}, ${f1(Math.abs(c.a))}, degrees);`); break;
      case 'turnTo': L.push(`  Drivetrain.turnToHeading(${f1(norm(c.h))}, degrees);`); break;
      case 'driveTo': L.push(`  Drivetrain.turnToHeading(${f1(dh)}, degrees);  // toward (${f1(c.x)}, ${f1(c.y)})`, `  Drivetrain.driveFor(forward, ${f1(dist)}, inches);`); break;
      case 'intake': L.push(c.v ? `  Intake.spin(${c.v > 0 ? 'forward' : 'reverse'});` : '  Intake.stop();'); break;
      case 'score': L.push('  scorePin();'); break;
      case 'toggle': L.push('  Drivetrain.driveFor(forward, 2, inches);  // push the Toggle'); break;
      case 'arm': L.push(`  Arm.spinToPosition(${f1(c.d * (bot.armRatio || 1))}, degrees);`); break;
      case 'wait': L.push(`  wait(${f1(c.s)}, seconds);`); break;
      case 'speed': L.push(`  Drivetrain.setDriveVelocity(${c.p}, percent);`, `  Drivetrain.setTurnVelocity(${c.p}, percent);`); break;
      case 'log': L.push(`  // ${c.t}`); break;
    }
  }
  L.push('}'); return L.join('\n');
}
export function toLemLib(sim, start, bot) {
  const ms = s => Math.max(500, Math.ceil(s * 1.6 * 10) * 100);
  const L = [`// Autonomous routine exported from VEX build sim (Override, ${start.name}).`,
    '// PROS + LemLib. Field coordinates in inches with (0, 0) at the field centre, heading 0 toward the far wall.',
    '// Assumes `chassis` (lemlib::Chassis), `intake` and `arm` (pros::Motor) exist. Tune timeouts after testing.',
    '', 'void scorePin() {', '  // TODO: release the Pin / Cup with your mechanism', '  intake.move_relative(-360, 200);', '  pros::delay(350);', '}', '',
    'void autonomous() {', `  chassis.setPose(${f1(start.x)}, ${f1(start.y)}, ${f1(start.heading)});`];
  let maxSpeed = 127;
  for (const c of sim.resolved) {
    const [x, y, h] = c.to, dt = c.t1 - c.t0;
    switch (c.op) {
      case 'drive': L.push(`  chassis.moveToPoint(${f1(x)}, ${f1(y)}, ${ms(dt)}, {.forwards = ${c.d >= 0}, .maxSpeed = ${maxSpeed}});`, '  chassis.waitUntilDone();'); break;
      case 'turn': case 'turnTo': L.push(`  chassis.turnToHeading(${f1(h)}, ${ms(dt)}, {.maxSpeed = ${maxSpeed}});`, '  chassis.waitUntilDone();'); break;
      case 'driveTo': L.push(`  chassis.turnToPoint(${f1(c.x)}, ${f1(c.y)}, ${ms(dt / 2)});`, `  chassis.moveToPoint(${f1(c.x)}, ${f1(c.y)}, ${ms(dt)}, {.maxSpeed = ${maxSpeed}});`, '  chassis.waitUntilDone();'); break;
      case 'intake': L.push(`  intake.move(${c.v * 127});`); break;
      case 'score': L.push('  scorePin();'); break;
      case 'toggle': L.push(`  chassis.moveToPoint(${f1(x + Math.sin(h * Math.PI / 180) * 2)}, ${f1(y + Math.cos(h * Math.PI / 180) * 2)}, 600);  // push the Toggle`, '  chassis.waitUntilDone();'); break;
      case 'arm': L.push(`  arm.move_absolute(${f1(c.d * (bot.armRatio || 1))}, 100);`, `  pros::delay(${Math.round(dt * 1000)});`); break;
      case 'wait': L.push(`  pros::delay(${Math.round(c.s * 1000)});`); break;
      case 'speed': maxSpeed = Math.round(c.p * 1.27); break;
      case 'log': L.push(`  // ${c.t}`); break;
    }
  }
  L.push('}'); return L.join('\n');
}
export { starts, GAME };
