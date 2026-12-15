// VEX V5RC 2026-2027 "Override": field, game objects, rules and auton scoring.
// Source: Override Game Manual v0.1 (April 27, 2026). Positions are read from Figure FO-2 and are close, not exact:
// use the official field drawings (Appendix A) for real measurements.
// Field frame: inches, origin at the centre. +x points to the blue Alliance Station, +y to the far wall.
// Headings follow VEX: 0° faces +y, angles grow clockwise.

export const GAME = {
  name: 'Override', manual: 'Game Manual v0.1, April 27, 2026',
  field: 144, tile: 24,
  autonLen: 15, driverLen: 105, skillsLen: 60, endgame: 10,
  startSize: 18, maxFootprint: 24, maxHeight: 50, endgameMidfieldHeight: 18,
  motorWatts: 88, driveWatts: 55, airTanks: 2, psi: 100,
  plastic: { maxT: 0.070, maxA: 4, maxB: 8, maxPieces: 12 },
  points: { autoBonus: 12, alliancePin: 5, ownedYellow: 10, midfield: 8 },
  awp: { pins: 7, goals: 3, pinsPerGoal: 2 },
  mid: 25,          // Midfield: the square |x| + |y| <= 25 (a diamond in this frame)
  lineHalf: 1,      // half-width of the Autonomous Line tape pair
  pin: { d: 1.6, h: 6.5 }, cup: { d: 3.15, h: 6.5 },
};

// Quadrants: the triangles between the diagonals. Each holds two Goals and one Toggle.
export const QUAD = { top: 'blue', right: 'blue', bottom: 'red', left: 'red' };
export const quadrant = (x, y) => Math.abs(x) + Math.abs(y) <= GAME.mid ? 'mid' : Math.abs(y) > Math.abs(x) ? (y > 0 ? 'top' : 'bottom') : (x > 0 ? 'right' : 'left');
// Signed distance from the Autonomous Line (the diagonal from the red-side far corner to the blue-side near corner).
// Positive is the blue side, negative the red side.
export const lineDist = (x, y) => (x + y) / Math.SQRT2;
export const sideOf = (x, y) => Math.abs(lineDist(x, y)) <= GAME.lineHalf ? 'line' : lineDist(x, y) > 0 ? 'blue' : 'red';

export const GOALS = [
  { id: 'g-nt', x: -24, y: 48, type: 'neutral', h: 5.8 },
  { id: 'g-nl', x: -48, y: 24, type: 'neutral', h: 5.8 },
  { id: 'g-nr', x: 48, y: -24, type: 'neutral', h: 5.8 },
  { id: 'g-nb', x: 24, y: -48, type: 'neutral', h: 5.8 },
  { id: 'g-c', x: 0, y: 0, type: 'center', h: 8.7 },
  { id: 'g-rl', x: -48, y: -24, type: 'red', h: 3.25 },
  { id: 'g-rb', x: -24, y: -48, type: 'red', h: 3.25 },
  { id: 'g-bt', x: 24, y: 48, type: 'blue', h: 3.25 },
  { id: 'g-br', x: 48, y: 24, type: 'blue', h: 3.25 },
].map(g => ({ ...g, q: quadrant(g.x, g.y), r: 2.2 }));

export const TOGGLES = [
  { id: 't-top', x: 0, y: 70, q: 'top', len: 26, axis: 'x' },
  { id: 't-bottom', x: 0, y: -70, q: 'bottom', len: 26, axis: 'x' },
  { id: 't-left', x: -70, y: 0, q: 'left', len: 26, axis: 'y' },
  { id: 't-right', x: 70, y: 0, q: 'right', len: 26, axis: 'y' },
];
export const LOADERS = [
  { x: -70, y: 61, color: 'red' }, { x: -70, y: -61, color: 'red' },
  { x: 70, y: 61, color: 'blue' }, { x: 70, y: -61, color: 'blue' },
];
// Load Zones: corner rectangles marked by Alliance-coloured tape.
export const LOAD_ZONES = [
  { x0: -72, x1: -58.8, y0: 46.3, y1: 72, color: 'red' }, { x0: -72, x1: -58.8, y0: -72, y1: -46.3, color: 'red' },
  { x0: 58.8, x1: 72, y0: 46.3, y1: 72, color: 'blue' }, { x0: 58.8, x1: 72, y0: -72, y1: -46.3, color: 'blue' },
];

