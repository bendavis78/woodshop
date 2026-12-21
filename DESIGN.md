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
- Export (`export.js`, Export tab): joints found by contact, excluded faces marked by clicking, earlywood skins,
  fuzzy free sides sunk by the fuzz, a PrusaSlicer 3 project with no presets. Kumiko box: ~5 s, 15 MB.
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
4. **Find joints** (built: `export.js contactTest`). A surface within 0.4 mm of another part in the assembly is a
   joint (the kumiko box's fits are 0.2 mm). A triangle is a joint when its middle touches (two or three corners in
   contact, or one and its centroid); contact edges are refined to 0.25 mm. (Requiring all three corners left a fuzzy
   fringe round every joint, e.g. in the end panels' mortise corners.) Excluded faces are faces the user clicks (triangles reached across edges
   that bend under 25°), for fits against things not in the file: wedges, magnets, pins, inserts. Neither gets fuzz
   or a recess.
5. **Print pose** (built: `mesh.js matchPrint`). By default a part prints as it lies in the log (the log's up is the
   print's up). A **print layout** (the as-printed file, e.g. a print-in-place plate) overrides that: each part is
   found in it by shape (volume and inertia, then the candidate turns are checked by bringing the part's vertices onto
   the body's, mean under 0.02 mm; mirror images don't match; twins may swap), and that body's pose becomes the
   part's print pose. The rings still come from where the part sits in the log; only top / side / bottom, the fuzz
   test, the skins' directions and the recess use the print pose. Parts from one object (3MF build item) of that file
   export as one object, as laid out there, so the slicer can't pull a hinge apart.
6. **Build modifiers** per part (built: `export.js buildPart`), in the worker, on the part's surface in its print
   pose:
   - refine the mesh: edges over 3 mm, edges where the rings bend away from a straight line by 0.02 mm, and edges
     over 0.5 mm that cross a contact boundary are split (conforming, so the mesh stays closed);
   - cut every triangle along the band boundaries: exact isolines of `rhoAt`, the field the preview draws;
   - thicken the earlywood pieces into closed skins, 0.3 mm out and 0.6 mm in: on top faces straight down (the
     face's band outline, so every top layer gets the same pattern), elsewhere along the vertex normal;
   - which free sides (not top, bottom, joint or excluded) get fuzz is the part's **Faces** setting: *outside
     edges* (default: a level ray straight out from the side, in the print pose, leaves the part without hitting
     it; walls facing another wall — kumiko grooves, wedge slots, holes — stay smooth) or *all free sides*. More
     face rules may come; it is a dropdown for that reason;
   - fuzzy sides: the fuzzy skin modifier, and the part is sunk sideways by the
     fuzz thickness under it (manifold-3d 4.0.0 difference, jsDelivr; mitred at corners).
7. **Export 3MF** (built: `export.js project`): a PrusaSlicer 3 project (`3D/3dmodel.model` +
   `Metadata/PrusaSlicer3_project.json`) with `config_containers: []`, so PrusaSlicer keeps the user's printer,
   filament and print presets. Object: `fill_angle` 45, no ironing. Earlywood skins: `fill_angle` 135 and the top
   finish's `top_fill_pattern` (finish "none": no earlywood skins, so no ring pattern); free sides add `fuzzy_skin` external, thickness and point distance. Parts sit in
   rows on the bed; the user arranges them. Checked with the PrusaSlicer 3 CLI (it loads and slices; the fuzz,
   the recess and the crossed top lines show in the G-code). The **Slicer** menu also offers OrcaSlicer
   (`orcaProject`): the same volumes in Orca's layout (`3D/Objects/object_N.model` + `Metadata/model_settings.config`,
   no `project_settings.config`), with `solid_infill_direction` for `fill_angle`, `top_surface_pattern`,
   `fuzzy_skin_point_distance` and `ironing_type`. Checked with OrcaSlicer 2.5.3's CLI: every part and setting
   survives a round trip, and in the G-code the fuzz, the Hilbert tops and the 135° lines show (against a control
   with the settings stripped). Bambu Studio: untested.

## Packing

The packer makes no aesthetic choices: it puts the parts close together, apart, inside the log, in the shape of
block the user picks. Each part is packed as its box, biggest first (also longest first, and largest face first),
touching an earlier box face to face, 1 mm apart, never overlapping, and inside the log if anywhere is (checked
against the real field: corners, edge and face middles 1.5 mm inside the bark). Where it goes depends on the
strategy (the **Auto-pack** switch; **Pack all parts** packs with it):

- **Stacked** (default): the parts close together, as if cut from neighbouring wood: the packed block's longest side
  as short as it can be, then its middle side, then its shortest; then least volume. Thin panels stack.
- **Flat:** every part lying flat (thinnest side up), all in one layer, then least volume.

Ties go to the spot nearest the middle of the log. Each order is run with the first part laid each way, and the
best block wins. The block is then turned as a whole, like a board: longest side along the log, thinnest up,
centred, if that keeps as many parts in the log.

Kumiko box (2026-12-19), 200 mm log: stacked gives a 156 × 61 × 24 mm stack (68 % full, ~25 ms);
on a 320 mm log flat gives 218 × 215 × 4; flat needs a log over 200 mm. 40 small blocks, stacked: 61 %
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
click a part in either to select it; Shift, Ctrl or Cmd-click adds or removes it) · tabbed panel: **Log** (diameter,
then the ring generator), **Parts**
(the part list: a name selects that part alone, its checkbox adds or removes it, "Select all"; ⚠ marks a part outside the log or
overlapping another; **Move**: along / across / depth (from the log's centre, positive going down)
number fields for the selection's centre; **Rotate by**: a number field per axis (degrees, about the selection's
centre; it empties once applied); **Auto-pack**: the strategy (Stacked / Flat, explained in
tooltips) and **Pack all parts**, lit when the strategy, log or size changed since the last packing), **Export** (the same part list and selection; then, for the
selected parts, top finish: crossed lines / Hilbert curve / concentric / none, and fuzzy skin thickness and point
distance and **Faces** (outside edges / all free sides), shown as "mixed" where they differ; excluded faces: **Mark by clicking**
(a switch) then click faces in the assembly view, **Clear all**; **Print layout** (open the as-printed file, or clear it); **Slicer**; **Export 3MF**). On the Export tab the assembly view
marks joints with stripes, excluded faces with cross-hatching and the faces that will get fuzz with dots: patterns
in near-black, not colours, so they never read as part colours. The assembly view's **Explode** and **Isolate**
(only the selected parts, the view centred on them: for faces hidden inside the assembly) are switches. Each view has a **view cube** (top right; click a face, edge or corner to look from there, drag it to orbit), a
**Colours** palette button and a **Home** button; the log view adds **Whole log**. With a part selected, the log view shows **Move** / **Rotate** tool
buttons (top left; keys M / R, again or Esc puts the tool away; no tool is picked at first; a picked one stays
picked while the selection changes, and is put away when nothing is selected) and PrusaSlicer-style handles: arrows along the
log's axes (Shift: 10× finer), rings about them that snap to 45° on the inner spokes and 5° on the outer scale
(Esc while dragging cancels; each drag is one undo step). The log view's own options (the three section cuts stacked, Parts and Log
beside them; Log is the bark outline) are in a **View** drawer at its foot: open by default on wide screens, closed on phones, and remembered.
The first screen is the kumiko box as a demo (not reachable again from the menu); dropping a file anywhere opens it. The last layout of an assembly is
restored when the same file is opened again (keyed by name and every part's box).

### Open questions (to work through)

- **Concentric top finish:** go-board split wide earlywood bands into thin sub-bands (alternating fill angles) so
  concentric loops follow the band instead of seaming in the middle. Not ported yet.
- **Moving:** dragging parts in the log view, and snapping a part to touch another, are not built.
- **Export:** layer height (go-board used 0.15; left to the print preset now), slicer targets after PrusaSlicer, file
  size (the kumiko box is 82 MB of XML, 15 MB zipped).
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
- 2026-12-19: export: joints found by contact (0.4 mm) plus faces the user excludes by clicking; no hand-drawn zones. One top
  finish for the whole export (crossed lines, Hilbert curve, concentric). The project carries per-object and
  per-volume settings only: presets stay with the slicer (`config_containers` empty). A part prints the way it
  lies in the log.
- 2026-12-19: export settings (top finish, fuzzy skin) are per part, set on the selected parts from the Export tab's
  part list (the same selection as the Parts tab); finish "none" leaves a part without ring pattern (e.g. a carved
  lid with too many faces to exclude one by one). This supersedes "one top finish for the whole export". Tab order:
  Log, Parts, Export.
- 2026-12-19: on/off settings are switches, never buttons that stay highlighted (it wasn't clear a highlighted button
  was a toggle). Export overlays are patterns, not colours. Fuzzy skin goes on outside edges by default (per part,
  "Faces"), so carved patterns, slots and holes need no clicking; excluded faces remain for exceptions; "Isolate"
  makes hidden faces reachable.
- 2026-12-19: a part can be left untreated: top finish "None" plus fuzzy skin "None" (which greys out thickness and
  point distance) exports it with no modifiers. The preview shows untreated surfaces in a plain material colour: a part
  with neither has no figure anywhere; with no top finish, only its fuzzy faces show the figure (on the Export tab).
- 2026-12-19: the part list fills the panel's free height and scrolls inside it, so the controls below stay in view
  with many parts. The kumiko sample stays at 6 parts (changing an assembly's parts hides its saved layouts);
  `research/add_wedges.py` can add the 8 wedges for a test.
- 2026-12-19: a click on empty space (either view) selects nothing; with nothing selected the per-part controls (Move,
  Turn, Top finish, Fuzzy skin) are greyed out and inert. Excluded faces and packing are not per part and stay on.
- 2026-12-19: moving and turning parts happens in the log view with handles after PrusaSlicer's (the user's
  slicer): a Move / Rotate tool, chosen with buttons that show only while something is selected, or M / R. The
  handles are drawn on a 2D canvas over the WebGL view (crisp at any size, simple to hit-test). The axis sliders
  and turn-step buttons became number fields for exact values. The fixed-view buttons (Front / Back / Top, 3/4 /
  End / Side / Top) became a view cube per view plus icon buttons; the log view's options moved to a drawer.
- 2026-12-19: picking a packing strategy no longer packs straight away: it only picks it, and **Pack all parts**
  (lit when out of date) lays every part out again. Packing replaces every placement, so it is one deliberate
  action, never a side effect of a picker (it is still undoable).
- 2026-12-19: parts no longer have colours of their own (the part list has no swatches). The selection is tinted
  (by default) light green in both views; in the log view the other parts are tinted blue, so every part stands out from the log's
  wood. In the assembly view unselected parts show only their wood.
- 2026-12-19: the user picks every display colour in one **Colours** popover, opened from a palette button in either
  view: earlywood, latewood, outside the log, selected parts, parts not selected (log view); **Reset colours**.
  Kept in this browser. The assembly view's legend shows the colours but no longer edits them. Defaults (the user's picks):
  earlywood #b5835a, latewood #986a44, outside #7d7d7d, selected light green #8ff0a4, not selected blue #62a0ea;
  the tint strengths are fixed.
