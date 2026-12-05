"""Compare simulated beats with real patient ECGs from PTB-XL (PhysioNet, CC BY 4.0).

usage: python tools/ptbxl_compare.py CACHE_DIR SIM_BEATS.json OUT.json
  CACHE_DIR      a folder for the downloaded PTB-XL files (kept outside the repo)
  SIM_BEATS.json from `node tools/export_beats.mjs`

For each class, up to N human-validated records (100 Hz) are downloaded, each record is reduced to a median beat
(beats aligned on the QRS energy peak), and the class template is the median of those median beats.
Each simulated scenario is compared with every class template: mean Pearson correlation over the 12 leads in a
window from 150 ms before to 450 ms after the QRS peak (best of +-30 ms shift). A scenario "matches" when its own
class is the closest real class.
PTB-XL: Wagner P, Strodthoff N, Bousseljot R-D, et al. Sci Data 2020;7:154. https://doi.org/10.13026/kfzx-aw45"""
import sys, os, json, ast, urllib.request
import numpy as np, pandas as pd

CACHE, SIM, OUT = sys.argv[1:4]
BASE = 'https://physionet.org/files/ptb-xl/1.0.3/'
N = 40
LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6']
os.makedirs(CACHE, exist_ok=True)

def get(rel):
    p = os.path.join(CACHE, rel.replace('/', '_'))
    if not os.path.exists(p):
        with urllib.request.urlopen(BASE + rel, timeout=60) as r: open(p, 'wb').write(r.read())
    return p

db = pd.read_csv(get('ptbxl_database.csv')); db['scp'] = db.scp_codes.apply(ast.literal_eval)
clean = db[(db.validated_by_human) & db.extra_beats.isna() & db.pacemaker.isna() & db.burst_noise.isna() & db.electrodes_problems.isna()]
CONDUCTION = {'CLBBB', 'CRBBB', 'WPW', 'IRBBB', 'ILBBB', 'LAFB', 'LPFB', 'IVCD'}
def pick(code, stadium=None, only=False):
    m = clean[clean.scp.apply(lambda x: x.get(code, 0) >= 100)]
    if stadium: m = m[m.infarction_stadium1.isin(stadium)]
    if only: m = m[m.scp.apply(lambda x: all(k in (code, 'SR') for k, v in x.items() if v > 0))]
    else: m = m[m.scp.apply(lambda x: not any(k in CONDUCTION and k != code for k in x))]
    return m.sort_values('ecg_id').head(N)
CLASSES = {  # scenario -> (label, PTB-XL selection)
    'normal': ('Normal (NORM)', pick('NORM', only=True)),
    'lbbb': ('Complete LBBB', pick('CLBBB')),
    'rbbb': ('Complete RBBB', pick('CRBBB')),
    'wpw': ('WPW', pick('WPW')),
    'antstemi': ('Anteroseptal MI, acute (stage I)', pick('ASMI', ['Stadium I', 'Stadium I-II'])),
    'infstemi': ('Inferior MI, acute (stage I)', pick('IMI', ['Stadium I', 'Stadium I-II'])),
    'oldant': ('Anteroseptal MI, old (stage III)', pick('ASMI', ['Stadium III'])),
    'oldinf': ('Inferior MI, old (stage III)', pick('IMI', ['Stadium III'])),
}

def read_record(fn):
    hea = open(get(fn + '.hea')).read().split('\n'); dat = np.fromfile(get(fn + '.dat'), dtype='<i2')
    nsig = int(hea[0].split()[1]); gains = [float(l.split()[2].split('/')[0].split('(')[0]) for l in hea[1:1 + nsig]]
    x = dat.reshape(-1, nsig).astype(float) / np.array(gains)
    return x  # samples x 12, mV, 100 Hz

def peaks(x, fs=100):
    e = np.abs(np.diff(x, axis=0)).sum(axis=1); e = np.convolve(e, np.ones(5) / 5, 'same')
    thr = 0.45 * np.percentile(e, 99); out, last = [], -999
    for i in range(1, len(e) - 1):
        if e[i] > thr and e[i] >= e[i - 1] and e[i] >= e[i + 1] and i - last > 0.3 * fs:
            if out and i - out[-1] < 0.3 * fs and e[i] > e[out[-1]]: out[-1] = i
            else: out.append(i)
            last = i
    return out

