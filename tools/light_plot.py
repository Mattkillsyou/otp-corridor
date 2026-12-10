# The corridor light plot from one layout spec: the plan and the section drawings and the DMX patch and chase tables on the
# /lights/ page (written between the <!--plot-->, <!--patch--> and <!--chase--> markers in lights.html), and the standalone
# sheet refs/corridor-light-plot.html that is rendered to the PNG for the lighting tech. Plan view: Tree Door on the left,
# party on the right, fence on top, Quonset at the bottom. x is to scale; the corridor is drawn 1.8x wide so the beams read.
# Reviewed by workflow wf_2b4ad690-074 (look and technical lenses).
import html
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------- the layout (feet from the Tree Door)
MAIN, GAP, SNOW = 60, 6, 15
END = MAIN + GAP + SNOW                           # the fog screen
SPACING = 7.5
PAIRS = [SPACING / 2 + SPACING * i for i in range(8)]   # bulb-can pairs facing each other across the corridor
GELS = ['Open'] * 4 + ['Lee 203', 'Lee 202', 'Lee 201', 'Lee 200']
PACKS = [(chr(65 + k), 4 * k + 1, SPACING + 2 * SPACING * k) for k in range(4)]   # the 4 owned packs: name, start address, sits at (ft)
OPTI = 7                                          # Opti pars in 7-channel mode
LEDS = [('GAP', 63, 17, 'Pale steel blue'), ('SNOW 1', 67, 31, 'Deep steel blue'), ('SNOW 2', 71, 45, 'Deep steel blue')]
STRIPS = [68, 69.7, 71.3, 73]                     # strip rows end at 73 ft: 73 to 81 ft is Timecrow's stage
MAT = END - 6.6
TC_PROJ = MAT
SNOW_PROJ = 60
DRAPE = END + 7
PC = END + 4                                      # on the mister's shelf past the sheet
HAZER_AT, LOWFOG_AT = 15, 68.5
HAZER, LOWFOG = 101, 111
SPEAKERS = [('SPK 1', 7.5), ('SPK 2', 30), ('SPK 3', 66), ('SPK TC', 79.5)]   # all on the fence side
STEP_M = SPACING * 0.3048


def chase_rows():
    rows = []
    for name, v in (('SLOW', 3), ('4 M/S', 4), ('FAST', 5)):
        step = STEP_M / v
        fade = round(2 * step, 1)                 # about a two-pair tail
        dark = math.ceil((3 + fade) / step)       # at least 3 s of ember between runs
        lit = len(PAIRS) + 1
        rows.append((name, f'{v} m/s', f'{step:.2f} s', f'{fade:.1f} s', str(dark), f'{lit * step:.1f} s', f'{dark * step - fade:.1f} s', f'{(lit + dark) * step:.1f} s'))
    return rows


