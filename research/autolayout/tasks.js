// The heavy steps, shared by the worker (worker.js) and the main-thread fallback.
import {bounds, partAxes, exposures} from './mesh.js';
import {autoOrient, mergeOrient, autoLayout} from './layout.js';
import {genLog} from '../../app/js/log.js';
import {readAssembly} from '../../app/js/importers.js';

// parts [{name, v, f}] -> adds box and axes; returns the automatic orientation
export function analyse(parts) {
  for (const p of parts) { p.box = bounds(p.v); p.axes = partAxes(p.v, p.f); }
  return autoOrient(parts, exposures(parts));
}
export async function importFile(name, buf) {
  const a = await readAssembly(name, buf);
  const auto = analyse(a.parts);
  return {...a, auto};
}
export function layoutTask(parts, auto, over, g, proc) {
  const t0 = performance.now(), ori = mergeOrient(auto, over), L = genLog(proc);
  const res = autoLayout(parts, ori, g, L);
  return {...res, ori, ms: performance.now() - t0};
}
