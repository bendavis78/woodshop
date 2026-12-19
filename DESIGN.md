# Woodshop design

## What it is

A public, statically hosted page that lays the parts of a 3D-printable assembly out in a virtual log, shows the
growth-ring figure each part would get, and exports a 3MF with the modifier volumes that print that figure.

- **In:** an assembly (3MF with separate objects first; STL/OBJ; STEP maybe later).
- **Out:** a 3MF project: each part with its modifiers and per-volume settings. Plate
  arrangement and printer/filament presets are left to the user's slicer.
- **Constraint:** everything client-side. No backend.

It grew out of the go-board project's kumiko box (`~/Documents/3D Printing/go-board`, `cad/production/wood/`,
`mockups/woodshop_proto/`), where the same thing was done by hand in Python against PandaN's log mesh.

## Status (2026-12-19)

- `app/` is the first prototype of the real tool (ES modules, no build step): open a 3MF / STL / OBJ assembly
  (button or drop); it is split into parts and the parts are packed into the log. The user selects parts (one,
  several, all) and moves and turns them; the ring preview shows on the assembly and in the log (section cuts,
  bark). Undo / redo, saved layouts per assembly. Works on phones.
- The kumiko box is the demo shown on load; there is no menu item to reopen it.
- The first prototype's auto layout (show faces, corner wraps, matching, figure scoring) is retired to
  `research/autolayout/`: the app makes no aesthetic choices.
- Not built yet: joints / keep-outs, modifier generation, 3MF export.
- Artifact of the go-board version (it also has the PandaN comparison switch, key L):
  https://claude.ai/artifact/GgqCZht6GFS9bAQDdktXBT

## Words

| Term | Meaning |
|---|---|
| log | the generated tree: rings around a bending pith, bark at radius 200 log units, 535 units long |
| part | one object of the assembly |
| earlywood / latewood | dark (odd band) / light (even band) |

## The procedural log

### Why procedural

PandaN's log (MakerWorld 868884) has an unclear redistribution licence and is a 14 MB download. A generated log
needs no download, has adjustable parameters, can be sampled at any resolution, and only needs generating around
each part. The user was sceptical that it could look as good. A side-by-side prototype (same box, same slabs, flip
between logs) convinced them: **decision 2026-12-18: use the procedural log.**

### What PandaN's log turned out to be (measured)

From a polar table of every ring boundary (`research/reflog.py`, `research/analyze_log.py`):

- **One ring shape for every ring:** adjacent boundaries correlate 0.99–1.0. The shape is an off-centre pith (~7 %
  first harmonic) plus lobes of ~1 % at harmonics 3, 5, 9 and 11.
- **The shape barely changes along the log.** The pith bends ~20 units in one smooth S over the length; that bend
  makes most of the cathedrals. Disturbances appear only near the slanted end.
- **Band widths are random,** 0.3–4.6 units (mean ~2.1), with runs of wide and narrow years. Earlywood and
  latewood bands have similar widths.

### The model

```
q      = (x, y) - (3, 5) - pith(z)            pith(z): two slow sines per axis (+ "kinks": a shorter sine)
shape  = Σ_m a_m cos(m θ + φ_m), m = 1..12     a_1 = off-centre pith, a_2.. = lobes (random, gently decaying)
rho    = |q| / (1 + shape · clamp(|q|/30, 0, 1))    rings round off near the pith
band   = number of boundaries B[i] ≤ rho       B = cumulative gamma-distributed widths × slow "year runs" trend
earlywood = band odd; outside = rho > 200 or |z| > 267.5
```

Parameters (defaults): seed 7, ring width 2.1, width scatter 0.45, year runs 0.35, earlywood share 0.5,
off-centre pith 0.07, lobes 0.012, pith bend 12, bend length 520, kinks 0.15.

- **Preview:** the fragment shader works out the band per pixel from the surface point in log coordinates, with
  one-pixel antialiasing on band edges. Band boundaries come from an R32F texture. There are no stencil passes.
- **Bark outline:** the surface rho = 200, built as a mesh whenever the log is regenerated.
- **Export (planned):** the same field drives `Manifold.levelSet` (manifold-3d WASM) in a window around each part,
  or a boundary-by-boundary build of ring shells. Either way it must match the preview exactly.

Not modelled yet: knots, a slanted log end, ray fleck.

### Placement maths

