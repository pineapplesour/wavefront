"""Record the demo video by driving the real site, one browser context per scene.
usage: python video/record.py BASE_URL OUT_DIR
1. edge-tts narrates every scene of video/scenes.json
2. each scene: a fresh page loads behind a black cover; the cover drops when the app is ready, then the scripted
   actions run for as long as the narration lasts. Playwright records each scene to its own file.
3. ffmpeg cuts each clip from the moment the cover drops (blackdetect), fits it to the narration, burns captions,
   and joins everything -> OUT_DIR/demo.mp4 (+ demo.srt)."""
import sys, os, json, time, subprocess, re, glob, shutil
from playwright.sync_api import sync_playwright

BASE, OUT = sys.argv[1].rstrip('/') + '/', os.path.abspath(sys.argv[2])
ONLY = sys.argv[3].split(',') if len(sys.argv) > 3 else None
HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 1280, 800
EDGE = os.path.expanduser('~/miniconda3/bin/edge-tts'); VOICE = 'en-US-AndrewNeural'
CHROME = os.path.expanduser('~/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome')
os.makedirs(OUT, exist_ok=True)
scenes = json.load(open(os.path.join(HERE, 'scenes.json')))
dur = lambda f: float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout)
for s in scenes:
    mp3, said = os.path.join(OUT, f"tts_{s['id']}.mp3"), os.path.join(OUT, f"tts_{s['id']}.txt")
    if not os.path.exists(mp3) or not os.path.exists(said) or open(said).read() != s['say']:
        subprocess.run([EDGE, '--voice', VOICE, '--rate=+4%', '--text', s['say'], '--write-media', mp3], check=True, capture_output=True)
        open(said, 'w').write(s['say'])
    s['dur'] = dur(mp3) + 0.6
    print(s['id'], round(s['dur'], 1), flush=True)

def scroll_to(pg, sel, off=70):
    pg.evaluate("([s, o]) => { const e = document.querySelector(s); window.scrollTo({ top: e.getBoundingClientRect().top + scrollY - o, behavior: 'smooth' }); }", [sel, off])

def click_cell(pg, expr):
    x, y = pg.evaluate(f'__wf.screenOf({expr})'); pg.mouse.move(x, y, steps=12); pg.wait_for_timeout(250); pg.mouse.click(x, y)

def cursor(pg):  # a visible mouse pointer, since headless recordings do not show one
    pg.evaluate("""() => { if (document.getElementById('demo-cur')) return; const c = document.createElement('div'); c.id = 'demo-cur';
      c.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;border-radius:50%;background:rgba(49,130,246,.35);border:2px solid #3182f6;z-index:2147483646;pointer-events:none;transform:translate(-50%,-50%);transition:transform .05s';
      document.documentElement.appendChild(c); addEventListener('mousemove', e => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
      addEventListener('mousedown', () => c.style.transform = 'translate(-50%,-50%) scale(.7)', true); addEventListener('mouseup', () => c.style.transform = 'translate(-50%,-50%)', true); }""")

def act_intro(pg, w):
    w(9000); pg.mouse.wheel(0, 0)
def act_normal(pg, w):
    scroll_to(pg, '.layout', 76); w(800); pg.evaluate("__wf.S.t = -40"); w(16000)
def act_lbbb(pg, w):
    scroll_to(pg, '#scenarioList', 80); w(1200); pg.hover('.scn[data-id=lbbb]'); w(500); pg.click('.scn[data-id=lbbb]'); w(1500)
    scroll_to(pg, '.layout', 76); w(600); pg.evaluate("__wf.S.t = -40"); w(11000); scroll_to(pg, '#ecg12', 120)
def act_stemi(pg, w):
    scroll_to(pg, '#scenarioList', 80); w(800); pg.click('.scn[data-id=antstemi]'); w(1200)
    scroll_to(pg, '.layout', 76); w(500)
    for l in ['V2', 'V3', 'V4']: pg.click(f'.chip[data-l={l}]'); w(250)
    pg.evaluate("__wf.S.t = 120"); w(7000); scroll_to(pg, '#ecg12', 120)
