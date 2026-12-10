# Builds the website from the pages in D:\OpenThePortal\property:
#   corridors.html -> public/index.html, the previz for OTP: the 3D walk-through and the chase speed, nothing else
#                  -> public/plan/index.html, Matt's plan: design tools, parts, steps, budget (not linked from the previz)
#   face.html      -> public/face/index.html, the show player
#   lights.html    -> public/lights/index.html, the bulb-can lighting plan for the build crew (not linked)
#   show.html      -> public/show/index.html and public/show/panel/index.html, the tunnel show on the iMac (not linked)
# The previz drops everything between <!--plan--> and <!--/plan--> and uncomments the <!--previz ... previz--> block.
# It is also written to previz.html, the claude.ai copy. Each site page is wrapped in a full document (the artifact
# gets its document from claude.ai). Run data/inject.py first so face.html carries Timecrow's clips. The clips are
# served from public/media as hard links to data/, so each stays one copy on disk.
import os
from datetime import datetime
import re
from pathlib import Path
from urllib.parse import quote

root = Path(__file__).resolve().parent
src = root.parent
pub = root / 'public'

ICON = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#000"/>'
        '<rect x="34" y="10" width="24" height="26" fill="#fff"/><rect x="36" y="12" width="20" height="22" fill="#e8e8e8"/>'
        '<polygon points="12,44 34,11 34,35" fill="rgba(255,255,255,0.45)"/><rect x="4" y="40" width="10" height="8" fill="#fff"/></svg>')
SAFE = '<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}</style>\n'


def doc(html, extra=''):
    i = html.index('</style>') + len('</style>')
    head, body = html[:i], html[i:]
    return ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
            '<meta name="robots" content="noindex, nofollow">\n'
            f'<link rel="icon" href="data:image/svg+xml,{quote(ICON)}">\n'
            f'{extra}{head}\n</head>\n<body>{body}\n</body>\n</html>\n')


def previz(html):
    html, n = re.subn(r'<!--plan-->.*?<!--/plan-->\n?', '', html, flags=re.S)
    assert n >= 2, n
    assert html.count('<!--previz\n') == 1 and html.count('previz-->\n') == 1
    return html.replace('<!--previz\n', '').replace('previz-->\n', '')


plan = (src / 'corridors.html').read_text(encoding='utf-8')
viz = previz(plan)
(src / 'previz.html').write_text(viz, encoding='utf-8')
(pub / 'face').mkdir(parents=True, exist_ok=True)
(pub / 'plan').mkdir(exist_ok=True)
(pub / 'index.html').write_text(doc(viz, SAFE), encoding='utf-8')
(pub / 'plan' / 'index.html').write_text(doc(plan.replace('href="face/index.html"', 'href="../face/index.html"').replace("new Audio('music/", "new Audio('../music/").replace("const MEDIA_DIR = 'media/';", "const MEDIA_DIR = '../media/';"), SAFE), encoding='utf-8')
(pub / 'music').mkdir(exist_ok=True)
(pub / 'music' / 'ambient.mp3').write_bytes((src / 'data' / 'ambient.mp3').read_bytes())
(pub / 'media').mkdir(exist_ok=True)
# the walk-through and its poster come from tools/walkthrough.mjs, which films this build: on a first build they are
# missing, so film them and build again
for clip in ('welcome-idle.mp4', 'welcome-take.mp4', 'walkthrough.mp4', 'walkthrough.jpg'):
    if (src / 'data' / clip).exists():
        (pub / 'media' / clip).unlink(missing_ok=True)
        os.link(src / 'data' / clip, pub / 'media' / clip)
    else:
        print('missing', clip)
# never publish a code index that a tool may leave in the build folder
(pub / '.assetsignore').write_text('.codegraph\n', encoding='utf-8')
(pub / 'lights').mkdir(exist_ok=True)
(pub / 'lights' / 'index.html').write_text(doc((src / 'lights.html').read_text(encoding='utf-8'), SAFE), encoding='utf-8')
(pub / 'lights' / 'corridor-light-plot.png').write_bytes((src / 'refs' / 'corridor-light-plot.png').read_bytes())
(pub / 'face' / 'index.html').write_text(doc((src / 'face.html').read_text(encoding='utf-8')), encoding='utf-8')
(pub / 'robots.txt').write_text('User-agent: *\nDisallow: /\n', encoding='utf-8')
# the tunnel show: /show/ the projector window, /show/panel/ its control panel (one page, two paths), and the service
# worker that keeps both running offline; the build stamp names the worker's cache, so each build refreshes it
stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
show = doc((src / 'show.html').read_text(encoding='utf-8').replace('__BUILD__', stamp))
(pub / 'show' / 'panel').mkdir(parents=True, exist_ok=True)
(pub / 'show' / 'index.html').write_text(show, encoding='utf-8')
(pub / 'show' / 'panel' / 'index.html').write_text(show, encoding='utf-8')
(pub / 'show' / 'sw.js').write_text((src / 'show-sw.js').read_text(encoding='utf-8').replace('__BUILD__', stamp), encoding='utf-8')
(pub / 'chase').mkdir(exist_ok=True)
(pub / 'chase' / 'chase.ino').write_bytes((src / 'chase' / 'chase.ino').read_bytes())
for p in sorted(pub.rglob('*')):
    if p.is_file():
        print(p.relative_to(pub), p.stat().st_size)
