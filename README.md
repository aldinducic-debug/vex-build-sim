# VEX build sim

A 3D workspace in the browser for designing VEX robots, checking them with engineering analysis, and then building them for real.

## What it does

**Design in 3D**
- Part library with thumbnails: C-channels (1×2×1, 1×3×1, 1×5×1), angles, flat bars, plates, standoffs, 1/8" and 1/4" shafts, 12–84 tooth gears, bearings, omni and traction wheels, V5 11W and 5.5W motors (100/200/600 rpm cartridges), Brain, battery, radio, pneumatic cylinders and tanks.
- Every part is parametric: change a channel's length in holes, profile or material, a wheel's size, or a motor's cartridge in Properties.
- Move and rotate gizmos that snap to the 0.5" hole grid and to 15°/45°/90°, in world or local space.
- **Joint tool**: click a face on one part and then a face on another. The first part flips flush onto the second and its holes line up with the hole grid.
- Measure tool, mirror across the centre line, duplicate, arrays, hide/show, outliner, undo/redo, orthographic and wireframe views.
- Designs autosave in the browser, and can be saved to or opened from `.json` files, or copied and pasted as text.

**Analyze**
- **Balance**: total mass, centre of gravity (yellow ball), tip-over angle in each direction, 18" size box, and motor wattage against the 88 W limit.
- **Stress**: a 3D frame solver (direct stiffness method, 6 degrees of freedom per node). Structural parts become beam elements with their real cross-section, parts that touch are joined by #8-32 screw joints, and wheels on the ground hold the robot up. Choose a gravity multiplier (1 g up to 5 g crash) and add forces with the Force tool. Parts are coloured by safety factor, with the bent shape drawn exaggerated. Screw joints are checked for screw strength and for hole tear-out in thin aluminium.
- **Drive and friction**: top speed, time to cross the field, pushing force, and whether the wheels slip or the motors stall first. It uses wheel grip (μ), rolling drag and gear efficiency, plots force against speed, and explains how to measure μ on a field tile.
- **Arm**: holding torque as a percentage of stall, pivot friction, and time to swing 90°. Meshing gears are detected from the model.

**Check the robot** (Check mode, Alt+2)
- The app guesses how the robot works from the model: which way is the front (where the arm reaches or the intake sits), the drivetrain layout, wheels, motors and track width, whether there is an intake, and the arm's pivot, length and gear ratio. Each guess is a card. Fix what's wrong and press **Looks right**.
- It then checks the Override rules it can see in the model: 18" start size (<R3>, <SG1>), 88 W of motors (<R10>), 55 W on the drive base (<R11>), one Brain and one battery, air tanks (<R25>), polycarbonate size and thickness (<R24>), and the arm's reach against the 24" footprint (<SG2>), 50" height (<SG3>) and the 18" Endgame Midfield limit (<SG12>).
- Driving numbers: top speed, time to cross the field, pushing force, wheelies on a hard start, nose-overs when braking, and arm holding torque with a Pin and a Cup.
- **Stress cases**: six match situations built from the confirmed setup and solved with the frame solver: sitting still, a full-power start, hitting a wall at top speed, the arm stalled against a hard stop, an opponent shoving from the side, and 3 g bumps. A table shows the safety factor of the frame and the screws and the bend for each case. Click a case to colour the model.

**Plan the autonomous period** (Auton mode, Alt+3)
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
| While placing | R turn, T stand up, [ ] shorter/longer (Shift: 5 holes), Shift-click keep placing, Esc stop |
| Quick C-channel | C |
| Bolt one hole | B, then click a hole (screw length picked from the stack) |
| Auto-bolt | Shift+B: bolts every pair of touching parts whose holes line up (selection only, if any) |
| Sketch polycarbonate | P, click a face or the floor, click corners, Enter to finish |
| Change length of selection | [ / ] |
| Select, move, rotate | Q, W (or G), E (or R) |
| Joint, measure, force | J, M, L |
| Duplicate, mirror, delete | Ctrl+D, Shift+M, Delete or X |
| Hide / show all | H / Alt+H |
| Views | 1 front, 3 right, 7 top, 0 iso, 5 orthographic, F fit, Z wireframe |
| Undo / redo | Ctrl+Z / Ctrl+Shift+Z |
| Search parts | Shift+A |
| Build / Check / Auton mode | Alt+1 / Alt+2 / Alt+3 |
| Auton: run, play/pause, step | Ctrl+Enter, Space, ← → (Shift: 1 s) |

## Accuracy notes

- Channel, plate and shaft masses come from their cross-section, length and material. Motors, wheels, gears and electronics use typical values: weigh your own parts and type the mass in Properties.
- The stress model treats parts as beams and joints as two-screw connections. It is good for comparing designs and finding weak spots, not for exact numbers. Confirm critical parts on the real robot.
- The motor model uses the published V5 stall torque (2.1 N·m on the 100 rpm cartridge) with a straight-line torque curve.
- Size and motor limits change each season: check the game manual.
- Game rules, field layout and scoring come from the Override Game Manual v0.1 (April 27, 2026). Newer manual versions may change rules. Field object positions are read from the manual's drawings and are approximate. The manual gives no game object weights: the robot check assumes 45 g per Pin and 70 g per Cup until you change it.
- The auton simulator drives along straight lines and turns on the spot with trapezoid speed profiles. Real robots drift, so tune the exported code on a field.

## Files

- `index.html`, `css/app.css`: layout and styling
- `js/app.js`: viewport, tools, panels
- `js/parts.js`: part library, geometry, section properties, masses
- `js/analysis.js`: balance, frame solver, drive/arm friction, parts list and cut list
- `js/templates.js`: the starter robot
- `js/game.js`: Override field, game objects, start positions and scoring
- `js/robotcheck.js`: guesses, assumption cards, rule checks, driving numbers and stress load cases
- `js/auton.js`, `js/autonui.js`: auton simulator, field drawing, code export, and the Auton mode screen

## Real part models

`parts/` holds the official VEX STEP files (Git LFS). `tools/convert-step.js` turns them into small compressed GLB models in `models/` (14 MB for all 243). The app swaps them in for wheels, gears, motors, brain, battery, radio, nuts, collars and bearings, and lists every model under "VEX parts" in the library. Metal structure stays procedural so lengths stay adjustable.
