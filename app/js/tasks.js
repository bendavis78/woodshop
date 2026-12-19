// The heavy steps, shared by the worker (worker.js) and the main-thread fallback.
import {bounds, partAxes} from './mesh.js';
import {pack} from './layout.js';
import {genLog} from './log.js';
import {readAssembly} from './importers.js';

// parts [{name, v, f}] -> adds each part's box and box axes
export function analyse(parts) { for (const p of parts) { p.box = bounds(p.v); p.axes = partAxes(p.v, p.f); } }
export async function importFile(name, buf) { const a = await readAssembly(name, buf); analyse(a.parts); return a; }
export function packTask(parts, k, proc, how) { const t0 = performance.now(), place = pack(parts, k, genLog(proc), how); return {place, ms: performance.now() - t0}; }
