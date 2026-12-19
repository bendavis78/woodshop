"""contact sheet: reference cuts (and procedural ones if proc/cutN.png exist), side by side"""
import json, os, sys, matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
C = json.load(open('ref/cuts.json')); names = list(C); sel = [int(a) for a in sys.argv[2:]] or range(len(names))
both = os.path.exists('proc/cut0.png'); cols = 2 if both else 1
fig, ax = plt.subplots(len(sel), cols, figsize=(9*cols, 3.4*len(sel)), squeeze=False)
for r, i in enumerate(sel):
    for c, d in enumerate(['ref', 'proc'][:cols]):
        a = ax[r, c]; a.imshow(plt.imread(f'{d}/cut{i}.png'), cmap='gray', vmin=0, vmax=1); a.axis('off')
        a.set_title(f'{"PandaN" if d == "ref" else "procedural"}: {names[i]}', fontsize=10)
fig.tight_layout(); fig.savefig(sys.argv[1] if len(sys.argv) > 1 else 'sheet.png', dpi=55)
