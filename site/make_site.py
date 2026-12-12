# Builds the website from the pages in D:\OpenThePortal\property:
#   corridors.html -> public/index.html, the previz for OTP: the 3D walk-through and the chase speed, nothing else
#                  -> public/plan/index.html, Matt's plan: design tools, parts, steps, budget (not linked from the previz)
#   face.html      -> public/face/index.html, the show player
#   lights.html    -> public/lights/index.html, the bulb-can lighting plan for the build crew (not linked)
#   show.html      -> public/show/index.html and public/show/panel/index.html, the tunnel show on the iMac (not linked)
#                  -> public/nbc/index.html and public/nbc/panel/index.html, the NBC show (its copy, not linked)
# The previz drops everything between <!--plan--> and <!--/plan--> and uncomments the <!--previz ... previz--> block.
# It is also written to previz.html, the claude.ai copy. Each site page is wrapped in a full document (the artifact
# gets its document from claude.ai). Run data/inject.py first so face.html carries Timecrow's clips. The clips are
# served from public/media as hard links to data/, so each stays one copy on disk.
import json
import os
import shutil
import subprocess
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
# the loop films go out fragmented and without B-frames, so the page can feed them to a MediaSource round after round
# without a seek (show.html, seamless()); made once per source on the GPU and kept beside it (gop: frames between
# keyframes, short where the page seeks to a drawing)
def loop_mp4(path, gop):
    out = path.with_name(path.stem + '.loop.mp4')
    if not out.exists() or out.stat().st_mtime < path.stat().st_mtime:
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-hwaccel', 'cuda', '-i', str(path), '-an', '-c:v', 'h264_nvenc', '-preset', 'p7',
                        '-rc', 'vbr', '-cq', '20', '-b:v', '0', '-bf', '0', '-g', str(gop), '-profile:v', 'high', '-pix_fmt', 'yuv420p',
                        '-movflags', '+frag_keyframe+empty_moov+default_base_moof', str(out)], check=True)
    return out


for clip in ('welcome-idle.mp4', 'welcome-take.mp4', 'walkthrough.mp4', 'walkthrough.jpg'):
    if (src / 'data' / clip).exists():
        (pub / 'media' / clip).unlink(missing_ok=True)
        os.link(loop_mp4(src / 'data' / clip, 12) if clip == 'welcome-idle.mp4' else src / 'data' / clip, pub / 'media' / clip)
    else:
        print('missing', clip)
# the tunnel show's backing tracks and sound effects, made by tools/audio_prep.py with data/audio.json (which the show
# carries inline), linked like the clips. The effects sit under the build stamp: a page carries its own onsets, so a
# service worker from an older build must never answer it with an older cut. The stamp also names the worker's cache.
stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
audio = json.loads((src / 'data' / 'audio.json').read_text(encoding='utf-8'))
shutil.rmtree(pub / 'sfx', ignore_errors=True)
(pub / 'sfx' / stamp).mkdir(parents=True)
for old in (pub / 'music').glob('*.mp3'):
    if old.name != 'ambient.mp3':
        old.unlink()
sounds = [('music', 'music', t[0]) for t in audio['tracks']] + [('sfx', f'sfx/{stamp}', n) for n in [m[0] for m in audio['moments']] + audio['ticks']]
for kind, at, name in sounds:
    (pub / at / f'{name}.mp3').unlink(missing_ok=True)
    os.link(src / 'data' / kind / f'{name}.mp3', pub / at / f'{name}.mp3')
(pub / 'credits.txt').write_bytes((src / 'data' / 'AUDIO-CREDITS.txt').read_bytes())
# Timecrow's lines, under the stamp like the effects (the page carries when each one's last word ends)
shutil.rmtree(pub / 'lines', ignore_errors=True)
(pub / 'lines' / stamp).mkdir(parents=True)
for lid, *_ in audio.get('lines', []):
    os.link(src / 'data' / 'lines' / f'{lid}.mp4', pub / 'lines' / stamp / f'{lid}.mp4')
files = json.dumps(['/show/', '/show/panel/', '/media/welcome-idle.mp4', '/media/welcome-take.mp4'] + [f'/{at}/{n}.mp3' for _, at, n in sounds]
                   + [f'/lines/{stamp}/{lid}.mp4' for lid, *_ in audio.get('lines', [])])
