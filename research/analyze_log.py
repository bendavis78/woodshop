"""Measure PandaN's ring log (wood_log.npz): bodies, pith path, ring radii per slice, out-of-roundness."""
import numpy as np, sys
from manifold3d import Manifold, Mesh
z = np.load('../../cad/production/wood/wood_log.npz'); v, f = z['v'], z['f']
print('bbox', v.min(0), v.max(0))
me = Mesh(v, f.astype(np.uint32)); me.merge(); L = Manifold(me)
bs = L.decompose(); print('bodies', len(bs))
for zz in (-250, -150, -50, 0, 50, 150, 250):
    P = [np.asarray(p) for p in L.slice(float(zz)).to_polygons()]
    # area-signed polygons: list (signed area, centroid, mean radius from (3,5))
    out = []
    for p in P:
        x, y = p[:, 0], p[:, 1]; a = 0.5*np.sum(x*np.roll(y, -1)-np.roll(x, -1)*y)
        r = np.hypot(x-3, y-5)
        out.append((abs(a), a > 0, p.mean(0), r.mean(), r.std(), len(p)))
    out.sort(key=lambda t: t[3])
    print(f'z={zz}: {len(P)} loops')
    print('  mean radii:', ' '.join(f'{o[3]:.0f}{"+" if o[1] else "-"}' for o in out))
    print('  r std/mean (roundness):', ' '.join(f'{o[4]/o[3]:.2f}' for o in out[::6]))
    print('  centroid of smallest 3:', [np.round(o[2], 1).tolist() for o in out[:3]], ' largest:', np.round(out[-1][2], 1).tolist())
