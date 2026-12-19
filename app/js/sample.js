// The sample assembly: the kumiko box from go-board.

export function sampleParts(meta, buf) {
  return meta.parts.map(p => ({name: NAMES[p.name] || p.name, key: p.name,
    v: new Float32Array(buf.slice(p.voff, p.voff + p.nv*12)), f: new Uint32Array(buf.slice(p.foff, p.foff + p.nt*12))}));
}
const NAMES = {front: 'Front', endR: 'Right end', back: 'Back', endL: 'Left end', lid: 'Lid', bottom: 'Bottom'};
