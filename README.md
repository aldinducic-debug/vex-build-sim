# VEX build sim

A 3D workspace in the browser for designing VEX robots, checking them with engineering analysis, and then building them for real.

## What it does

**Projects, parts and robots** (the home screen, like Fusion 360)
- The app opens on a home screen. Make projects, and inside each one make **part designs** (a claw, a lift, a drive side) and **robot designs**.
- **Insert** (I) drops a part design from the same project into a robot as one component. The first click selects the whole component and a second click selects one part inside it.
- Edit a part design and every robot that uses it shows an **Update** bar. **Make part** turns a selection into a new part design. **Unlink** turns a component back into loose parts.
- Cards show a picture of each design, when it was edited and which robots use it. Everything saves in the browser.

**Design in 3D**
- Part library with thumbnails: C-channels (1×2×1, 1×3×1, 1×5×1), angles, flat bars, plates, standoffs, 1/8" and 1/4" shafts, 12–84 tooth gears, high-strength sprockets (12–30T) and chain, rack gears, linear slide rails and trucks, bearings, omni, traction and flex wheels, V5 11W and 5.5W motors (100/200/600 rpm cartridges), Brain, battery, radio, pneumatic cylinders and tanks.
- **Sized by holes**, as in VEX: a 5-long bar has 5 holes in each row. Names read like the real stock ("C-channel 1×2×1×25"). Select a bar, channel, angle, shaft or rail and drag the blue cone at its end to make it longer or shorter, one hole at a time; a label shows the count.
- **Colours**: motors, wheels and electronics show their real colours, and Properties has paint swatches for any part (red, blue, gold and more).
- Every part is parametric: change a channel's length in holes, profile or material, a wheel's size, or a motor's cartridge in Properties.
- Move and rotate gizmos that snap to the 0.5" hole grid and to 15°/45°/90°, in world or local space.
- **Joint tool**: click a face on one part and then a face on another. The first part flips flush onto the second and its holes line up with the hole grid.
- **Drag to attach**: drag a selected part onto another part and it lands flush on that face, on the nearest holes, then bolts.
- **Jumps to holes**: drag a gear, motor, shaft, standoff or any other part over a C-channel, bar, angle or plate and it jumps to the nearest real hole, never past the last one. Nearby holes light up and the one it will use is ringed in green. Holding it just beside a channel is enough: a hole within about an inch on screen pulls it in. Plates count as solid under the cursor, so pointing right at a hole lands on that plate instead of falling through to the part behind (and a click there selects it). Alt turns the jump off.
- **Mounts in holes**: motors, gears, sprockets, wheels, pulleys, shafts, standoffs, spacers and collars dropped on a face stand on it with their axis through the nearest hole (a motor's face sits on the plate, a shaft passes through it). Dropped on a shaft, gear, wheel or motor, they go onto its axis, lined up with it, and slide along it to the nearest spot clear of the frame and other parts. T while placing lays them down instead.
- **Panels**: hide the library or properties panel with the arrow buttons at the viewport edges, or both with \\. Drag a panel's edge to resize it (double-click resets). Section headings in the right panel fold away, and stay folded.
- **See it before you drop it**: while you place or drag a part, a see-through copy shows exactly where it will land, green screws show what will bolt, and a label by the cursor says how it fits ("Nests inside Rail · 2 screws", "Flush on", "Turned over"). Tab shows the other ways it can fit, R turns it, and holding Alt drops it exactly where the cursor is, with no snap or screws.
- **Snap to fit**: a part dropped into another moves out the shortest way to sit flush on it with the holes lined up. A channel dropped into a channel of the same size nests inside it, floor on floor. A post stands inside a channel's trough against its walls. Channels that cross turn over to stack when that is the only way they can bolt. Shift+B on a selection snaps it and bolts it. Turn it off with the Snap to fit box under the viewport.
- **Auto-bolt on drop**: lay one part over another and the screws go in by themselves. Two or more shared holes lock the parts together; a single shared hole becomes a pivot (shoulder screw) they turn on. Drag a part away and its screws come out. Turn it off with the Auto-bolt box under the viewport.
- **String tool** (S): click holes or faces to run rope or rubber bands (#32, #64, #117B) between points. Properties shows the length, and for bands the stretch and pull.
- Measure tool, mirror across the centre line, duplicate, arrays, hide/show, outliner, undo/redo, orthographic and wireframe views.
- Designs autosave in the browser, and can be saved to or opened from `.json` files, or copied and pasted as text.

**Motion** (Motion tab or the Motion button)
- **Parts that turn**: a part on a shaft spins on it by default, unless it is a gear, sprocket or wheel or sits on a motor shaft. Properties → *On a shaft* overrides that (spins freely / turns with the shaft). The **Pivot** tool (V) bolts one hole with a shoulder screw so the parts hinge there.
- **Parts that slide**: put a slide truck on a slide rail and it slides along it, stopping at the ends. A gear meshed with a rack gear drives it (rack and pinion).
- **Pneumatics**: a cylinder pushes between the part at its barrel end and the part at its rod end. Pick it as the drive to stroke it in and out (about 50 N at 100 psi).
- **Cascade lifts**: put a pulley or winch drum (Shift+W) on a motor shaft and run a rope from it to a slide stage: winding the rope pulls the stage up. A rope from the frame, over the top of stage 1, to the bottom of stage 2 makes stage 2 rise twice as fast. Each stage stops at the end of its rail.
- **Chain**: run the String tool round two or more sprockets and it becomes a chain that turns them the same way, in tooth ratio.
- Pick a drive motor and it says so and offers a test drive, rather than spinning the wheel in the air.
- Pick a motor and the app finds what moves with it: it groups bolted parts into rigid bodies, joins them with pivots (shafts and shoulder screws), gear meshes, chains, slides, racks and cylinders, and turns the motor until something hits, a link locks, or a rope goes tight. Play animates it and draws the path of the tip.
- It names the mechanism (single-pivot arm, four-bar, parallel four-bar, DR4B, six-bar), and gives the lift height, motor turns end to end, time at the motor's speed, what stops it each way, and holding torque over the travel, with and without rubber bands.
- Examples on the home screen: starter robot, four-bar lift, slide lift (rack and pinion), cascade lift (two stages, winch and rope) and pneumatic claw.

**Analyze**
- **Balance**: total mass, centre of gravity (yellow ball), tip-over angle in each direction, 18" size box, and motor wattage against the 88 W limit. The ball and box show only in Analyze and Check, so they stay out of the way while you build.
- **Stress**: a 3D frame solver (direct stiffness method, 6 degrees of freedom per node). Structural parts become beam elements with their real cross-section, parts that touch are joined by #8-32 screw joints, and wheels on the ground hold the robot up. Choose a gravity multiplier (1 g up to 5 g crash) and add forces with the Force tool. Parts are coloured by safety factor, with the bent shape drawn exaggerated. Screw joints are checked for screw strength and for hole tear-out in thin aluminium.
- **Drive and friction**: top speed, time to cross the field, pushing force, and whether the wheels slip or the motors stall first. It uses wheel grip (μ), rolling drag and gear efficiency, plots force against speed, and explains how to measure μ on a field tile.
- **Arm**: holding torque as a percentage of stall, pivot friction, and time to swing 90°. Meshing gears are detected from the model.

**Check the robot** (Check mode, Alt+2)
- The app guesses how the robot works from the model: which way is the front (where the arm reaches or the intake sits), the drivetrain layout, wheels, motors and track width, whether there is an intake, and the arm's pivot, length and gear ratio. Each guess is a card. Fix what's wrong and press **Looks right**.
- It then checks the Override rules it can see in the model: 18" start size (<R3>, <SG1>), 88 W of motors (<R10>), 55 W on the drive base (<R11>), one Brain and one battery, air tanks (<R25>), polycarbonate size and thickness (<R24>), and the arm's reach against the 24" footprint (<SG2>), 50" height (<SG3>) and the 18" Endgame Midfield limit (<SG12>).
- Driving numbers: top speed, time to cross the field, pushing force, wheelies on a hard start, nose-overs when braking, and arm holding torque with a Pin and a Cup.
- **Stress cases**: six match situations built from the confirmed setup and solved with the frame solver: sitting still, a full-power start, hitting a wall at top speed, the arm stalled against a hard stop, an opponent shoving from the side, and 3 g bumps. A table shows the safety factor of the frame and the screws and the bend for each case. Click a case to colour the model.

**Drive the robot** (Drive mode, Alt+3)
- The robot you built goes on a 12 ft field of foam tiles inside the perimeter, and you drive it: W/S forward and back, A/D turn (or the arrows), Q/E strafe on an H-drive or X-drive, Shift for slow. A gamepad works: left stick drives, right stick turns.
- **The drivetrain comes from the model.** The app finds the wheels that touch the floor, then walks each motor's shaft, gears and chain to the wheels it turns, with the real ratio and direction. Motors that would spin the wrong way are reversed, as you would in code. It names the drive (tank, H-drive, holonomic) and says what is wrong: a wheel bolted solid to the frame, a wheel whose shaft the frame doesn't hold, a wheel that sits above the floor, a motor tagged Drive that turns no wheel, gears that lock, or the frame scraping the floor.
- **Physics**: the robot is one rigid body with the mass and inertia of its parts. Each wheel is a springy contact with Coulomb grip: traction wheels grip both ways, omni wheels roll sideways on their rollers. V5 motors follow their torque–speed line (stall torque and free speed by cartridge) through the gear ratio, with gear losses and rolling drag. The walls push back, and a top-heavy robot tips or falls over on a hard stop.
- **Mechanisms move too**: R/F, T/G, Y/H and U/J run the arms, lifts, claws, cylinders and intakes the Motion tab finds (R1/R2 and L1/L2 on a gamepad). A lift moves at the speed its motors manage under the load, stops at its ends, and its weight moves the centre of gravity as it rises, so a raised lift tips sooner. Lifts that are too heavy say so.
- The panel shows speed, motor rpm and load, holding torque, slipping wheels, tipping and wall contact live, plus numbers measured with the same physics: top speed, time to reach it, push against a wall, and turn rate. C changes the camera (follow, chase, top), Backspace resets, and the start can be the field centre, a wall or a corner.

**Plan the autonomous period** (Auton mode, Alt+4)
- Write the routine in a small JavaScript API: `drive`, `turn`, `turnTo`, `driveTo`, `intake`, `score`, `toggle`, `arm`, `wait`, `speed`, `log`. Loops and functions work. Click the field to add a `driveTo` at the cursor. Ctrl+Enter runs it.
- The routine runs on a top-down Override field using the robot's real size, speed and acceleration from the robot check. Playback has a timeline coloured by command, and the current line is highlighted in the editor.
- It scores Pins and Cups, Toggles and Owned yellow Pins, checks the Autonomous Win Point list (<SC8>), and flags crossing the Autonomous Line (<SG7>), touching the opponents' Goals (<SG9>), wall hits, Goal bumps and running out of time. Starts cover both match positions per alliance and the 60 s Skills run.
- Export the routine as VEXcode V5 (Drivetrain) or PROS + LemLib code.

**Build it for real**
- Step-by-step build guide (frame first, then shafts, motors, gears, wheels and electronics), showing which earlier parts each new part attaches to.
- Parts list with quantities and masses (copy as CSV), an estimate of screws, nuts and collars, and a cut list that packs pieces into 35-hole stock and 12" shafts.

## Run it

It is a static site with no build step. ES modules need a web server, so double-clicking `index.html` won't work. From this folder:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. To host it, turn on GitHub Pages for this repo (Settings → Pages → deploy from the `main` branch, root folder).

three.js 0.160.0 loads from the jsDelivr CDN.

## Controls

| Action | Mouse / key |
| --- | --- |
| Orbit / pan / zoom | Left-drag / right- or middle-drag / scroll |
| Add a part | Click it in the library (or Space and type), then click where it goes |
| Move a part onto another | Select it, then drag it onto the other part |
| Hide side panels | \\ (both), or the arrow buttons at the viewport edges |
| While placing | R turn, T stand up, Tab other fits, Alt exact (no snap), [ ] shorter/longer (Shift: 5 holes), Shift-click keep placing, Esc stop |
| Drag a selected part | drops it onto the face under the cursor; R turns it, Tab other fits, Alt exact, Esc cancels |
| Quick parts | C channel, A angle, D standoff, N spacer, K collar, T shaft, O omni wheel, Y gear, U motor |
| Quick parts (Shift) | Shift+S slide rail, Shift+T slide truck, Shift+G rack, Shift+P cylinder, Shift+F flat bar, Shift+C 5-wide channel, Shift+W pulley |
| Bolt one hole / pivot bolt | B / V, then click a hole (screw length picked from the stack) |
| Insert a part design | I |
| All shortcuts | ? |
| Auto-bolt | Shift+B: bolts every pair of touching parts whose holes line up (selection only, if any) |
| String or rubber band | S, click points, Enter to finish, Backspace undoes a point |
| Sketch polycarbonate | P, click a face or the floor, click corners, Enter to finish |
| Change length of selection | [ / ], or drag the end cone |
| Select, move, rotate | Q, W (or G), E (or R) |
| Joint, measure, force | J, M, L |
| Duplicate, mirror, delete | Ctrl+D, Shift+M, Delete or X |
| Hide / show all | H / Alt+H |
| Views | 1 front, 3 right, 7 top, 0 iso, 5 orthographic, F fit, Z wireframe |
| Undo / redo | Ctrl+Z / Ctrl+Shift+Z |
| Search parts | Shift+A |
| Build / Check / Drive / Auton mode | Alt+1 / Alt+2 / Alt+3 / Alt+4 |
| Drive mode | W/S drive, A/D turn, Q/E strafe, Shift slow, R/F T/G Y/H U/J mechanisms, C camera, Backspace reset |
| Auton: run, play/pause, step | Ctrl+Enter, Space, ← → (Shift: 1 s) |

## Accuracy notes

- Channel, plate and shaft masses come from their cross-section, length and material. Motors, wheels, gears and electronics use typical values: weigh your own parts and type the mass in Properties.
- The stress model treats parts as beams and joints as two-screw connections. It is good for comparing designs and finding weak spots, not for exact numbers. Confirm critical parts on the real robot.
- The motor model uses the published V5 stall torque (2.1 N·m on the 100 rpm cartridge) with a straight-line torque curve.
- Size and motor limits change each season: check the game manual.
- Game rules, field layout and scoring come from the Override Game Manual v0.1 (April 27, 2026). Newer manual versions may change rules. Field object positions are read from the manual's drawings and are approximate. The manual gives no game object weights: the robot check assumes 45 g per Pin and 70 g per Cup until you change it.
- Motion uses rigid parts and ideal pivots, slides and chains. A part on a shaft is assumed to spin on it unless it is a gear, sprocket or wheel, or the shaft is a motor's output (change it in Properties). A rope from a pulley or tied to a slide stage is treated as always tight (gravity keeps it taut); other ropes only act as stops. Rubber band pull is an estimate (a straight spring); weigh your own bands for exact numbers.
- The auton simulator drives along straight lines and turns on the spot with trapezoid speed profiles. Real robots drift, so tune the exported code on a field.

## Files

- `index.html`, `css/app.css`: layout and styling
- `js/app.js`: viewport, tools, panels, home screen
- `js/projects.js`: projects and designs in browser storage
- `js/parts.js`: part library, geometry, section properties, masses
- `js/analysis.js`: balance, frame solver, drive/arm friction, parts list and cut list
- `js/templates.js`: the starter robot, four-bar lift, slide lift, cascade lift and pneumatic claw examples
- `js/motion.js`: rigid bodies, pivots, gears, motion sweep, collisions and mechanism type
- `js/drivesim.js`, `js/driveui.js`: drivetrain read from the model (motor-to-wheel ratios), drive physics, and the Drive mode screen
- `js/game.js`: Override field, game objects, start positions and scoring
- `js/robotcheck.js`: guesses, assumption cards, rule checks, driving numbers and stress load cases
- `js/auton.js`, `js/autonui.js`: auton simulator, field drawing, code export, and the Auton mode screen

## Real part models

`parts/` holds the official VEX STEP files (Git LFS). `tools/convert-step.js` turns them into small compressed GLB models in `models/` (14 MB for all 243). The app swaps them in for wheels, gears, motors, brain, battery, radio, nuts, collars and bearings, and lists every model under "VEX parts" in the library. Metal structure stays procedural so lengths stay adjustable.

Some hosts only serve text files. `node tools/pack-models.js` packs the models into base64 JSON files in `models/packs/` (not committed), and the app loads them from there when the `.glb` files can't be fetched.