The log's frame in mm: axis 0 along the log, 1 across, 2 up (the UI shows depth = −up, 0 at the centre); it is the log's (z, x, y) times the scale (mm per log
unit, set as the log's diameter). Each part's placement is a rotation Q and a position t:
x_log_mm = Q·(x_world − c) + t, c being the centre of the part's box (`layout.js placement()`, `viewFromWorld()`).

## Pipeline

1. **Load and split** (built: `importers.js`, `mesh.js splitShells`). 3MF objects and components, STL, OBJ.
   Every mesh is split into bodies: vertices welded by position, triangles joined across edges that exactly two
   triangles share, so parts that only touch (coincident faces in an assembled STL) stay apart. Negative-volume
   shells (cavities) go back into the body around them. Where bodies touch flush, their coincident faces share
   edges used by four or more triangles; there each triangle is paired with the first one met turning round the
   edge into its own solid, so flush cubes still come apart. Fused parts can't be separated: the app says so.
2. **Box axes** (built: `mesh.js partAxes`). Each part's box axes are the world axes, unless a box turned about a
   world axis (or the principal axes) is 7 % smaller.
3. **Pack** (built: `layout.js pack`), see "Packing" below. Then the user arranges the parts.
4. **Find joints.** A face that touches another part in the assembly is a joint. It gets no fuzz and no recess,
   and every other edge is free. (The kumiko box drew these zones by hand.)
5. **Build modifiers** per part, in a worker (port of `kumiko_wood.py` `build()`):
   - earlywood = log ∩ part neighbourhood. Through the top 0.6 mm, use the show face's band outline extruded
     straight down: rings are nearly level there and would wander layer by layer.
   - trim to a thin skin of the part (grow 0.3 by axis shifts);
   - free edges: earlywood gets fuzzy skin, sunk sideways by the fuzz thickness (16 shifted copies of the outside);
   - keep-outs drawn by the user (hinges, magnet pockets, press fits).
6. **Export 3MF** with per-object and per-volume settings. PrusaSlicer format first (`Slic3r_PE_model.config`,
   written directly: no PrusaSlicer round trip in the browser). Orca/Bambu later.

## Packing

The packer makes no aesthetic choices: it puts the parts close together, apart, inside the log, in the shape of
block the user picks. Each part is packed as its box, biggest first (also longest first, and largest face first),
touching an earlier box face to face, 1 mm apart, never overlapping, and inside the log if anywhere is (checked
against the real field: corners, edge and face middles 1.5 mm inside the bark). Where it goes depends on the
strategy (the picker beside "Pack again"; picking one packs straight away):

- **Balanced** (default): the packed block's longest side as short as it can be, then its middle side, then its
  shortest; then least volume. Thin panels stack.
- **Compact:** least volume. On a big log thin panels lie side by side in one layer, because the 1 mm gap between
  stacked panels costs more than it saves.
- **Flat:** every part lying flat (thinnest side up), all in one layer, then least volume.

Ties go to the spot nearest the middle of the log. Each order is run with the first part laid each way, and the
best block wins. The block is then turned as a whole, like a board: longest side along the log, thinnest up,
centred, if that keeps as many parts in the log.

Kumiko box (2026-12-19), 200 mm log: balanced and compact both give a 156 × 61 × 24 mm stack (68 % full, ~25 ms);
on a 320 mm log compact lies flat (218 × 215 × 4); flat needs a log over 200 mm. 40 small blocks, balanced: 61 %
full, 1 s.

`check()` reports what is wrong with any placement: how far a part sticks out of the log (its mesh against the
field) and which parts overlap (box against box). The UI marks those parts with ⚠ in the part list; the
renders show the rest (grey outside the bark).

Risks: memory (crop the log to each part before building ring meshes); speed of the recess step (unmeasured in
WASM); slicer support for per-modifier settings outside PrusaSlicer (untested); packing time past a few hundred
parts (greedy, about n² log n).

## Print recipe (from the go-board tests)

- **Top surfaces ("angle" recipe):** earlywood bands 135° top-fill lines, latewood 45°. Flat-layer recipes look
  good but subtle; Hilbert curve on earlywood is the most visible (spongy). Concentric on earlywood also works.
  Archimedean chords leaves narrow bands empty: don't use it.
- **No ironing** (the user sands), and **no sunken bands** on top surfaces (they looked fake under stain).
- **Edges:** fuzzy skin on earlywood, thickness 0.22, point distance 0.8, recessed by 0.22. Looks like real wood.
- **Layer height 0.15.** Ring spacing ~2.3 mm (log scale 0.5) read well; below ~0.4 the bands get too narrow for
  fuzz to show.
- Parts with figure on a face print **that face up**; a ledge this creates gets a 45° chamfer.
- Gel stain over the result works well; rough earlywood takes more pigment.

## UX

### Current layout

Header (title, Import / Save / Load buttons with icons, which fold into a menu button on phones, Assembly / Both / Log view switch, undo, redo) · two 3D panes (assembly and log;
click a part in either to select it; Shift, Ctrl or Cmd-click adds or removes it) · tabbed panel: **Parts**
(the part list: a name selects that part alone, its checkbox adds or removes it, "Select all"; ⚠ marks a part outside the log or
overlapping another; **Move**: along / across / depth (from the log's centre, positive going down)
sliders for the selection's centre; **Turn**: a step (90° to 1°) and two buttons per axis, about the selection's
centre; the packing strategy and **Pack again**), **Log** (diameter, then the ring generator). The log view's own options (section cuts,
parts, bark) are in a **View** panel in that pane, collapsed by default and remembered.
The first screen is the kumiko box as a demo (not reachable again from the menu); dropping a file anywhere opens it. The last layout of an assembly is
restored when the same file is opened again (keyed by name and every part's box).

### Open questions (to work through)

- **Print orientation:** with no show face, which face of a part prints up? The face that is up in the log is the
  obvious default.
- **Moving:** dragging parts in the log view, and snapping a part to touch another, are not built.
- **Export:** settings that matter (recipe, fuzz, layer height, slicer target), and progress for a long build.
- **Phone:** is building on a phone a goal, or is it view/tune only?
- **Naming of generator controls** for people who aren't woodworkers (presets like "flat-sawn oak", "wild figure"?).

## Decisions

- 2026-12-18: static, client-side tool; no backend.
- 2026-12-18: procedural log instead of PandaN's mesh (licence, download size, controllability); the comparison
  prototype stays in go-board.
- 2026-12-18: generic terms log / slab / part.
- 2026-12-18: export leaves plate arrangement and presets to the slicer; PrusaSlicer first.
- 2026-12-18: the app is plain ES modules (`app/js/`), with import and auto layout in a module worker (it falls
  back to the main thread if a worker can't start). fflate (0.8.2, jsDelivr) is loaded only to read 3MF.
- 2026-12-18: layout model = one log, parallel slabs (each its own depth and thickness, both sides of the pith),
  parts placed by frame + spot on a slab. The hand-made kumiko layout is expressed in it for comparison.
- 2026-12-18: auto layout prefers: corner wraps (grain round outside corners), sequence-matched twins, every part
  centred on the pith line; the pith is near-forbidden, the bark forbidden.
- 2026-12-18: corners are seamless by default (corner gap 0), not the hand layout's 5 mm jump; see open questions.
- 2026-12-19: parts are panels or blocks. Touching blocks, and same-facing panels (glue-ups), are cut as one rigid
  group so the figure runs across the joints; corner wraps stay for panels meeting at outside corners.
- 2026-12-19: the section cut controls moved from a side-panel tab into a collapsible View panel in the log view.
- 2026-12-19: the app is generic. No sample-only modes in the UI (the hand-made kumiko layout is a test benchmark),
  and no explanatory paragraphs: labels and controls must speak for themselves; only warnings get a sentence.
- 2026-12-19: no score, numbers table or slab diagram in the UI, and no per-part text facts: the renders show it.
  "Slab" stays a word of the code and this document, not of the UI. The cost/score still drives and tests the
  auto layout.
- 2026-12-19: the app makes no aesthetic choices. No auto layout of figure (show faces, corner wraps, matching,
  rigid groups, scoring): the parts are packed apart, in as little room as possible, inside the log, and the user
  arranges them by selecting (one, several, all), moving and turning. The old optimizer is kept, runnable, in
  `research/autolayout/`. This supersedes the 2026-12-18 layout model and the auto-layout decisions above.
- 2026-12-19: no slabs, pitch / yaw / roll, kerf or corner gap: each part has its own rotation and position in the
  log; the log's size is its diameter (Log tab).
- 2026-12-19: the generator gives the rings, the year runs, the outline and the pith's bend each their own random
  stream from the seed, so ring settings no longer reshape the log (they used to: one shared stream).
- 2026-12-19: packing strategies, picked by the user: balanced (default: shortest longest side), compact (least
  volume), flat (one layer, thinnest side up).