PRE, POST = 25, 45  # samples at 100 Hz: 250 ms before, 450 ms after the QRS peak
def median_beat(x):
    x = x - np.median(x, axis=0)
    ps = [p for p in peaks(x) if p - PRE >= 0 and p + POST <= len(x)]
    if len(ps) < 3: return None
    b = np.median(np.stack([x[p - PRE:p + POST] for p in ps]), axis=0)
    return b - b[:5].mean(axis=0)  # baseline at the start of the window (PR segment / before P)

def corr(a, b):
    a = a - a.mean(); b = b - b.mean(); d = np.sqrt((a * a).sum() * (b * b).sum()); return float((a * b).sum() / d) if d > 0 else 0.0
W0, W1 = PRE - 15, PRE + 45  # comparison window: -150 .. +450 ms
def match(sim, real):
    best = (-2, 0, None)
    for lag in range(-3, 4):
        s = sim[W0 + lag:W1 + lag]; r = real[W0:W1]
        if len(s) != len(r): continue
        rs = [corr(s[:, k], r[:, k]) for k in range(12)]
        if np.mean(rs) > best[0]: best = (float(np.mean(rs)), lag, rs)
    return best

sim = json.load(open(SIM))
def sim_beat(id_):
    L = sim[id_]['leads']; x = np.stack([np.array(L[k]) for k in LEADS], axis=1)  # 1 kHz
    x = x[: len(x) // 10 * 10].reshape(-1, 10, 12).mean(axis=1)  # -> 100 Hz
    p = int(np.argmax(np.convolve(np.abs(np.diff(x, axis=0)).sum(axis=1), np.ones(5) / 5, 'same')[20:80])) + 20
    b = x[p - PRE:p + POST]; return b - b[:5].mean(axis=0)

templates, counts = {}, {}
for sid, (label, recs) in CLASSES.items():
    beats = []
    for fn in recs.filename_lr:
        try:
            b = median_beat(read_record(fn))
            if b is not None: beats.append(b)
        except Exception as e: print('skip', fn, e)
    templates[sid] = np.median(np.stack(beats), axis=0); counts[sid] = len(beats)
    print(f'{sid}: {label}, {len(beats)} records', flush=True)

res = {'source': 'PTB-XL 1.0.3 (PhysioNet), Wagner et al., Sci Data 2020;7:154, CC BY 4.0', 'window_ms': [-150, 450], 'classes': {}, 'matrix': {}, 'beats': {}}
for sid, (label, recs) in CLASSES.items():
    res['classes'][sid] = {'label': label, 'records': counts[sid], 'ecg_ids': [int(i) for i in recs.ecg_id[:counts[sid]]]}
for sid in CLASSES:
    s = sim_beat(sid); row = {}
    for cid in CLASSES:
        r, lag, per = match(s, templates[cid]); row[cid] = round(r, 3)
        if cid == sid: res['classes'][sid].update({'r_own': round(r, 3), 'per_lead': {k: round(v, 2) for k, v in zip(LEADS, per)},
                                                    'rms_ratio': round(float(np.sqrt((s[W0:W1] ** 2).mean()) / np.sqrt((templates[cid][W0:W1] ** 2).mean())), 2)})
    res['matrix'][sid] = row
    best = max(row, key=row.get); res['classes'][sid]['closest'] = best; res['classes'][sid]['own_is_closest'] = best == sid
    res['beats'][sid] = {'sim': np.round(s, 3).tolist(), 'real': np.round(templates[sid], 3).tolist()}
    print(f"{sid:9s} own r={row[sid]:.2f} closest={best} ({row[best]:.2f})  " + ' '.join(f'{c}:{v:.2f}' for c, v in row.items()), flush=True)
res['own_closest'] = sum(c['own_is_closest'] for c in res['classes'].values())
# Does breaking the heart move the ECG towards the real disease? Compare the broken heart with the healthy simulated
# heart, both against the real disease template.
for sid, c in res['classes'].items():
    if sid == 'normal': continue
    c['r_healthy_sim'] = res['matrix']['normal'][sid]; c['moves_towards'] = c['r_own'] > c['r_healthy_sim']
res['moves_towards'] = sum(1 for k, c in res['classes'].items() if k != 'normal' and c['moves_towards'])
json.dump(res, open(OUT, 'w'))
print('own class closest for', res['own_closest'], 'of', len(CLASSES), '| broken heart closer to the real disease than the healthy model is:', res['moves_towards'], 'of', len(CLASSES) - 1)
open(OUT.replace('.json', '.js'), 'w').write('// generated by tools/ptbxl_compare.py\nexport default ' + json.dumps(res) + ';\n')