def patch_rows():
    rows = []
    for i, ft in enumerate(PAIRS):
        rows.append((f'{2 * i + 1}, {2 * i + 2}', f'P{i + 1}', f'{ft:g} ft', PACKS[i // 2][0], GELS[i]))
    for name, ft, a, colour in LEDS:
        rows.append((f'{a}, {a + OPTI}', f'{name} LED pair', f'{ft} ft', 'Direct', colour))
    rows.append((str(HAZER), 'Hazer', f'{HAZER_AT} ft', 'Direct', ''))
    rows.append((str(LOWFOG), 'Low fog', f'{LOWFOG_AT} ft', 'Direct', ''))
    return rows


# ---------------------------------------------------------------- plan drawing (viewBox 1000 x 420)
X0, SC = 50.0, 10.0                               # x = X0 + ft * SC, 90 ft across
TOP, BOT = 134.0, 214.0
MID = (TOP + BOT) / 2
CAN = {'Open': '#FFFFFF', 'Lee 203': '#eef3ff', 'Lee 202': '#d6e6ff', 'Lee 201': '#b3d0ff', 'Lee 200': '#8ab6ff'}
BEAM = {'Open': 'rgba(255,214,160,0.22)', 'Lee 203': 'rgba(240,232,218,0.20)', 'Lee 202': 'rgba(218,230,248,0.20)',
        'Lee 201': 'rgba(186,210,255,0.22)', 'Lee 200': 'rgba(140,180,255,0.24)'}
LED_BEAM = {'GAP': 'rgba(160,188,232,0.26)', 'SNOW 1': 'rgba(95,140,240,0.26)', 'SNOW 2': 'rgba(95,140,240,0.26)'}


def x(ft):
    return X0 + ft * SC


def t(px, py, s, size=9, anchor='start', cls='', fill=None):
    f = f' style="fill:{fill}"' if fill else ''
    c = f' class="{cls}"' if cls else ''
    return f'<text x="{px:.1f}" y="{py:.1f}" font-size="{size}" text-anchor="{anchor}"{c}{f}>{html.escape(s)}</text>'


COVE = 1.0                                       # each uplight row takes about a foot of floor, behind its cove board
WY = (BOT - TOP) / 4.5                            # drawn px per ft across the corridor


def wash(cx, top, colour):
    # an uplight on the floor at the wall's base: a stripe of light up the wall (seen from above, the lit wall) and the
    # glow of its beam rising in the haze
    wall = TOP if top else BOT
    gy = TOP + 7 if top else BOT - 7
    return (f'<line x1="{cx - 5:.1f}" y1="{wall}" x2="{cx + 12:.1f}" y2="{wall}" stroke="{colour.replace("0.2", "0.9")}" stroke-width="6"/>'
            f'<circle cx="{cx + 2:.1f}" cy="{gy}" r="11" fill="{colour}"/>')


def can(cx, top, fill):
    # a PAR can standing on the floor at the wall's base, lens up
    cy = TOP + 7 if top else BOT - 7
    return (f'<rect x="{cx - 6:.1f}" y="{cy - 6:.1f}" width="12" height="12" fill="{fill}"/>'
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="3.5" fill="#000"/>')


def led(cx, top):
    cy = TOP + 7 if top else BOT - 7
    return f'<circle cx="{cx:.1f}" cy="{cy}" r="6.5" fill="#3d6dff" stroke="#9fd4ff"/>'


def speaker(cx):
    cy = TOP - 7
    return (f'<rect x="{cx - 4:.1f}" y="{cy - 4:.1f}" width="8" height="8" fill="#000" stroke="#FFFFFF"/>'
            f'<path d="M{cx - 4:.1f} {cy + 4:.1f} L{cx - 8:.1f} {cy + 9:.1f} M{cx + 4:.1f} {cy + 4:.1f} L{cx + 8:.1f} {cy + 9:.1f}" stroke="#FFFFFF" fill="none"/>')


def projector(cx, cy, label):
    return (f'<polygon points="{cx - 8:.1f},{cy - 7} {cx + 6:.1f},{cy} {cx - 8:.1f},{cy + 7}" fill="#FFFFFF"/>'
            + t(cx - 1, cy - 10, label, 7, 'middle', fill='#E6E6E6'))


def plan_svg(title_id):
    o = [f'<svg viewBox="0 0 1000 420" role="img" aria-labelledby="{title_id}" xmlns="http://www.w3.org/2000/svg">']
    o.append(f'<title id="{title_id}">Corridor light plot, plan view: Tree Door on the left, the lot fence along the top, the Quonset along the bottom. 8 pairs of bulb PAR cans uplighting both walls, facing each other every 7.5 ft in the 60 ft main corridor, graded from open to deep blue gels, an LED pair in the 6 ft gap, two LED pairs and four fabric strip rows at the start of the 15 ft snow section, the clear stage for Timecrow with the mat, his projector and the fog screen at 81 ft, a black drape past the screen. Dimmer packs A to D, a hazer outside the fence at 15 ft, low fog at 68.5 ft, four speakers on the fence, DMX chained from the mini PC past the screen.</title>')
    o.append('<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#C9C9C9"/></marker></defs>')
    o.append(t(x(0), 22, 'TREE DOOR', 11, cls='big'))
    o.append(t(x(MAIN / 2), 22, 'MAIN CORRIDOR 60 FT', 11, 'middle', 'big'))
    o.append(t(x(MAIN + GAP / 2), 22, 'GAP 6 FT', 10, 'middle', 'big'))
    o.append(t(x(MAIN + GAP + SNOW / 2), 22, 'SNOW 15 FT', 11, 'middle', 'big'))
    for a, b in ((0, MAIN), (MAIN, MAIN + GAP), (MAIN + GAP, END)):
        o.append(f'<line x1="{x(a):.1f}" y1="34" x2="{x(b):.1f}" y2="34" stroke="#727272" marker-start="url(#ar)" marker-end="url(#ar)"/>')
    o.append(f'<rect x="{x(0):.1f}" y="{TOP}" width="{x(MAIN) - x(0):.1f}" height="{BOT - TOP}" fill="#050505" stroke="#FFFFFF" stroke-width="2"/>')
    o.append(f'<rect x="{x(MAIN + GAP):.1f}" y="{TOP}" width="{x(END) - x(MAIN + GAP):.1f}" height="{BOT - TOP}" fill="#060a14" stroke="#FFFFFF" stroke-width="2"/>')
    for y in (TOP, BOT):
        o.append(f'<line x1="{x(MAIN):.1f}" y1="{y}" x2="{x(MAIN + GAP):.1f}" y2="{y}" stroke="#727272" stroke-dasharray="4 4"/>')
    o.append(t(x(0) - 4, TOP + 6, 'FENCE', 7, 'end', fill='#7A7A7A'))
    o.append(t(x(0) - 4, BOT, 'QUONSET', 7, 'end', fill='#7A7A7A'))
    o.append(t(x(0) - 4, MID + 3, '4.5 FT', 7, 'end'))
    # Timecrow's stage: mat, his projector and beam, the sheet, the drape and the way round it
    o.append(f'<polygon points="{x(TC_PROJ) + 6:.1f},{MID - 2} {x(END) - 2:.1f},{TOP + 8} {x(END) - 2:.1f},{BOT - 8}" fill="rgba(255,255,255,0.07)"/>')
    o.append(f'<rect x="{x(MAT) - 14:.1f}" y="{MID - 24}" width="28" height="48" fill="none" stroke="#7A7A7A"/>')
    o.append(t(x(MAT), MID + 26 + 9, 'MAT', 7, 'middle'))
    o.append(projector(x(TC_PROJ), MID - 2, 'TIMECROW'))
    o.append(f'<line x1="{x(END):.1f}" y1="{TOP + 1}" x2="{x(END):.1f}" y2="{BOT - 1}" stroke="#FFFFFF" stroke-width="5"/>')
    o.append(t(x(END) - 2, TOP - 52, 'FOG SCREEN', 9, 'end', 'big'))
    o.append(f'<line x1="{x(END):.1f}" y1="{TOP - 48}" x2="{x(END):.1f}" y2="{TOP - 2}" stroke="#FFFFFF"/>')
    o.append(f'<line x1="{x(DRAPE):.1f}" y1="{TOP - 10}" x2="{x(DRAPE):.1f}" y2="{BOT - 18}" stroke="#727272" stroke-width="4"/>')
    o.append(t(x(DRAPE), TOP - 16, 'BLACK DRAPE', 7, 'middle'))
    o.append(f'<path d="M{x(END) + 6:.1f} {BOT - 8} Q{x(DRAPE) - 4:.1f} {BOT + 2} {x(DRAPE) + 10:.1f} {BOT - 6}" fill="none" stroke="#C9C9C9" marker-end="url(#ar)"/>')
    o.append(t(x(DRAPE) + 8, MID + 3, 'PARTY', 9, cls='big'))
    # snow: strips, snow projector, low fog
    for s in STRIPS:
        o.append(f'<line x1="{x(s):.1f}" y1="{TOP + 4}" x2="{x(s):.1f}" y2="{BOT - 4}" stroke="#E6E6E6" stroke-dasharray="2 3"/>')
    o.append(f'<polygon points="{x(SNOW_PROJ) + 6:.1f},{MID} {x(STRIPS[-1]) + 4:.1f},{TOP + 6} {x(STRIPS[-1]) + 4:.1f},{BOT - 6}" fill="rgba(255,255,255,0.05)"/>')
    o.append(projector(x(SNOW_PROJ), MID, 'SNOW'))
    o.append(f'<rect x="{x(LOWFOG_AT) - 6:.1f}" y="{BOT - 15}" width="16" height="9" fill="#000" stroke="#9fd4ff"/>')
    # cove boards in front of the uplight rows, and the walkway between them
    for cy in (TOP + COVE * WY, BOT - COVE * WY):
        o.append(f'<line x1="{x(0) + 2:.1f}" y1="{cy:.1f}" x2="{x(MAIN) - 2:.1f}" y2="{cy:.1f}" stroke="#727272" stroke-dasharray="6 3"/>')
    o.append(t(x(0) + 4, MID + 3, f'WALKWAY {4.5 - 2 * COVE:.1f} FT', 7, fill='#E6E6E6'))
    # light, then fixtures
    for i, ft in enumerate(PAIRS):
        o.append(wash(x(ft), True, BEAM[GELS[i]]))
        o.append(wash(x(ft), False, BEAM[GELS[i]]))
    for name, ft, _a, _c in LEDS:
        o.append(wash(x(ft), True, LED_BEAM[name]))
        o.append(wash(x(ft), False, LED_BEAM[name]))
    for i, ft in enumerate(PAIRS):
        o.append(can(x(ft), True, CAN[GELS[i]]))
        o.append(can(x(ft), False, CAN[GELS[i]]))
        o.append(t(x(ft), TOP - 28, f'P{i + 1}', 8, 'middle', 'big'))
        o.append(t(x(ft), TOP - 17, str(2 * i + 1), 7, 'middle'))
        o.append(t(x(ft), BOT + 23, str(2 * i + 2), 7, 'middle'))
    for name, ft, a, _c in LEDS:
        o.append(led(x(ft), True))
        o.append(led(x(ft), False))
        o.append(t(x(ft), TOP - 28, name.replace('SNOW ', 'S'), 8, 'middle', 'big'))
        o.append(t(x(ft), TOP - 17, str(a), 7, 'middle'))
        o.append(t(x(ft), BOT + 23, str(a + OPTI), 7, 'middle'))
    for name, ft in SPEAKERS:
        o.append(speaker(x(ft)))
        anchor, lx = ('end', x(ft) + 6) if name == 'SPK TC' else ('middle', x(ft))
        o.append(t(lx, TOP - 40, name, 7, anchor, fill='#E6E6E6'))
    # hazer outside the fence, nozzle through it
    hx = x(HAZER_AT)
    o.append(f'<rect x="{hx - 9:.1f}" y="52" width="18" height="10" fill="#000" stroke="#9fd4ff"/>')
    o.append(t(hx + 13, 61, f'HAZER {HAZER}', 7, fill='#9fd4ff'))
    o.append(f'<line x1="{hx:.1f}" y1="62" x2="{hx:.1f}" y2="{TOP + 14}" stroke="#9fd4ff" marker-end="url(#ar)"/>')
    # dimmer packs (they hang on the Quonset-side ledger between their pairs)
    PY = 262
    for name, a, ft in PACKS:
        cx = x(ft)
        o.append(f'<rect x="{cx - 17:.1f}" y="{PY}" width="34" height="20" fill="#000" stroke="#FFFFFF"/>')
        o.append(t(cx, PY + 14, f'{name} {a}', 8, 'middle', 'big'))
        first = (a - 1) // 2
        for k in (first, first + 1):
            if k < len(PAIRS):
                o.append(f'<line x1="{cx:.1f}" y1="{PY}" x2="{x(PAIRS[k]):.1f}" y2="{BOT + 14}" stroke="#3A3A3A"/>')
    # mini PC past the sheet and the DMX chain: PC, snow pairs, gap pair, low fog, packs D to A, hazer
    DY = 318
    pcx = x(PC)
    o.append(f'<rect x="{pcx - 18:.1f}" y="{PY}" width="36" height="20" fill="#FFFFFF"/>')
    o.append(t(pcx, PY + 14, 'PC', 8, 'middle', fill='#000'))
    o.append(f'<line x1="{pcx:.1f}" y1="{PY + 20}" x2="{pcx:.1f}" y2="{DY}" stroke="#9fd4ff" stroke-dasharray="5 3"/>')
    lx0 = min(hx, x(PACKS[0][2]))                  # the chain's far end: pack A or the hazer, whichever is nearer the door
    o.append(f'<line x1="{pcx:.1f}" y1="{DY}" x2="{lx0:.1f}" y2="{DY}" stroke="#9fd4ff" stroke-dasharray="5 3"/>')
    for _n, ft, _a, _c in LEDS:
        o.append(f'<line x1="{x(ft):.1f}" y1="{DY}" x2="{x(ft):.1f}" y2="{BOT + 28}" stroke="#9fd4ff" stroke-dasharray="2 3"/>')
        o.append(f'<circle cx="{x(ft):.1f}" cy="{DY}" r="2.5" fill="#9fd4ff"/>')
    for _n, _a, ft in PACKS:
        o.append(f'<line x1="{x(ft):.1f}" y1="{DY}" x2="{x(ft):.1f}" y2="{PY + 20}" stroke="#9fd4ff" stroke-dasharray="2 3"/>')
        o.append(f'<circle cx="{x(ft):.1f}" cy="{DY}" r="2.5" fill="#9fd4ff"/>')
    lf = x(LOWFOG_AT) + 2
    o.append(f'<line x1="{lf:.1f}" y1="{DY}" x2="{lf:.1f}" y2="{BOT - 6}" stroke="#9fd4ff" stroke-dasharray="2 3"/>')
    o.append(f'<circle cx="{lf:.1f}" cy="{DY}" r="2.5" fill="#9fd4ff"/>')
    o.append(t(lf, DY + 14, f'LOW FOG {LOWFOG}', 7, 'middle', fill='#9fd4ff'))
    o.append(f'<line x1="{lx0:.1f}" y1="{DY}" x2="{lx0 - 10:.1f}" y2="{DY}" stroke="#9fd4ff" stroke-dasharray="5 3"/>')
    o.append(t(lx0 - 14, DY + 3, 'TO HAZER, TERMINATOR', 7, 'end', fill='#9fd4ff'))
    o.append(t(pcx + 22, DY + 3, 'DMX', 7, fill='#9fd4ff'))
    o.append(t(x(0), DY + 30, 'PACKS SIT BEHIND THE QUONSET-SIDE COVE BOARD, BETWEEN THEIR PAIRS', 7, fill='#7A7A7A'))
    # legend
    L1, L2 = 372, 396
    o.append(f'<rect x="50" y="{L1 - 8}" width="11" height="9" fill="#FFFFFF"/>' + t(67, L1, 'BULB CAN, OPEN', 8))
    o.append(f'<rect x="170" y="{L1 - 8}" width="11" height="9" fill="#d6e6ff"/><rect x="184" y="{L1 - 8}" width="11" height="9" fill="#8ab6ff"/>' + t(201, L1, 'BULB CAN, LEE 203 TO 200', 8))
    o.append(f'<circle cx="368" cy="{L1 - 4}" r="5" fill="#3d6dff" stroke="#9fd4ff"/>' + t(378, L1, 'LED OPTI, 7 CH', 8))
    o.append(f'<rect x="486" y="{L1 - 9}" width="16" height="10" fill="#000" stroke="#FFFFFF"/>' + t(508, L1, 'DIMMER PACK, START ADDRESS', 8))
    o.append(f'<rect x="54" y="{L2 - 8}" width="8" height="8" fill="#000" stroke="#FFFFFF"/>' + t(67, L2, 'SPEAKER', 8))
    o.append(f'<rect x="170" y="{L2 - 9}" width="16" height="10" fill="#000" stroke="#9fd4ff"/>' + t(192, L2, 'HAZER, LOW FOG', 8))
    o.append(f'<polygon points="340,{L2 - 9} 352,{L2 - 4} 340,{L2 + 1}" fill="#FFFFFF"/>' + t(358, L2, 'PROJECTOR', 8))
    o.append(f'<line x1="480" y1="{L2 - 4}" x2="510" y2="{L2 - 4}" stroke="#9fd4ff" stroke-dasharray="5 3"/>' + t(516, L2, 'DMX', 8))
    o.append(f'<line x1="580" y1="{L2 - 9}" x2="580" y2="{L2 + 1}" stroke="#E6E6E6" stroke-dasharray="2 3"/>' + t(588, L2, 'FABRIC STRIP ROW', 8))
    o.append('</svg>')
    return '\n'.join(o)


# ---------------------------------------------------------------- section drawing, looking toward the party (viewBox 520 x 430)
def section_svg(title_id):
    P = 40.0                                       # px per ft
    FL, LX = 390.0, 170.0                          # floor y, fence x
    RX = LX + 4.5 * P                              # Quonset wall at the floor
    y = lambda ft: FL - ft * P
    lean = lambda ft: RX + 1.33 * P * (ft / 7.5) ** 1.6   # the Quonset curves away about 16 in by 7.5 ft
    o = [f'<svg viewBox="0 0 560 440" role="img" aria-labelledby="{title_id}" xmlns="http://www.w3.org/2000/svg">']
    o.append(f'<title id="{title_id}">Corridor section looking toward the party: the lot fence on the left, the Quonset wall curving away on the right, roof at about 8.5 ft. A bulb can on the floor at the base of each wall behind an 18 in cove board, washing up its wall, the walkway between the boards, a guest with eye line at 5.3 ft.</title>')
    o.append(t(280, 22, 'SECTION, LOOKING TOWARD THE PARTY', 11, 'middle', 'big'))
    wall = ' '.join(f'{lean(f):.1f},{y(f):.1f}' for f in [i * 0.5 for i in range(19)])
    o.append(f'<line x1="{LX - 40:.1f}" y1="{FL}" x2="{lean(9) + 40:.1f}" y2="{FL}" stroke="#FFFFFF" stroke-width="2"/>')
    o.append(f'<line x1="{LX:.1f}" y1="{FL}" x2="{LX:.1f}" y2="{y(8.7):.1f}" stroke="#FFFFFF" stroke-width="3"/>')
    o.append(f'<polyline points="{wall}" fill="none" stroke="#FFFFFF" stroke-width="3"/>')
    o.append(f'<line x1="{LX - 10:.1f}" y1="{y(8.5):.1f}" x2="{lean(8.5) + 10:.1f}" y2="{y(8.5):.1f}" stroke="#727272" stroke-dasharray="6 4"/>')
    o.append(t(lean(8.5) + 16, y(8.5) + 3, 'ROOF ABOUT 8.5 FT', 8))
    o.append(t(LX - 8, y(4), 'FENCE', 9, 'end'))
    o.append(t(lean(4) + 12, y(4), 'QUONSET', 9))
    # uplights on the floor at each wall's base, washing up the wall, behind an 18 in cove board
    for wx, d in ((LX, 1), (RX, -1)):
        top = lean(8.5) if d < 0 else LX
        o.append(f'<polygon points="{wx + d * 6:.1f},{FL - 16:.1f} {wx + d * 30:.1f},{FL - 16:.1f} {top + d * 26:.1f},{y(8.5):.1f} {top + d * 2:.1f},{y(8.5):.1f}" fill="rgba(255,214,160,0.22)"/>')
        o.append(f'<rect x="{min(wx + d * 4, wx + d * 28):.1f}" y="{FL - 16:.1f}" width="24" height="16" fill="#FFFFFF"/>')
        o.append(f'<line x1="{wx + d * COVE * P:.1f}" y1="{FL:.1f}" x2="{wx + d * COVE * P:.1f}" y2="{y(1.5):.1f}" stroke="#727272" stroke-width="4"/>')
    o.append(t(LX + COVE * P + 6, y(1.5) - 6, 'COVE BOARD 18 IN', 7))
    o.append(t(LX + 4, y(8.5) + 14, 'WASH UP THE WALL', 7, fill='#E6E6E6'))
    # guest and eye line
    gx = (LX + RX) / 2
    o.append(f'<circle cx="{gx:.1f}" cy="{y(5.5) + 12:.1f}" r="11" fill="none" stroke="#C9C9C9"/>')
    o.append(f'<path d="M{gx - 18:.1f} {FL} L{gx - 14:.1f} {y(4.6):.1f} Q{gx:.1f} {y(5.2):.1f} {gx + 14:.1f} {y(4.6):.1f} L{gx + 18:.1f} {FL}" fill="none" stroke="#C9C9C9"/>')
    o.append(f'<line x1="{LX:.1f}" y1="{y(5.3):.1f}" x2="{lean(5.3):.1f}" y2="{y(5.3):.1f}" stroke="#7A7A7A" stroke-dasharray="3 3"/>')
    o.append(t(LX - 8, y(5.3) + 3, 'EYES 5.3 FT', 8, 'end'))
    # dimensions
    o.append(f'<line x1="{LX:.1f}" y1="{FL + 18}" x2="{RX:.1f}" y2="{FL + 18}" stroke="#727272" marker-start="url(#sa)" marker-end="url(#sa)"/>')
    o.append(t((LX + RX) / 2, FL + 34, '4.5 FT AT THE FLOOR', 8, 'middle'))
    o.append(f'<line x1="{LX + COVE * P:.1f}" y1="{y(0.4):.1f}" x2="{RX - COVE * P:.1f}" y2="{y(0.4):.1f}" stroke="#E6E6E6" marker-start="url(#sa)" marker-end="url(#sa)"/>')
    o.append(t((LX + RX) / 2, y(0.4) - 6, f'WALKWAY {4.5 - 2 * COVE:.1f} FT', 7, 'middle', fill='#E6E6E6'))
    o.insert(1, '<defs><marker id="sa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#C9C9C9"/></marker></defs>')
    o.append('</svg>')
    return '\n'.join(o)


# ---------------------------------------------------------------- page blocks
def table(head, rows, numeric=(0,)):
    th = ''.join(f'<th>{h}</th>' for h in head)
    body = ''.join('<tr>' + ''.join(f'<td class="v">{html.escape(c)}</td>' if i in numeric else f'<td>{html.escape(c)}</td>' for i, c in enumerate(r)) + '</tr>' for r in rows)
    return f'<div class="tablewrap">\n<table><thead><tr>{th}</tr></thead><tbody>{body}</tbody></table>\n</div>'


def blocks():
    plot = ('<div class="map">\n' + plan_svg('plan-title') + '\n</div>\n'
            '<div class="map section">\n' + section_svg('section-title') + '\n</div>')
    patch = table(['ADDRESS', 'FIXTURE', 'AT', 'PACK', 'COLOUR'], patch_rows(), numeric=(0, 2))
    chase = table(['BUTTON', 'SPEED', 'STEP', 'FADE OUT', 'DARK STEPS', 'RUN', 'DARK', 'CYCLE'], chase_rows(), numeric=(0, 1, 2, 3, 4, 5, 6, 7))
    return {'plot': plot, 'patch': patch, 'chase': chase}


def update_page():
    p = ROOT / 'lights.html'
    s = p.read_text(encoding='utf-8')
    for name, block in blocks().items():
        s, n = re.subn(rf'<!--{name}-->.*?<!--/{name}-->', lambda m: f'<!--{name}-->\n{block}\n<!--/{name}-->', s, flags=re.S)
        assert n == 1, (name, n)
    p.write_text(s, encoding='utf-8')


def sheet():
    b = blocks()
    css = (ROOT / 'tools' / 'plot.css').read_text(encoding='utf-8')
    notes = [
        '8 pairs every 7.5 ft, one bulb can per channel on the 4 owned dimmer packs, 500 W PAR64 at most',
        'Uplights: every can on the floor at its wall\'s base, aimed up the wall, tilted a little toward the party',
        'Lamps MFL, oval\'s long side up the wall; an 18 in black cove board hides each row',
        'Run: P1 to P8 then the GAP pair, warm fading to deep blue, ember at about 10 percent',
        'Optis 7 ch: 1 red, 2 green, 3 blue, 4 macro 0, 5 strobe 0, 6 mode 0, 7 dimmer',
        'Snow pairs steady deep steel blue 15 to 25 percent, dipping to 5 percent through each welcome',
        '73 to 81 ft is Timecrow\'s stage: no strips, no lights, black drape 7 ft past the screen',
        'Hazer outside the fence at 15 ft, lowest output; low fog water-based, inside at 68.5 ft',
        'Music on SPK 1 and 2, wind on SPK 3, Timecrow alone on SPK TC (8 in PA aimed at the mat)',
        'DMX: Enttec Pro, 5-pin Optis first, then a 5 to 3-pin turnaround, low fog, packs D to A, hazer, terminator',
    ]
    li = ''.join(f'<li>{html.escape(n)}</li>' for n in notes)
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Corridor Light Plot</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Silkscreen:wght@400;700&family=Space+Grotesk:wght@300..700&display=swap">
<style>{css}</style></head><body><div class="sheet">
<header><div class="eyebrow">MATT BROWN'S</div><h1>CORRIDOR LIGHT PLOT</h1><div class="date">OPEN THE PORTAL, HALLOWEEN ON CHRISTMAS, 12.12.2026</div></header>
<div class="plot">{plan_svg('sheet-plan')}</div>
<div class="cols">
<div><div class="plot sectionbox">{section_svg('sheet-section')}</div><h2>CHASE</h2>{b['chase']}</div>
<div><h2>DMX PATCH, UNIVERSE 1</h2>{b['patch']}</div>
<div><h2>NOTES</h2><ul>{li}</ul></div>
</div></div></body></html>'''


def write_sheet():
    out = ROOT / 'refs' / 'corridor-light-plot.html'
    out.write_text(sheet(), encoding='utf-8')
    return out


if __name__ == '__main__':
    update_page()
    print('sheet', write_sheet())