// Starting objects for a Head-to-Head Match (Figure FO-2). Pin colours: [top half, bottom half].
export function startObjects(skills = false) {
  const o = []; let n = 0;
  const pin = (x, y, c, extra = {}) => o.push({ id: 'p' + n++, kind: 'pin', x, y, c, ...extra });
  const cup = (x, y, extra = {}) => o.push({ id: 'c' + n++, kind: 'cup', x, y, ...extra });
  // Yellow/yellow Pins already in the neutral Goals (not for Skills: <RSC4c> all Goals start empty)
  if (!skills) for (const g of GOALS.filter(g => g.type === 'neutral' || g.type === 'center')) pin(g.x, g.y, ['yellow', 'yellow'], { goal: g.id });
  // Cup, Pin, Cup sets against each wall
  for (const [x, y, ax] of [[-24, 70, 'x'], [24, 70, 'x'], [-24, -70, 'x'], [24, -70, 'x'], [-70, 24, 'y'], [-70, -24, 'y'], [70, 24, 'y'], [70, -24, 'y']]) {
    pin(x, y, ['yellow', 'yellow']); cup(ax === 'x' ? x - 8 : x, ax === 'y' ? y - 8 : y); cup(ax === 'x' ? x + 8 : x, ax === 'y' ? y + 8 : y);
  }
  // Yellow Pins nested in Cups on the other diagonal
  for (const [x, y] of [[48, 48], [24, 24], [-24, -24], [-48, -48]]) { cup(x, y); pin(x, y, ['yellow', 'yellow'], { inCup: true }); }
  // Red/blue Pins in Cups at the corners of the Midfield
  for (const [x, y] of [[0, 24], [-24, 0], [24, 0], [0, -24]]) { cup(x, y); pin(x, y, x + y > 0 || (x === 0 && y > 0) ? ['blue', 'red'] : ['red', 'blue'], { inCup: true }); }
  // Crosses on the Autonomous Line: a Cup with four lying Pins (usable by both Alliances, <SG7b>)
  for (const [x, y] of [[-48, 48], [-24, 24], [24, -24], [48, -48]]) {
    cup(x, y, { onLine: true });
    pin(x, y + 6, ['blue', 'yellow'], { onLine: true, lying: true }); pin(x + 6, y, ['blue', 'yellow'], { onLine: true, lying: true });
    pin(x, y - 6, ['red', 'yellow'], { onLine: true, lying: true }); pin(x - 6, y, ['red', 'yellow'], { onLine: true, lying: true });
  }
  return o;
}

// Legal starting spots touching the wall on each Alliance's side (<SG1f>), one per Quadrant (<SG1d>).
export function starts(L = 18) {
  const h = L / 2;
  return [
    { id: 'red-left', name: 'Red, left wall', alliance: 'red', x: -72 + h, y: -36, heading: 90 },
    { id: 'red-bottom', name: 'Red, near wall', alliance: 'red', x: -36, y: -72 + h, heading: 0 },
    { id: 'blue-right', name: 'Blue, right wall', alliance: 'blue', x: 72 - h, y: 36, heading: 270 },
    { id: 'blue-top', name: 'Blue, far wall', alliance: 'blue', x: 36, y: 72 - h, heading: 180 },
    { id: 'skills', name: 'Skills (red left Quadrant)', alliance: 'red', x: -72 + h, y: -36, heading: 90, skills: true },
  ];
}

// Score the field at the end of the Autonomous Period for one Alliance, plus the Autonomous Win Point tasks (<SC8>).
export function scoreAuton(state, alliance, skills = false) {
  const own = c => c === alliance;
  const res = { points: 0, pins: 0, goals: 0, rows: [], awp: [] };
  const goalCount = {};
  for (const g of GOALS) {
    const ps = state.objects.filter(o => o.kind === 'pin' && o.goal === g.id && !o.held);
    for (const p of ps) {
      const halves = p.c, mine = halves.some(own) || (skills && halves.some(c => c === 'red' || c === 'blue'));
      const toggle = g.q === 'mid' ? null : state.toggles[g.q];
      const yellowOwned = halves.includes('yellow') && (g.q === 'mid' ? state.robotInMid : skills ? toggle === QUAD[g.q] : toggle === alliance);
      let pts = 0;
      if (mine && (!skills || g.q === 'mid' || halves.includes(QUAD[g.q]))) pts += GAME.points.alliancePin;
      if (yellowOwned) pts += GAME.points.ownedYellow;
      if (pts > 0) {
        res.points += pts;
        const counts = skills || g.q === 'mid' || QUAD[g.q] === alliance;   // AWP ignores Quadrants across the line
        if (counts) { res.pins++; goalCount[g.id] = (goalCount[g.id] || 0) + 1; }
        res.rows.push({ goal: g.id, pin: p.c.join('/'), pts });
      }
    }
  }
  res.goals = Object.values(goalCount).filter(c => c >= GAME.awp.pinsPerGoal).length;
  res.awp = [
    { text: `At least ${GAME.awp.pins} Pins Placed for your Alliance`, have: res.pins, need: GAME.awp.pins, ok: res.pins >= GAME.awp.pins },
    { text: `At least ${GAME.awp.goals} Goals with ${GAME.awp.pinsPerGoal}+ of your Pins`, have: res.goals, need: GAME.awp.goals, ok: res.goals >= GAME.awp.goals },
    { text: 'Robot not touching the Field Perimeter', ok: !state.touchingWall },
    { text: 'No Violations during the Autonomous Period', ok: !state.violations.length },
  ];
  return res;
}