def act_potassium(pg, w):
    pg.click('#tweakBtn'); w(100); scroll_to(pg, '#tweakBtn', 90); w(600)
    for k in [5.0, 6.0, 7.0, 7.8, 8.8]:
        box = pg.locator('#tw_K').bounding_box()
        pg.mouse.move(box['x'] + 8 + (box['width'] - 16) * (k - 3.5) / 5.5, box['y'] + box['height'] / 2, steps=4)
        pg.evaluate("k => { const e = document.getElementById('tw_K'); e.value = k; e.dispatchEvent(new Event('input')); }", k); w(450)
    w(500); print('K after act:', pg.evaluate("[document.getElementById('tw_K').value, JSON.stringify(__wf.S.tweak)]"), flush=True)
def act_pvc(pg, w):
    scroll_to(pg, '.layout', 76); w(1200); click_cell(pg, '__wf.S.defaultFocus'); w(5200)
    click_cell(pg, '__wf.S.lvLat'); w(4000); scroll_to(pg, '#ecg12', 120)
def act_pace(pg, w):
    pg.evaluate('__wf.newPace(__wf.S.lvLat)'); w(1500); pg.evaluate('window.scrollTo({top: 0})')
    click_cell(pg, '__wf.S.defaultFocus'); w(3500); scroll_to(pg, '#paceEcg', 260); w(3000)
    pg.click('#paceHint'); w(3500); pg.evaluate('window.scrollTo({top: 0, behavior: "smooth"})'); w(1200)
    click_cell(pg, '__wf.near(__wf.pace.target, 7, 10)'); w(2500); scroll_to(pg, '#paceEcg', 260)
def act_quiz(pg, w):
    scroll_to(pg, '#quizEcg', 150); w(4000); pg.click('.choice[data-id="' + pg.evaluate('__wf.quiz.cur.id') + '"]'); w(2000); pg.evaluate('window.scrollTo({top: 0, behavior: "smooth"})')
def act_how(pg, w):
    w(2500); scroll_to(pg, '#about h2:nth-of-type(2)', 80); w(4500); scroll_to(pg, '#about table', 90); w(3000)
    pg.evaluate("() => { const h = [...document.querySelectorAll('#about h2')].find(e => e.textContent.includes('real patients')); window.scrollTo({top: h.getBoundingClientRect().top + scrollY - 70, behavior: 'smooth'}) }"); w(4500)
    scroll_to(pg, '.ptbgrid', 90)
def act_close(pg, w):
    w(1000); pg.click('#predictText'); pg.keyboard.type('Wide QRS, V1 negative, broad R in V6', delay=12); w(300); pg.click('#predictShow'); w(1500); pg.evaluate("__wf.S.t = -40")

ACTS = {'intro': ('', act_intro), 'normal': ('', act_normal), 'lbbb': ('', act_lbbb), 'stemi': ('', act_stemi), 'potassium': ('', act_potassium),
        'pvc': ('', act_pvc), 'pace': ('#pace', act_pace), 'quiz': ('#name', act_quiz), 'how': ('#about', act_how), 'close': ('#explore?s=lbbb&mode=predict', act_close)}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'])
    for s in scenes:
        if ONLY and s['id'] not in ONLY: continue
        d = os.path.join(OUT, 'raw', s['id']); shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
        ctx = b.new_context(viewport={'width': W, 'height': H}, record_video_dir=d, record_video_size={'width': W, 'height': H})
        ctx.add_init_script("""addEventListener('DOMContentLoaded', () => { const k = document.createElement('div'); k.id = 'cover'; k.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483647'; document.documentElement.appendChild(k); })""")
        pg = ctx.new_page()
        pg.goto(BASE + ACTS[s['id']][0]); pg.wait_for_selector('#ecg12', state='attached'); pg.wait_for_function('() => window.__wf && __wf.S.result', timeout=60000)
        pg.wait_for_timeout(1500); cursor(pg); pg.mouse.move(W * 0.75, H * 0.85)
        pg.evaluate("() => document.getElementById('cover').remove()")
        t0 = time.monotonic()
        def w(ms):
            end = time.monotonic() + ms / 1000
            while time.monotonic() < end: time.sleep(min(0.1, end - time.monotonic()))
        ACTS[s['id']][1](pg, w)
        while time.monotonic() - t0 < s['dur'] + 0.3: time.sleep(0.1)
        ctx.close()
        print('recorded', s['id'], round(time.monotonic() - t0, 1), flush=True)
    b.close()

