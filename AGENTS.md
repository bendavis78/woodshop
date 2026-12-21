# Woodshop

A web tool that makes 3D prints look like they were cut from one real log. You load an assembly, lay its parts out
in a log generated from a seed, and export a 3MF whose modifier volumes print the growth rings: they change the
top-surface fill angle and add fuzzy skin on free edges. The user arranges the plates in their slicer.

Read `DESIGN.md` before changing behaviour: it holds the model, the decisions and the open UX questions.
Record new decisions there (dated) when they are made.

## Hard rules

- **The app makes no aesthetic choices.** It packs parts into the log (apart, tightly, inside the bark) and makes
  them easy to arrange; where the figure goes is the user's call. No scoring or optimising of the look.
- **Static and client-side.** No backend, no server-side processing, no accounts. Everything runs in the browser
  (WebGL2, Web Workers, WebAssembly) and the site deploys as static files.
- **Never add PandaN's log mesh** (MakerWorld 868884, `wood_log.npz` / `log.b64.txt` in the go-board project) or
  data derived from it to this repo. Its licence for redistribution is unknown; that is why the log is procedural.
  Research scripts in `research/` may read it from the go-board checkout, but their outputs stay out of git.
- **The rings in the preview and in the export come from the same field.** If the generator changes, change the
  shader, the JS generator and the export together (and `research/proclog.py` if it is still used).
- **Modifiers are thin skins that follow the part's surface** (≤ ~0.6 mm, 2–3 layers), never bounding-box slabs.
  Fuzzy bands are recessed by the fuzz thickness so they never stand proud of the smooth surface.
- **Modelled brims / mouse ears are exactly one first layer thick.** Make them wider, never thicker.

## Words

Use generic words in the UI and code: **log** (the generated tree), **part** (one object of the user's assembly), **assembly** (the
uploaded file). Not "plank" or "board", except in kumiko-specific sample names.
Earlywood = dark band = odd band index; latewood = light.

## Layout

- `app/`: the page. `index.html` (markup + CSS) and `js/` (ES modules, no build step):
  `log.js` (generator + CPU field + GLSL twin), `mat.js`, `mesh.js` (split, box axes, exposure, print-layout matching), `importers.js`
  (3MF / STL / OBJ), `layout.js` (placement maths, packing, checks), `render.js` (WebGL2),
  `tasks.js` + `worker.js` (heavy steps off the main thread), `gizmo.js` (move / rotate handles in the log view),
  `viewcube.js` (the views' orientation cubes), `sample.js` (the kumiko box),
  `export.js` (joints, earlywood skins, fuzz recess, the PrusaSlicer 3 project), `main.js` (UI). The kumiko box is the sample assembly (`meta.json`, `parts.b64.txt`: base64, since the artifact
  host serves no raw binary).
- `tests/`: `node --test tests/` (or `npm test`; run `npm install` once for manifold-3d): splitting, box axes, packing,
  export (kumiko box and synthetic assemblies), print layouts (matching parts by shape, print poses, grouping).
- `research/`: Python used to measure PandaN's log and design the generator (`proclog.py` is the numpy twin of the
  JS generator; seeds do not match between the two).

## Code

- Plain scripts or ES modules, no bundler until there is a real reason; pin any CDN library to an exact version.
- Libraries: `manifold-3d` 4.0.0 (WASM, booleans for the recess) and `fflate` 0.8.2 (3MF zips), both from jsDelivr in
  the browser; tests load manifold-3d from `node_modules` (devDependency).
- Heavy geometry runs in Web Workers so the page stays responsive.
- Units: the log works in "log units" (the generator's own, ring width ~2.1); the scale (default 0.5, set as the log's diameter) maps
  them to mm. Parts are in mm.

## Run and check

- Serve locally: `python3 research/serve.py`, open http://127.0.0.1:8765/. It sends `Cache-Control: no-store`:
  with plain `http.server` the browser (and Playwright's persistent profile) keeps stale ES modules that `?v=N`
  on the page URL doesn't reach. `window.woodshop` exposes state / reports for checks.
- Packing changes: run `node --test tests/` and compare the printed fill and time.
- Export changes: slice the result with the PrusaSlicer 3 flatpak CLI and look at the G-code (fuzzy walls, top lines).
- Check UI changes in a real browser (Playwright): desktop ~1440×860 and phone 390×844, with no page scroll, no
  sideways overflow, and no console errors. Look at the screenshots; show renders to the user for visual work.
- Python tools run with `uv run --with ...`; never pip.
- Publishing: `.github/workflows/pages.yml` runs the tests and deploys `app/` to GitHub Pages on every push to main.

## Slicers

PrusaSlicer 3 (flatpak) is the user's slicer and the first export target. OrcaSlicer (`/usr/bin/orca-slicer`, 2.5.3)
is the second: its own 3MF layout (`Metadata/model_settings.config`) and setting names (`ORCA_KEYS` in export.js).
Check Orca exports with its CLI: `--export-3mf` round trip, then `--slice 0` (the default printer needs `G92 E0` in
`layer_change_gcode` before it slices). Bambu Studio shares the format but is not installed or tested.
