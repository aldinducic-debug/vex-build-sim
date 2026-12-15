// Auton mode: code editor, field playback, results and export.
import * as AU from './auton.js';
import { GOALS } from './game.js';
const QN = { top: 'far', bottom: 'near', left: 'left', right: 'right', mid: 'centre' };
const goalLabel = id => { const g = GOALS.find(x => x.id === id); if (!g) return id; return g.type === 'center' ? 'Centre Goal' : `${g.type[0].toUpperCase() + g.type.slice(1)} Goal, ${QN[g.q] || g.q} Quadrant`; };

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const OPC = { drive: '#4c8dff', driveTo: '#4c8dff', turn: '#9b7bff', turnTo: '#9b7bff', intake: '#3fb86b', score: '#f0b429', toggle: '#f08c29', arm: '#e05fd0', wait: '#5d636d', speed: '#5d636d', log: '#5d636d' };

export function initAuton({ getBot, store, save, copyText }) {
  const cv = $('#a-c'), ctx = cv.getContext('2d'), ta = $('#a-code'), gut = $('#a-gut'), hl = $('#a-hl');
  let sim = null, t = 0, playing = false, last = 0, bot = null, start = null, err = null, dirty = true, shown = false;
  let loadedFor = null;

  /* editor */
  const gutter = () => { const n = ta.value.split('\n').length; gut.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n') + '\n'; gut.scrollTop = ta.scrollTop; markLine(); };
  let curLine = 0;
  function markLine(line = curLine, isErr = false) {
    curLine = line;
    if (!line) { hl.style.display = 'none'; return; }
    hl.style.display = 'block'; hl.classList.toggle('err', isErr || (err && err.line === line));
    hl.style.top = (10 + (line - 1) * 20 - ta.scrollTop) + 'px';
  }
  ta.addEventListener('input', () => { gutter(); dirty = true; err = null; store().code = ta.value; save(); });
  ta.addEventListener('scroll', () => { gut.scrollTop = ta.scrollTop; markLine(); });
  ta.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); return; }
    if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const a = ta.selectionStart; ta.setRangeText('  ', a, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
  });
  const goLine = n => { const lines = ta.value.split('\n'); let p = 0; for (let i = 0; i < n - 1 && i < lines.length; i++) p += lines[i].length + 1; ta.focus(); ta.setSelectionRange(p, p + (lines[n - 1] || '').length); ta.scrollTop = Math.max(0, (n - 4) * 20); markLine(n); };

  /* start positions and robot */
  function setup() {
    bot = getBot();
    const list = AU.starts(bot.L), sel = $('#a-start');
    sel.innerHTML = list.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    sel.value = list.some(s => s.id === store().start) ? store().start : list[0].id;
    start = list.find(s => s.id === sel.value);
    $('#a-bot').textContent = `Robot ${bot.W.toFixed(1)} × ${bot.L.toFixed(1)} in, ${(bot.v / 12).toFixed(1)} ft/s, ${bot.intake ? 'intake on the ' + (bot.intakeBack ? 'back' : 'front') : 'no intake'}${bot.fromCheck ? ' (from Robot check)' : ' (no robot yet: defaults)'}`;
  }
  $('#a-start').onchange = e => { store().start = e.target.value; save(); setup(); run(); };

  /* canvas */
  function size() {
    const box = cv.parentElement.getBoundingClientRect(), s = Math.max(200, Math.floor(Math.min(box.width, box.height)));
    const dpr = Math.min(2, devicePixelRatio || 1);
    cv.style.width = cv.style.height = s + 'px'; cv.width = cv.height = Math.round(s * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); frame();
  }
  new ResizeObserver(() => shown && size()).observe(cv.parentElement);
  function frame() {
    if (!start) return;
    const s = cv.width / (Math.min(2, devicePixelRatio || 1));
    const { p, st: state } = AU.draw(ctx, s, s, sim, t, bot, start);
    const lim = sim ? sim.limit : (start.skills ? 60 : 15);
    $('#a-time').textContent = `${t.toFixed(1)} / ${lim} s`;
    $('#a-t').max = lim; $('#a-t').value = t;
    const held = state.objects.filter(o => o.held).map(o => o.kind === 'cup' ? 'Cup' : o.c.join('/') + ' Pin');
    $('#a-hud').textContent = `x ${p.x.toFixed(1)}  y ${p.y.toFixed(1)}  heading ${Math.round(p.h)}°  ·  holding ${held.join(' + ') || 'nothing'}`;
    if (sim) markLine(p.line || 0);
    const pc = $('#a-tl b'); if (pc) pc.style.left = (t / lim * 100) + '%';
    $$('#a-tl i').forEach(el => el.classList.toggle('on', +el.dataset.t0 <= t && t < +el.dataset.t1));
  }
  function loop(now) {
    if (!playing) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    t = Math.min(sim ? sim.T : 0, t + dt * +$('#a-rate').value);
    frame();
    if (!sim || t >= sim.T) { pause(); return; }
    requestAnimationFrame(loop);
  }
  function play() { if (!sim) return; if (t >= sim.T - 1e-6) t = 0; playing = true; last = performance.now(); $('#a-play').textContent = 'Pause'; requestAnimationFrame(loop); }
  function pause() { playing = false; $('#a-play').textContent = 'Play'; }
  $('#a-play').onclick = () => playing ? pause() : play();
  $('#a-t').oninput = e => { pause(); t = +e.target.value; frame(); };
  const seek = tt => { pause(); t = Math.max(0, Math.min(sim ? sim.T : 0, tt)); frame(); };

  // click the field to add a driveTo at the cursor
  cv.addEventListener('click', e => {
    const r = cv.getBoundingClientRect(), s = r.width / 152;
    const x = Math.round((e.clientX - r.left - r.width / 2) / s), y = Math.round(-(e.clientY - r.top - r.height / 2) / s);
    if (Math.abs(x) > 72 || Math.abs(y) > 72) return;
    const pos = ta.selectionEnd, lineEnd = ta.value.indexOf('\n', pos), at = lineEnd < 0 ? ta.value.length : lineEnd;
    ta.setRangeText(`\ndriveTo(${x}, ${y});`, at, at, 'end'); ta.dispatchEvent(new Event('input')); ta.focus();
  });
  cv.addEventListener('mousemove', e => {
    const r = cv.getBoundingClientRect(), s = r.width / 152;
    const x = (e.clientX - r.left - r.width / 2) / s, y = -(e.clientY - r.top - r.height / 2) / s;
    cv.title = Math.abs(x) <= 72 && Math.abs(y) <= 72 ? `(${Math.round(x)}, ${Math.round(y)}): click to add driveTo here` : '';
  });

  /* run */
  async function run() {
    pause(); setup();
    const res = await AU.compile(ta.value);
    if (!res.ok) { sim = null; err = { line: res.line, msg: res.msg }; t = 0; renderResults(); renderTimeline(); frame(); if (res.line) goLine(res.line); markLine(res.line, true); return; }
    err = null; sim = AU.simulate(res.cmds, bot, start); dirty = false; t = 0;
    renderResults(); renderTimeline(); frame(); play();
  }
  $('#a-run').onclick = run;
  $('#a-ex').onclick = () => { if (ta.value.trim() && ta.value !== AU.EXAMPLE && !confirm('Replace your code with the example routine?')) return; ta.value = AU.EXAMPLE; ta.dispatchEvent(new Event('input')); store().start = 'red-left'; save(); setup(); run(); };
  const exportIt = (fn, name) => { if (!sim) return run().then(() => sim && copyText(fn(sim, start, bot), `Copied ${name} code`)); copyText(fn(sim, start, bot), `Copied ${name} code`); };
  $('#a-vex').onclick = () => exportIt(AU.toVEXcode, 'VEXcode V5');
  $('#a-pros').onclick = () => exportIt(AU.toLemLib, 'PROS + LemLib');

  function renderTimeline() {
    const el = $('#a-tl'), lim = sim ? sim.limit : 15;
    if (!sim) { el.innerHTML = ''; return; }
    el.innerHTML = sim.resolved.filter(c => c.t1 > c.t0).map(c => `<i data-t0="${c.t0}" data-t1="${c.t1}" data-line="${c.line}" title="Line ${c.line}: ${c.op} (${(c.t1 - c.t0).toFixed(2)} s)" style="left:${c.t0 / lim * 100}%;width:${Math.max(0.3, (c.t1 - c.t0) / lim * 100)}%;background:${OPC[c.op]}"></i>`).join('')
      + sim.violations.map(v => `<em style="left:${v.t / lim * 100}%" title="${esc(v.text)}"></em>`).join('') + '<b></b>';
  }
  $('#a-tl').addEventListener('click', e => { if (!sim) return; const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * sim.limit); const i = e.target.closest('i'); if (i) markLine(+i.dataset.line); });

  function renderResults() {
    const el = $('#a-res');
    if (err) { el.innerHTML = `<div class="chk"><i class="bad">!</i><div><b>Your code has an error${err.line ? ` on line ${err.line}` : ''}</b><br>${esc(err.msg)}</div></div><p class="note">Fix it and press Run (Ctrl+Enter).</p>`; return; }
    if (!sim) { el.innerHTML = '<p class="note">Press Run (Ctrl+Enter) to drive your routine on the field.</p>'; return; }
    const s = sim.score, item = (cls, txt, t, line) => `<div class="chk"><i class="${cls}">${cls === 'ok' ? '✓' : cls === 'bad' ? '✕' : '!'}</i><div>${t !== undefined ? `<button class="link" data-seek="${t}" data-line="${line || 0}">${t.toFixed(1)} s</button> ` : ''}${esc(txt)}</div></div>`;
    el.innerHTML = `
      <div class="score"><b>${s.points}</b><span class="muted">points ${sim.skills ? 'in Skills so far' : 'scored in auton'} · finished at ${sim.T.toFixed(1)} of ${sim.limit} s</span></div>
      ${sim.skills ? '' : `<p class="note">The alliance with more points after auton also gets the ${AU.GAME.points.autoBonus}-point Autonomous Bonus. A robot in the Midfield adds ${AU.GAME.points.midfield} only at the end of the match.</p>`}
      ${s.rows.length ? `<table class="tbl"><tr><th>Goal</th><th>Pin</th><th class="n">Points</th></tr>${s.rows.map(r => `<tr><td>${esc(goalLabel(r.goal))}</td><td>${esc(r.pin)}</td><td class="n">${r.pts}</td></tr>`).join('')}</table>` : '<p class="note">No Pins scored yet.</p>'}
      ${sim.violations.length ? `<h3 class="bad">Rule violations</h3>${sim.violations.map(v => item('bad', v.text, v.t, v.line)).join('')}` : ''}
      ${!sim.skills ? `<h3>Autonomous Win Point (&lt;SC8&gt;)</h3>${s.awp.map(a => item(a.ok ? 'ok' : 'bad', a.text + (a.need ? ` (${a.have} of ${a.need})` : ''))).join('')}<p class="note">The Win Point is shared with your partner robot, so these counts include both robots. One robot alone rarely gets all 7 Pins.</p>` : ''}
      ${sim.warnings.length ? `<h3 class="warn">Warnings</h3>${sim.warnings.map(w => item('warn', w.text, w.t, w.line)).join('')}` : ''}
      ${!sim.violations.length && !sim.warnings.length ? item('ok', 'No rule problems found.') : ''}`;
  }
  $('#a-res').addEventListener('click', e => { const b = e.target.closest('[data-seek]'); if (!b) return; seek(+b.dataset.seek); if (+b.dataset.line) goLine(+b.dataset.line); });

  $('#a-api').innerHTML = `<div class="api">${AU.API.map(([c, d]) => `<div><code>${esc(c)}</code><span>${esc(d)}</span></div>`).join('')}</div>
    <p class="note">Your code is JavaScript, so loops, variables and functions work: <code>for (let i = 0; i &lt; 3; i++) { drive(10); turn(90); }</code></p>
    <p class="note">Click the field to add <code>driveTo(x, y)</code> after the cursor. The field centre is (0, 0); x grows toward the blue Alliance Station and y toward the far wall.</p>`;
  $('#a-rules').innerHTML = `<p class="note">From the Override (V5RC 2026–27) Game Manual. The simulator checks what it can; the rest is up to you and the referees.</p>
    ${[
      ['Length', `Autonomous is ${AU.GAME.autonLen} s in a match; Skills runs are ${AU.GAME.skillsLen} s and start in the red left Quadrant.`],
      ['<SG1>', 'Start inside 18 × 18 × 18 in, touching your own side of the Field Perimeter, in your own Quadrant, not touching Goals, Loaders, Load Zones or Toggles.'],
      ['<SG5>', 'Each robot starts with one Preload Pin (red/yellow for red, blue/yellow for blue).'],
      ['<SG6>', 'Hold at most 1 Pin and 1 Cup at a time.'],
      ['<SG7>', 'In auton, never touch the field, objects or Goals across the Autonomous Line. The 20 objects on the line are fair game for both alliances. Entering the Midfield is allowed. Breaking this hands the opponents the Autonomous Bonus.'],
      ['<SG9>', 'Never touch the opponents’ Alliance Goals.'],
      ['<SG10>', 'Never remove objects from a neutral or opposing Goal.'],
      ['<SC8>', 'Autonomous Win Point: 7+ Pins Placed for your alliance, 3+ Goals with 2+ of your Pins (not counting the opponents’ Quadrants), neither robot touching the Field Perimeter, and no violations.'],
      ['Points', `Autonomous Bonus ${AU.GAME.points.autoBonus}; each Placed alliance Pin ${AU.GAME.points.alliancePin}; each Owned yellow Pin ${AU.GAME.points.ownedYellow}; robot in the Midfield at the end ${AU.GAME.points.midfield}.`],
    ].map(([r, t]) => `<div class="rowi" style="justify-content:flex-start"><b style="flex:none;width:64px">${esc(r)}</b><span style="text-align:left">${esc(t)}</span></div>`).join('')}
    <p class="note">Field positions are approximate (from the manual’s field drawings). Measure your real field before trusting exact numbers.</p>`;
  $$('#auton .tabs button').forEach(b => b.onclick = () => { $$('#auton .tabs button').forEach(x => x.setAttribute('aria-selected', x === b)); $$('.apane').forEach(p => p.hidden = p.id !== 'a-' + b.dataset.at); });

  addEventListener('keydown', e => {
    if (!shown || e.target.matches('input,textarea,select') || !$('#modal').hidden) return;
    if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); }
    if (e.key === 'ArrowRight') seek(t + (e.shiftKey ? 1 : 0.1));
    if (e.key === 'ArrowLeft') seek(t - (e.shiftKey ? 1 : 0.1));
  });

  gutter(); renderResults();
  return {
    show() { shown = true; if (loadedFor !== store()) { loadedFor = store(); ta.value = loadedFor.code ?? AU.EXAMPLE; gutter(); dirty = true; } const prev = bot && JSON.stringify(bot); setup(); size(); if (dirty || !sim || prev !== JSON.stringify(bot)) run(); else frame(); },
    hide() { shown = false; pause(); },
    get sim() { return sim; },
  };
}
