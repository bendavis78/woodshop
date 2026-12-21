// The heavy steps, shared by the worker (worker.js) and the main-thread fallback.
import {bounds, partAxes, matchPrint} from './mesh.js';
import {pack} from './layout.js';
import {genLog} from './log.js';
import {readAssembly, FFLATE} from './importers.js';
import {contactMeshes, fuzzFaces, exportProject} from './export.js';

// parts [{name, v, f}] -> adds each part's box and box axes
export function analyse(parts) { for (const p of parts) { p.box = bounds(p.v); p.axes = partAxes(p.v, p.f); } }
export async function importFile(name, buf) { const a = await readAssembly(name, buf); analyse(a.parts); return a; }
export function packTask(parts, k, proc, how) { const t0 = performance.now(), place = pack(parts, k, genLog(proc), how); return {place, ms: performance.now() - t0}; }
export const contactsTask = parts => contactMeshes(parts);
export const fuzzTask = (parts, {place, keep, exp, prints}) => fuzzFaces(parts, place, keep, exp, prints);
// the as-printed file -> {name, prints: per part {M, obj} or null, bodies: how many bodies the file has}
export async function printTask(parts, {name, buf}) { const a = await readAssembly(name, buf); return {name: a.name, prints: matchPrint(parts, a.parts), bodies: a.parts.length}; }
// -> {buf: the .3mf (ArrayBuffer), notes: parts whose recess failed}
export async function exportTask(parts, {place, k, proc, keep, opts, slicer, prints}, progress) {
  const {files, notes} = await exportProject(parts, place, k, proc, keep, opts, progress, slicer, prints);
  const {zipSync} = await import(FFLATE);
  const z = zipSync(files, {level: 6});
  return {buf: z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength), notes};
}
