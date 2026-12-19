import fs from 'node:fs';
import {sampleParts} from '../app/js/sample.js';

export function box([x0, y0, z0], [x1, y1, z1], rot = 0) {   // a closed box mesh, optionally turned about z (degrees)
  const c = Math.cos(rot*Math.PI/180), s = Math.sin(rot*Math.PI/180), cx = (x0+x1)/2, cy = (y0+y1)/2, V = [];
  for (let i = 0; i < 8; i++) { const x = i & 1 ? x1 : x0, y = i & 2 ? y1 : y0, z = i & 4 ? z1 : z0;
    V.push(cx + (x-cx)*c - (y-cy)*s, cy + (x-cx)*s + (y-cy)*c, z); }
  const F = [0,2,1, 1,2,3, 4,5,6, 5,7,6, 0,1,4, 1,5,4, 2,6,3, 3,6,7, 0,4,2, 2,4,6, 1,3,5, 3,7,5];
  return {v: new Float32Array(V), f: new Uint32Array(F)};
}
export const cube = (o, s) => box(o, o.map(x => x + s));
export function kumiko() {
  const meta = JSON.parse(fs.readFileSync(new URL('../app/meta.json', import.meta.url)));
  const b = Buffer.from(fs.readFileSync(new URL('../app/parts.b64.txt', import.meta.url), 'utf8'), 'base64');
  return sampleParts(meta, b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}
