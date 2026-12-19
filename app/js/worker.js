// Runs file import and packing off the main thread. Keeps the current assembly's parts.
import {importFile, analyse, packTask} from './tasks.js';

let parts = [];
const copy = p => ({name: p.name, v: p.v.slice(), f: p.f.slice(), box: p.box, axes: p.axes});
const ops = {
  async import({name, buf}) { const a = await importFile(name, buf); parts = a.parts; return {...a, parts: parts.map(copy)}; },
  setParts({parts: ps}) { parts = ps; analyse(parts); return parts.map(p => ({box: p.box, axes: p.axes})); },
  pack({k, proc, how}) { return packTask(parts, k, proc, how); },
};
self.onmessage = async e => {
  const {id, op, args} = e.data;
  try { const result = await ops[op](args); self.postMessage({id, result}); }
  catch (err) { self.postMessage({id, error: String(err?.message || err)}); }
};
