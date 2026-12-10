# Puts Timecrow's two clips into face.html as base64, so the downloaded show player runs offline from one file
# (idempotent: replaces whatever is there). The clips come from the WELCOME composition in D:\OpenThePortal\promo.
import base64, re
from pathlib import Path
root = Path(__file__).resolve().parent.parent


def put(html, pattern, value):
    html, n = re.subn(pattern, lambda m: m.group(1) + value + m.group(3), html, flags=re.S)
    assert n == 1, (pattern, n)
    return html


page = root / 'face.html'
html = page.read_text(encoding='utf-8')
for clip in ('idle', 'take'):
    b64 = base64.b64encode((root / 'data' / f'welcome-{clip}.mp4').read_bytes()).decode()
    html = put(html, rf'(<script type="application/json" id="{clip}-data">")(.*?)("</script>)', b64)
page.write_text(html, encoding='utf-8')
print('face.html', len(html.encode('utf-8')), 'bytes')
