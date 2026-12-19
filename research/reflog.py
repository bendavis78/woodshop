"""Reference data from PandaN's log: planar cut images (earlywood mask) and a polar ring table.
Cuts are in the log's own frame (units = log units; the kumiko print uses scale 0.5)."""
import numpy as np, math, json
from manifold3d import Manifold, Mesh
from PIL import Image, ImageDraw

def load_log():
    z = np.load('../../cad/production/wood/wood_log.npz')
    me = Mesh(z['v'], z['f'].astype(np.uint32)); me.merge(); return Manifold(me)

def rot(axis, deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    return {'x': np.array([[1,0,0],[0,c,-s],[0,s,c]]), 'y': np.array([[c,0,s],[0,1,0],[-s,0,c]]), 'z': np.array([[c,-s,0],[s,c,0],[0,0,1]])}[axis]

# each cut: plane frame (u, v, n) as rows of R in log coords, origin o; image covers u in [-w/2, w/2], v in [-h/2, h/2]
def board(dist, pitch=0, yaw=0, roll=0, slide=0, w=300, h=150):
    """flat-sawn style face: u along the log axis (z), v across, n radial; the face is dist above the pith."""
    R0 = np.array([[0,0,1],[1,0,0],[0,1,0]], float)          # rows: u = log z, v = log x, n = log y
    R = R0 @ rot('z', roll).T                                  # roll: turn the log about its own axis (log z)
    # tilt the plane: pitch rotates u toward n, yaw rotates u toward v
    P = rot('z', yaw) @ rot('y', pitch)
    R = P @ R
    o = np.array([3, 5, 0], float) + R[2]*dist + R[0]*slide
    return dict(R=R.tolist(), o=o.tolist(), w=w, h=h)

CUTS = {
    'end grain (z=0)':            dict(R=[[1,0,0],[0,1,0],[0,0,1]], o=[3,5,0], w=430, h=430),
    'end grain (z=-200)':         dict(R=[[1,0,0],[0,1,0],[0,0,1]], o=[10,10,-200], w=430, h=430),
    'section through pith':       board(0, w=540, h=430),
    'flat-sawn 156 out, pitch 4': board(156, pitch=4, yaw=2, w=300, h=150),
    'flat-sawn 156 out, pitch 0': board(156, pitch=0, w=540, h=150),
    'near pith 50 out, pitch 4':  board(50, pitch=4, w=300, h=150),
    'quarter-sawn (radial, 30 out)': dict(R=[[0,0,1],[0,1,0],[1,0,0]], o=[33,5,0], w=300, h=150),
    'rift 45deg, 120 out':        board(120, roll=45, pitch=2, w=300, h=150),
    'flat-sawn 156 out, roll 120 pitch 4': board(156, pitch=4, roll=120, w=300, h=150),
    'flat-sawn 156 out, roll 240 pitch 4': board(156, pitch=4, roll=240, w=300, h=150),
}

def render(L, cut, ppu=2.0):
    R = np.array(cut['R'], float); o = np.array(cut['o'], float)
    M = np.hstack([R, (-R @ o)[:, None]])                      # log -> (u, v, n)
    polys = L.transform(M).slice(0.0).to_polygons()
    W, H = int(cut['w']*ppu), int(cut['h']*ppu)
    acc = np.zeros((H, W), bool)
    for p in polys:
        p = np.asarray(p)
        q = [((x+cut['w']/2)*ppu, (cut['h']/2-y)*ppu) for x, y in p]
        im = Image.new('1', (W, H), 0); ImageDraw.Draw(im).polygon(q, fill=1); acc ^= np.array(im)
    # outside the log: a second pass with the convex hull would be wrong for the slanted end; mark via bark: skip
    return acc

def polar(L, zs=np.arange(-260, 261, 10.0), nth=360):
    """per slice: pith centre (smallest-loop centroid near the previous) and sorted boundary radii per angle"""
    out = []; prev = np.array([3., 5.])
    for zz in sorted(zs, key=abs):
        P = [np.asarray(p, float) for p in L.slice(float(zz)).to_polygons()]
        cand = [p for p in P if np.hypot(*(p.mean(0)-prev)) < 40]
        cen = min(cand, key=lambda p: np.ptp(p, 0).sum()).mean(0) if cand else prev
        th = np.linspace(-np.pi, np.pi, nth, endpoint=False); rs = [[] for _ in th]
        for p in P:
            d = p-cen; d2 = np.roll(d, -1, 0)
            for j, t in enumerate(th):
                c, s = math.cos(t), math.sin(t)
                # segment crossing the ray: cross(dir, d) changes sign
                a = c*d[:, 1]-s*d[:, 0]; b = c*d2[:, 1]-s*d2[:, 0]
                m = (a*b < 0)
                if not m.any(): continue
                f = a[m]/(a[m]-b[m]); x = d[m]+(d2[m]-d[m])*f[:, None]
                r = x@np.array([c, s]); rs[j] += r[r > 0].tolist()
        out.append(dict(z=float(zz), cen=cen.tolist(), r=[sorted(x) for x in rs]))
        prev = cen
    return sorted(out, key=lambda d: d['z'])

if __name__ == '__main__':
    import sys, os
    L = load_log(); os.makedirs('ref', exist_ok=True)
    json.dump(CUTS, open('ref/cuts.json', 'w'), indent=1)
    for i, (nm, c) in enumerate(CUTS.items()):
        m = render(L, c, 2.0 if c['w'] < 400 else 1.2)
        Image.fromarray(np.where(m, 70, 225).astype(np.uint8)).save(f'ref/cut{i}.png'); print(i, nm, m.mean().round(2))
    if 'polar' in sys.argv:
        P = polar(L, nth=180); json.dump(P, open('ref/polar.json', 'w')); print('polar', len(P))