# never publish a code index that a tool may leave in the build folder
(pub / '.assetsignore').write_text('.codegraph\n', encoding='utf-8')
(pub / 'lights').mkdir(exist_ok=True)
(pub / 'lights' / 'index.html').write_text(doc((src / 'lights.html').read_text(encoding='utf-8'), SAFE), encoding='utf-8')
(pub / 'lights' / 'corridor-light-plot.png').write_bytes((src / 'refs' / 'corridor-light-plot.png').read_bytes())
(pub / 'face' / 'index.html').write_text(doc((src / 'face.html').read_text(encoding='utf-8')), encoding='utf-8')
(pub / 'robots.txt').write_text('User-agent: *\nDisallow: /\n', encoding='utf-8')
# the tunnel show: /show/ the projector window, /show/panel/ its control panel (one page, two paths), and the service
# worker that keeps both running offline; the build stamp names the worker's cache, so each build refreshes it
def show_pages(name, files, audio):
    page = doc((src / 'show.html').read_text(encoding='utf-8').replace('__BUILD__', stamp).replace('__SHOW__', name)
               .replace('__FILES__', files).replace('__AUDIO__', json.dumps(audio, separators=(',', ':'))))
    (pub / name / 'panel').mkdir(parents=True, exist_ok=True)
    (pub / name / 'index.html').write_text(page, encoding='utf-8')
    (pub / name / 'panel' / 'index.html').write_text(page, encoding='utf-8')
    (pub / name / 'sw.js').write_text((src / 'show-sw.js').read_text(encoding='utf-8').replace('otp-show-', f'otp-{name}-')
                                      .replace('__BUILD__', stamp).replace('__FILES__', files), encoding='utf-8')


show_pages('show', files, audio)
# the NBC show, /nbc/ and /nbc/panel/ (Matt, 11 Dec): the same page with OTP's doorway film (data/nbc/doorway.mp4, a
# loop cut from refs/otp/doorway-otp.mp4; data/nbc/ stays out of git) in Timecrow's place, and the voice actor's
# welcome and lines (data/nbc/welcome.mp3 and lines/<id>.mp3, measured into data/nbc/audio.json by
# `tools/audio_prep.py nbc`) in place of his. Built only where the film is.
nbc = src / 'data' / 'nbc'
shutil.rmtree(pub / 'nbc', ignore_errors=True)
for old in ('nbc-doorway.mp4', 'nbc-welcome.mp3'):
    (pub / 'media' / old).unlink(missing_ok=True)
if (nbc / 'doorway.mp4').exists():
    vo = json.loads((nbc / 'audio.json').read_text(encoding='utf-8')) if (nbc / 'audio.json').exists() else {}
    nbc_audio = {**audio, 'take': vo.get('take'), 'lines': vo.get('lines', [])}
    nbc_media = [('doorway.mp4', 'nbc-doorway.mp4')] + ([('welcome.mp3', 'nbc-welcome.mp3')] if nbc_audio['take'] else [])
    for name, at in nbc_media:
        os.link(loop_mp4(nbc / name, 96) if name == 'doorway.mp4' else nbc / name, pub / 'media' / at)
    (pub / 'lines' / stamp / 'nbc').mkdir()
    for lid, *_ in nbc_audio['lines']:
        os.link(nbc / 'lines' / f'{lid}.mp3', pub / 'lines' / stamp / 'nbc' / f'{lid}.mp3')
    show_pages('nbc', json.dumps(['/nbc/', '/nbc/panel/'] + [f'/media/{at}' for _, at in nbc_media] + [f'/{at}/{n}.mp3' for _, at, n in sounds]
                                 + [f'/lines/{stamp}/nbc/{lid}.mp3' for lid, *_ in nbc_audio['lines']]), nbc_audio)
(pub / 'trigger.ino').write_bytes((src / 'trigger' / 'trigger.ino').read_bytes())  # the Arduino sketch, to flash from any computer
(pub / 'chase').mkdir(exist_ok=True)
(pub / 'chase' / 'chase.ino').write_bytes((src / 'chase' / 'chase.ino').read_bytes())
for p in sorted(pub.rglob('*')):
    if p.is_file():
        print(p.relative_to(pub), p.stat().st_size)
