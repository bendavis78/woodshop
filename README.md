# Woodshop

Make 3D prints look as if they were cut from one real log.

**Try it:** https://bendavis78.github.io/woodshop/

Load an assembly (3MF, STL or OBJ), and Woodshop lays its parts out inside a log it generates from a seed, with a
live preview of the growth rings on each part. Move and turn the parts until the figure falls where you want it, then
export a 3MF project for PrusaSlicer 3 or OrcaSlicer. Its modifier volumes print the rings: earlywood bands get a
different top-surface pattern, and fuzzy skin on the earlywood of free edges gives them a wood-like texture. Your printer, filament and print
presets stay as they are; you arrange the plates in the slicer.

Everything runs in the browser. No account, no upload: your files never leave your computer.

## Run it locally

```sh
python3 research/serve.py   # then open http://127.0.0.1:8765/
npm install && npm test     # the tests need manifold-3d from npm
```

There is no build step: `app/` is the whole site, plain ES modules. Pushes to `main` run the tests and publish `app/`
to GitHub Pages.

`DESIGN.md` explains how the log is generated, how parts are packed and exported, and the decisions behind them.