- 2026-12-19: the log view outlines each part so neighbouring parts read apart: a pass renders part ids, and a screen
  pass darkens pixels whose neighbours hold another id (another part, the log's cut faces or the background). Only
  edges between parts are drawn, never a part's own notches or creases. Thin and dark at 60%; in both views.
- 2026-12-19: two packing strategies, not three: **Stacked** (was balanced) and **Flat**. Compact (least volume) had
  no goal of its own: on a small log it matched balanced, on a big one flat. Older saves holding balanced or compact
  load as stacked.
- 2026-12-19: export for OrcaSlicer too, picked in a **Slicer** menu above Export (kept in this browser). Same geometry
  and settings, renamed to Orca's names. Orca's top surfaces follow `solid_infill_direction`, so that carries the
  grain angle. Labelled "OrcaSlicer" only until Bambu Studio is tested.
- 2026-12-19: a control that is off says, in its tooltip, how to turn it on ("Select one or more parts to move or
  rotate them", "Nothing to undo", "Tick End cut to move it"…). The per-part sections are disabled fieldsets, not
  inert, so hovering them still shows the tooltip.
- 2026-12-19: a reload reopens the last imported file (kept in this browser's IndexedDB; meshes are too big for
  localStorage) with its last layout, not the sample. A file that no longer opens is forgotten and the sample loads.
  Importing a single object no longer warns ("one solid body"): one part is a valid assembly.
- 2026-12-19: a body wound inside out (negative signed volume, as in some STL exports) is turned right side out on
  import. The assembly view culls back faces, so such a part showed its inside; the export's booleans need it too.
- 2026-12-19: **Merge thin bands** (per part, on by default, under Top finish). The slicer fills each band of a top
  face on its own, and one narrower than a line (or than whole concentric loops) is left as a gap. With it on, each
  level top face's earlywood is opened then closed by MERGE/2 (0.45 mm, manifold's 2D offsets), so no band of either
  wood is narrower than 0.9 mm, then extruded as the top skin. Sloped tops keep the exact bands. The preview still
  draws the exact field: the two differ only in strips too thin to print. Measured on the kumiko bottom panel
  (PrusaSlicer 3 defaults, top layer left unfilled): concentric 1.9 % → 0.7 %, crossed lines 1.3 % → 0.4 %. No
  slicer setting did it: narrower top lines and gap fill didn't help, classic walls made it worse, and ironing
  (which the export turns off per part) would flatten the line direction that shows the rings.
- 2026-12-19: **Print layout** (Export tab): the user opens the as-printed file next to the assembly, and each part
  prints in its pose there, with the rings of where it sits in the log. Made for the clamshell box: placed closed in
  the log so the figure runs across the seam, printed open flat (the lid turned 180° about the hinge, interlocked
  with the base). A per-part print turn was rejected: it can't express print-in-place parts, whose relative pose must
  be exact. Parts not found in the file print as in the log (the status line names them). The layout is stored as
  poses (not the file) in the history and saved layouts. Supersedes "a part prints the way it lies in the log".
- 2026-12-20: on an upright phone the views fill the screen and the controls are a **bottom sheet** under them, with
  a handle: drag it to any height and it snaps to peek (just the tabs), half or full; a tap steps up a size. The log
  view's cut controls move from its View drawer into the sheet's **View** tab, shown only while the log view is. **Both** is hidden at 820 px and
  below (two views too small to use). The colours / home / whole-log buttons sit left of the view cube, on the top
  row. Desktop and landscape are unchanged.
