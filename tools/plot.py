import json, sys
import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
d = json.load(open(sys.argv[1])); L = d['leads']
names = ['I','II','III','aVR','aVL','aVF','V1','V2','V3','V4','V5','V6']
fig, ax = plt.subplots(3, 4, figsize=(16, 8), sharey=(len(sys.argv)<=6))
for i, n in enumerate(names):
    a = ax[(i % 6) % 3 + 0, i // 3] if False else ax[i % 3, i // 3]
    t0=int(sys.argv[4]) if len(sys.argv)>4 else 0; t1=int(sys.argv[5]) if len(sys.argv)>5 else len(L[n]); a.plot([x / 1000 for x in range(t0,t1)], L[n][t0:t1], 'k', lw=0.9); a.set_title(n, loc='left'); a.grid(True, alpha=.3); a.axhline(0, color='r', lw=.4)
fig.suptitle(sys.argv[3] + '  ' + json.dumps(d['measures'])); plt.tight_layout(); plt.savefig(sys.argv[2], dpi=60)
