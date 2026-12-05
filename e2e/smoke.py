"""Smoke test: loads the site, walks every view, clicks the heart, saves screenshots, fails on console errors.
usage: python e2e/smoke.py BASE_URL OUT_DIR"""
import sys, os
from playwright.sync_api import sync_playwright
BASE, OUT = sys.argv[1].rstrip('/') + '/', sys.argv[2]
os.makedirs(OUT, exist_ok=True)
CHROME = os.path.expanduser('~/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome')
errs = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'])
    for name, vp in [('desktop', {'width': 1366, 'height': 900}), ('phone', {'width': 390, 'height': 844})]:
        pg = b.new_page(viewport=vp, device_scale_factor=1)
        pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.add_init_script("addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '.nav{position:relative!important}'; document.head.appendChild(st); })")
        pg.goto(BASE); pg.wait_for_selector('#measures .m', timeout=30000); pg.wait_for_timeout(2500)
        pg.screenshot(path=f'{OUT}/{name}-1-home.png', full_page=True)
        for sid in ['lbbb', 'antstemi', 'hyperk', 'wpw']:
            pg.click(f'.scn[data-id={sid}]'); pg.wait_for_timeout(900)
        print(name, 'wpw measures:', pg.inner_text('#measures').replace('\n', ' '))
        pg.screenshot(path=f'{OUT}/{name}-2-wpw.png', full_page=True)
        box = pg.locator('#heart canvas').bounding_box()
        pg.evaluate('window.scrollTo(0,0)'); pg.wait_for_timeout(300); x, y = pg.evaluate('__wf.screenOf(__wf.S.apexFocus)'); pg.mouse.click(x, y); pg.wait_for_timeout(1500)
        print(name, 'after click:', pg.inner_text('#heartTitle'))
        pg.screenshot(path=f'{OUT}/{name}-3-pvc.png', full_page=True)
        pg.click('.tab[data-view=pace]'); pg.wait_for_timeout(1500)
        pg.evaluate('window.scrollTo(0,0)'); pg.wait_for_timeout(300); x, y = pg.evaluate('__wf.screenOf(__wf.S.defaultFocus)'); pg.mouse.click(x, y); pg.wait_for_timeout(1500)
        print(name, 'pace:', pg.inner_text('#paceScore'), pg.inner_text('#paceMsg')[:80])
        pg.screenshot(path=f'{OUT}/{name}-4-pace.png', full_page=True)
        pg.click('.tab[data-view=name]'); pg.wait_for_timeout(1500); pg.click('.choice >> nth=0'); pg.wait_for_timeout(800)
        print(name, 'quiz:', pg.inner_text('#quizFeedback')[:90])
        pg.screenshot(path=f'{OUT}/{name}-5-quiz.png', full_page=True)
        pg.click('.tab[data-view=about]'); pg.wait_for_timeout(500)
        pg.screenshot(path=f'{OUT}/{name}-6-about.png', full_page=True)
        pg.close()
    b.close()
print('console errors:', errs if errs else 'none')
sys.exit(1 if errs else 0)
