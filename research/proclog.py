"""Procedural growth-ring log: the same structure measured in PandaN's log (reflog.py), from a seed + a few params.
  rings  = one 2D ring shape (eccentricity + lobes, sum of harmonics) carried along a bending pith path
  widths = random band widths (alternating earlywood / latewood), cumulative -> boundary radii
  age(p) = index of the band containing rho = |q| / (1 + shape(theta)),  q = (x, y) - pith(z)
  earlywood = odd band index (inside a ring body), the same even-odd rule as the print modifiers.
The browser versions (app/js/log.js: rhoAt and FIELD_GLSL) port field(); keep them in step."""
import numpy as np, math, json

DEFAULTS = dict(seed=7, radius=200.0, width=2.1, width_var=0.45, early=0.5,
                ecc=0.07, lobes=0.012, lobe_max=12, bend=12.0, bend_len=520.0, runs=0.35, kink=0.15, wobble=0.0, knots=0)

class Log:
    def __init__(self, **kw):
        p = dict(DEFAULTS); p.update(kw); self.p = p
        rng = np.random.default_rng(p['seed'])
        # band widths: gamma around the mean; even bands latewood, odd earlywood (share = early)
        n = int(p['radius']/p['width']*1.6)+8
        k = 1/max(p['width_var'], 1e-3)**2
        w = rng.gamma(k, 1/k, n)*p['width']
        # runs of good and bad years: a slow random trend over ~6 rings (12 bands)
        t = np.convolve(rng.normal(0, 1, n+24), np.hanning(25), 'same')[12:12+n]; t /= t.std()+1e-9
        w *= np.exp(p['runs']*t)
        w[1::2] *= 2*p['early']; w[0::2] *= 2*(1-p['early'])
        self.B = np.concatenate([[0], np.cumsum(w)])          # boundary radii (B[0] = 0 at the pith)
        # ring shape: harmonic 1 = eccentric pith; 2..lobe_max = lobes, decaying gently
        m = np.arange(1, p['lobe_max']+1)
        amp = np.where(m == 1, p['ecc'], p['lobes']*rng.uniform(.3, 1.3, len(m))*(3/np.maximum(m, 3))**.5)
        self.H = np.stack([m, amp, rng.uniform(0, 2*np.pi, len(m))], 1)
        # pith path: two slow sines per axis
        self.P = [(rng.uniform(.6, 1)*p['bend'], p['bend_len']*rng.uniform(.8, 1.2), rng.uniform(0, 2*np.pi)) for _ in range(4)]

    def pith(self, z):
        (a0, l0, f0), (a1, l1, f1), (a2, l2, f2), (a3, l3, f3) = self.P
        q = self.p['kink']
        x = a0*np.sin(2*np.pi*z/l0+f0) + q*a1*np.sin(2*np.pi*z/(.37*l1)+f1)
        y = a2*np.sin(2*np.pi*z/l2+f2) + q*a3*np.sin(2*np.pi*z/(.41*l3)+f3)
        return x, y

    def rho(self, x, y, z):
        cx, cy = self.pith(z); qx, qy = x-cx, y-cy
        r = np.hypot(qx, qy); th = np.arctan2(qy, qx)
        s = sum(a*np.cos(m*th+f) for m, a, f in self.H)
        s = s*np.clip(r/30, 0, 1)                    # rings round off near the pith
        return r/(1+s)

    def band(self, x, y, z):
        """band index (odd = earlywood); -1 outside the bark"""
        rho = self.rho(x, y, z); k = np.searchsorted(self.B, rho)-1
        return np.where(rho > self.p['radius'], -1, k)

def render(log, cut, ppu=2.0):
    R = np.array(cut['R'], float); o = np.array(cut['o'], float)
    W, H = int(cut['w']*ppu), int(cut['h']*ppu)
    u = (np.arange(W)+.5)/ppu-cut['w']/2; v = cut['h']/2-(np.arange(H)+.5)/ppu
    U, V = np.meshgrid(u, v)
    pts = o[None, None]+U[..., None]*R[0]+V[..., None]*R[1]
    pts = pts - [3, 5, 0]          # the reference cuts are placed about PandaN's pith (3, 5); ours sits at 0
    k = log.band(pts[..., 0], pts[..., 1], pts[..., 2])
    return np.where(k < 0, 1.0, np.where(k % 2 == 1, 70/255, 225/255))

if __name__ == '__main__':
    import sys, os
    from PIL import Image
    kw = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    log = Log(**kw); C = json.load(open('ref/cuts.json')); os.makedirs('proc', exist_ok=True)
    for i, (nm, c) in enumerate(C.items()):
        img = render(log, c, 2.0 if c['w'] < 400 else 1.2)
        Image.fromarray((img*255).astype(np.uint8)).save(f'proc/cut{i}.png')
    print('rings', len(log.B)//2, 'params', log.p)