# ---------------------------------------------------------------- assemble
def srt_time(t): h, r = divmod(t, 3600); m, s_ = divmod(r, 60); return f'{int(h):02}:{int(m):02}:{int(s_):02},{int(round((s_ % 1) * 1000)):03}'
def chunks(text):
    parts, out, cur = re.split(r'(?<=[.,!?:])\s+', text), [], ''
    for p_ in parts:
        if len(cur) + len(p_) > 80 and cur: out.append(cur); cur = p_
        else: cur = (cur + ' ' + p_).strip()
    if cur: out.append(cur)
    return out
clips, srt, t = [], [], 0.0
for k, s in enumerate(scenes):
    raw = glob.glob(os.path.join(OUT, 'raw', s['id'], '*.webm'))[0]
    fixed = os.path.join(OUT, 'raw', s['id'], 'fixed.mkv')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', raw, '-c', 'copy', fixed], check=True)
    bd = subprocess.run(['ffmpeg', '-hide_banner', '-i', fixed, '-vf', 'blackdetect=d=0.3:pix_th=0.05', '-an', '-f', 'null', '-'], capture_output=True, text=True).stderr
    ends = [float(x) for x in re.findall(r'black_end:([\d.]+)', bd)]
    st = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=start_time', '-of', 'csv=p=0', fixed], capture_output=True, text=True).stdout.strip()
    st = float(st) if st not in ('', 'N/A') else 0.0
    a = (ends[0] - st) if ends else 0.0
    clip = os.path.join(OUT, f'clip{k:02}.mp4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{a + 0.05:.3f}', '-i', fixed, '-i', os.path.join(OUT, f"tts_{s['id']}.mp3"),
                    '-filter_complex', f"[0:v]fps=30,tpad=stop_mode=clone:stop_duration=5,trim=duration={s['dur']:.3f},setpts=PTS-STARTPTS[v];[1:a]apad,atrim=duration={s['dur']:.3f}[a]",
                    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', clip], check=True)
    cs = chunks(s['say']); tot = sum(len(c) for c in cs); acc = t + 0.15
    for c in cs:
        d_ = (s['dur'] - 0.6) * len(c) / tot; srt.append((acc, acc + d_, c)); acc += d_
    clips.append(clip); t += s['dur']
    print('clip', s['id'], 'cover ends at', round(a, 2), flush=True)
with open(os.path.join(OUT, 'demo.srt'), 'w') as f:
    for i, (a, e, c) in enumerate(srt, 1): f.write(f'{i}\n{srt_time(a)} --> {srt_time(e)}\n{c}\n\n')
lst = os.path.join(OUT, 'list.txt'); open(lst, 'w').write(''.join(f"file '{c}'\n" for c in clips))
joined = os.path.join(OUT, 'joined.mp4')
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', joined], check=True)
# captions sit in a dark band under the app, so they never cover the UI
style = "FontName=Pretendard,FontSize=12,PrimaryColour=&H00FFFFFF,BorderStyle=1,Outline=0,Shadow=0,MarginV=8,Bold=1"
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', joined, '-vf', f"pad={W}:{H + 120}:0:0:color=0x191f28,subtitles={os.path.join(OUT, 'demo.srt')}:force_style='{style}'",
                '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'copy', os.path.join(OUT, 'demo.mp4')], check=True)
print('demo.mp4', round(dur(os.path.join(OUT, 'demo.mp4')), 1), 's')
