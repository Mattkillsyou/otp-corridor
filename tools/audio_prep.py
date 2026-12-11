# Makes the tunnel show's sound from the downloaded originals listed below: the backing tracks (data/music/<id>.mp3),
# the moments' sound effects and the chase's bell (data/sfx/<id>.mp3), data/audio.json (the panel names, and
# for each moment its length, its loudness 50 times a second and its onsets, which the lights follow) and
# data/AUDIO-CREDITS.txt. Then run site/make_site.py. Needs ffmpeg and numpy. (Encoding is CPU work: there is no GPU
# path for MP3.)
#   python D:/OpenThePortal/property/tools/audio_prep.py
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

DATA = Path(__file__).resolve().parent.parent / 'data'
SRC = Path(__file__).resolve().parent.parent / 'refs' / 'audio' / 'originals'  # private (refs/ stays out of git); the
# licence research for each is in refs/audio/research.json
SR = 44100

# backing tracks, in the order ALL plays them: id, panel name, original, start s, length s (None: to the end),
# extra ffmpeg filter, credit
TRACKS = [
    ('christmaseve', 'CHRISTMAS EVE 1916', 'music-gramophone/gayler-christmas-eve-1916/cusb-cyl5372d.mp3', 0.55, 182.95, 'adeclick',
     '"Christmas Eve (A Fantasie on Old German Christmas Carols)": traditional German carols, transcribed and played on celesta by Robert Gayler. Edison Blue Amberol 3036, 1916. Public domain in the US (https://cylinders.library.ucsb.edu/licensing.php). Transfer courtesy of the University of California, Santa Barbara Library, UCSB Cylinder Audio Archive, Cylinder 5372. Source: https://www.library.ucsb.edu/OBJID/Cylinder5372. Cut, declicked, made mono, levelled and faded.'),
    ('musicbox', 'MUSIC BOX', 'music-celesta/wooden-musicbox-silent-night/wooden-christmas-music-box-mark-robotham-2021.opus', 10, 214.66, '',
     '"Wooden Christmas Music Box" playing Silent Night (Franz Xaver Gruber, 1818; setting from an anonymous music-box movement). Recorded by Mark Robotham, 2021. Licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Source: https://commons.wikimedia.org/wiki/File:Wooden_Christmas_Music_Box_Mark_Robotham_2021.opus. Cut, made mono, levelled and faded.'),
    ('sugarplum', 'SUGAR PLUM', 'music-celesta/sugarplum-moscow-rno/tchaikovsky-sugar-plum-fairy-moscow-conservatory.webm', 0.2, 98.6, 'acompressor=threshold=-36dB:ratio=1.6:attack=200:release=2000:knee=4,afade=t=out:st=94.55:d=0.5,apad=whole_dur=98.6',
     '"Dance of the Sugar Plum Fairy" from The Nutcracker by Pyotr Ilyich Tchaikovsky (composer\'s own orchestration). Russian National Orchestra, conductor Vladislav Lavrik. Video by Moscow Conservatory, 2019. Licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Source: Wikimedia Commons, https://commons.wikimedia.org/wiki/File:Чайковский_Танец_Феи_Драже_из_балета_Щелкунчик.webm. Audio extracted, cut, gently compressed, made mono, levelled and faded.'),
    ('stillenacht', 'SILENT NIGHT 1924', 'music-gramophone/elmo-stille-nacht-1924/Stille Nacht.wav', 0, 181.1, 'highpass=f=70',
     '"Stille Nacht, heilige Nacht" by Franz Xaver Gruber (arrangement for violin and organ uncredited). Sascha Elmo (Efim Schachmeister), violin, with organ. Polyphon 50398, matrix 588½ az, c. 1924. Public domain, Public Domain Mark 1.0 (https://creativecommons.org/publicdomain/mark/1.0/). Source: Internet Archive, https://archive.org/details/stillenacht_201909. Cut, low rumble filtered, made mono, levelled and faded.'),
]
# Matt's NO (10 Dec 2026, approval page): not built, kept in case one comes back
DROPPED = [
    ('musicbox-slow', 'MUSIC BOX SLOW', 'music-celesta/wooden-musicbox-silent-night/wooden-christmas-music-box-mark-robotham-2021.opus', 10, 184.9, 'asetrate=38098,aresample=48000,afade=t=out:st=180.55:d=0.35[dry];anoisesrc=r=48000:c=pink:a=1:d=7.5:seed=1225,highpass=f=150,lowpass=f=2400,lowpass=f=2400,afade=t=in:st=0.03:d=0.06,afade=t=out:st=0.09:d=7.41:curve=exp,volume=0.049,aeval=exprs=val(0)+not(n)[ir];[dry][ir]afir=irnorm=-1:irfmt=mono,atrim=end=184.90',
     '"Wooden Christmas Music Box" playing Silent Night (Franz Xaver Gruber, 1818; setting from an anonymous music-box movement). Recorded by Mark Robotham, 2021. Licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Source: https://commons.wikimedia.org/wiki/File:Wooden_Christmas_Music_Box_Mark_Robotham_2021.opus. Cut, slowed and lowered four semitones, reverb added, made mono, levelled and faded.'),
    ('shchedryk', 'SHCHEDRYK 1922', 'music-carols/shchedryk-1922-koshetz/Shchedryks_Carol_of_the_Bells_1922.oga', 0.25, 73.75, 'highpass=f=70',
     '"Shchedryk" by Mykola Leontovych (his own choral setting). Ukrainian National Chorus, conductor Oleksandr Koshetz, recorded in New York, autumn 1922. Public domain, Public Domain Mark 1.0 (https://creativecommons.org/publicdomain/mark/1.0/). Source: https://commons.wikimedia.org/wiki/File:Shchedryk%27s_%22Carol_of_the_Bells%22_(1922).oga. Cut, low rumble filtered, made mono, levelled and faded.'),
    ('emmanuel', 'EMMANUEL', 'music-carols/veni-emmanuel-fylling-bodo/Veni_Veni_Emmanuel_-_Jon_Fylling.opus', 1.5, 148.8, 'acompressor=threshold=-30dB:ratio=1.6:attack=300:release=3000:knee=6,alimiter=limit=0.3:attack=5:release=100:level=disabled:latency=1',
     '"Veni, Veni Emmanuel" (traditional), arranged and directed by Jon Fylling. Bodø Kammerkor and Bodø Strykekvintett, with Jan Ivar Vorren (liturgist), Rønvik Church, Bodø, 13 December 2020. Licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Source: https://commons.wikimedia.org/wiki/File:Veni,_Veni_Emmanuel_-_Jon_Fylling.opus. Cut, gently compressed and peak limited, made mono, levelled and faded.'),
]
# moments, in the panel's order: id, panel name, original, start s, length s, extra filter, onsets (how far under
# the loudest moment an onset may be, dB; the least gap between two, s), credit
# quieter onsets for the moments whose lights also follow them (dB under, least gap s, rise dB): the thunder's rolls
SOFT = {'thunder': (13, 0.15, 5)}
MOMENTS = [
    ('thunder', 'THUNDER', 'sfx-weather-bells-clock/thunder-koenig-strike-1/thunder_strike_1-Mike_Koenig.wav', 0.7, 8.5, "alimiter=limit=0.45:attack=1:release=10:level=disabled:latency=1,asetnsamples=n=64,volume='1-0.3317*clip((t-1.05)/0.25,0,1)*clip((5.45-t)/0.2,0,1)':eval=frame,afade=t=out:st=6.5:d=2", (6, 0.15),
     '"Thunder Strike 1" by Mike Koenig, licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/), from SoundBible: https://soundbible.com/2015-Thunder-Strike-1.html. Cut, made mono, peak-limited, the rumble between the claps turned down, levelled and faded.'),
    ('sleigh', 'SLEIGH', 'sfx-sleigh-portal/sleigh-layers.wav', 0, 9, "asetnsamples=n=64:p=0,volume='1/sqrt(1+pow((t-4.5)/1.2,2))':eval=frame,afade=t=in:d=1.5:silence=0.15,afade=t=out:st=7:d=2,alimiter=limit=0.22:attack=1:release=10:level=0:latency=1", (6, 0.6),
     '"Bells of Santa Claus #2" (https://bigsoundbank.com/bells-of-santa-claus-2-s1124.html), "Horse gallop, passage, tall grass" (https://bigsoundbank.com/horse-gallop-passage-tall-grass-s1851.html) and "Whoosh #4" (https://bigsoundbank.com/whoosh-4-s1796.html), all by Joseph Sardin, BigSoundBank, CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/). Layered (the hooves and the whoosh at the bells\' loudest), shaped to swell and fade like a sleigh passing, peak-limited, levelled and faded.'),
    ('laugh', 'HO HO HO', 'sfx-creatures-ghosts/laugh-sb-santa-jolly-laugh/santa-jolly-laugh.wav', 0, 3.35, 'asetrate=30870,aresample=44100,atrim=end=3.35,acompressor=threshold=-26dB:ratio=3:attack=4:release=60:knee=4', (20, 0.2),
     '"Santa Clause Jolly Laugh" by Mike Koenig, SoundBible, CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/), https://soundbible.com/1255-Santa-Clause-Jolly-Laugh.html. Cut, made mono, slowed and pitched down (played at 0.7 speed), compressed, levelled and faded.'),
    ('crow', 'CROW', 'sfx-creatures-ghosts/crow-bsb-3464/bsb-3464.wav', 2.37, 4.83, 'alimiter=limit=0.53:attack=1:release=20:level=disabled:latency=1', (20, 0.4),
     '"Carrion Crow #4" by Le tiroir du fond, BigSoundBank sound #3464, CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/), https://bigsoundbank.com/carrion-crow-4-s3464.html. Cut, peak-limited, levelled and faded.'),
    ('ghost', 'GHOST', 'sfx-creatures-ghosts/ghost-bsb-2051/bsb-2051.wav', 0, 8, '', (6, 1),
     '"Ghost #6" by Joseph Sardin, BigSoundBank sound #2051, CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/), https://bigsoundbank.com/ghost-6-s2051.html. Cut, levelled and faded.'),
    ('knock', 'KNOCK', 'sfx-creatures-ghosts/knock-cw-pdsounds-knocking-wood-door/Knocking_on_wood_or_door.ogg', 0, 5.6, 'asplit=5[a][b][c][d][e];[a]atrim=start=0.7602:end=1.3602,asetpts=PTS-STARTPTS,afade=t=in:d=0.003,afade=t=out:st=0.35:d=0.25,adelay=60:all=1,apad=whole_dur=1.26[k1];[b]atrim=start=4.852:end=5.452,asetpts=PTS-STARTPTS,volume=1dB,afade=t=in:d=0.003,afade=t=out:st=0.35:d=0.25,apad=whole_dur=1.15[k2];[c]atrim=start=2.8739:end=3.4739,asetpts=PTS-STARTPTS,volume=7dB,afade=t=in:d=0.003,afade=t=out:st=0.35:d=0.25,apad=whole_dur=1.1[k3];[d]atrim=start=0.7602:end=1.3602,asetpts=PTS-STARTPTS,afade=t=in:d=0.003,afade=t=out:st=0.35:d=0.25,apad=whole_dur=1.15[k4];[e]atrim=start=4.852:end=5.552,asetpts=PTS-STARTPTS,volume=1dB,afade=t=in:d=0.003,afade=t=out:st=0.4:d=0.3,apad=whole_dur=0.94[k5];[k1][k2][k3][k4][k5]concat=n=5:v=0:a=1,acompressor=detection=peak:threshold=-28dB:ratio=8:attack=1:release=120:knee=6:makeup=8,alimiter=limit=0.35:attack=0.5:release=10:level=disabled:latency=1,aformat=sample_fmts=fltp', (20, 0.4),
     '"Knocking on Wood or Door" by stephan (pdsounds.org record 198), released into the public domain by the author, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Knocking_on_wood_or_door.ogg. Single knocks cut out and re-spaced, compressed, peak-limited, made mono, levelled and faded.'),
]
# Matt's NO (10 Dec 2026, after the preview): "the almost midnight doesnt work anymore becuase its the same effect" as
# the bell chase; kept in case it comes back as something else
DROPPED_MOMENTS = [
    ('midnight', 'MIDNIGHT', 'sfx-weather-bells-clock/midnight-bsb-grandfather-clock-12/bigsoundbank-1570-grandfather-clock-hour-2.wav', 1.92, 14.38, 'aresample=192000,alimiter=limit=0.6:attack=1:release=10:level=disabled:latency=1,aresample=44100,afade=t=out:st=12.38:d=2', (20, 0.5),
     '"Grandfather clock, hour #2" by Joseph Sardin, BigSoundBank (https://bigsoundbank.com/grandfather-clock-hour-2-s1570.html), CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/). Cut, peak-limited, levelled and faded.'),
]
# the sleigh: more than bells (Matt, 10 Dec: "it should have more then sleigh bell sfx for that part"). The bells' cut,
# the hooves of a horse galloping past and a whoosh, the gallop's and the whoosh's loudest moments on the bells' (4.5 s)
SLEIGH_LAYERS = [  # original, start s, gain dB, delay s
    ('sfx-weather-bells-clock/sleigh-bsb-santa-bells-2/bigsoundbank-1124-bells-of-santa-claus-2.wav', 11.9, 0, 0),
    ('sfx-sleigh-portal/bsb-1851.flac', 1.25, 3, 0),
    ('sfx-sleigh-portal/bsb-1796.flac', 0, -3, 4.1),
]
# the portal's sound: 1950s science fiction (Matt, 10 Dec: "not a wind chime layer, something else its a portal think
# 50s sci fi sounds"), made here with oscillators as those films' sound was; the show plays it under the portal, louder
# and higher as the portal brightens
PORTAL_CREDIT = 'Made for the show from oscillators (tools/audio_prep.py, portal_hum): a flying saucer hum, a theremin, ring-modulated bleeps and a tape echo.'
# the chase's bell: the last stroke of the MIDNIGHT clock, struck as each step of the chase lights (Matt, 10 Dec 2026:
# "midnight effect should be the default"): id, original, start s, length s, extra filter, fade-out s, credit
TICKS = [
    ('bell', 'sfx-weather-bells-clock/midnight-bsb-grandfather-clock-12/bigsoundbank-1570-grandfather-clock-hour-2.wav', 12.85, 2.6,
     'aresample=192000,alimiter=limit=0.6:attack=1:release=10:level=disabled:latency=1,aresample=44100', 1.4,
     '"Grandfather clock, hour #2" by Joseph Sardin, BigSoundBank (https://bigsoundbank.com/grandfather-clock-hour-2-s1570.html), CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/). Its last stroke cut out, peak-limited, levelled and faded.'),
]


def ffmpeg(*args, capture=False):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostdin', '-y', *args], capture_output=True, check=True)
    return r.stdout if capture == 'out' else r.stderr.decode('utf-8', 'replace')


def cut(start, length):
    return ['-ss', str(start)] + (['-t', str(length)] if length else [])


def level(src, start, length, pre, lufs, out, fade_in, fade_out, bitrate):
    """Cut, filter, measure, then one fixed gain to lufs (less if the true peak would pass -1.5 dBTP), fades, mono MP3.
    A fixed gain keeps the sound's shape, which the lights follow: loudnorm's own second pass rides the gain instead when
    the peaks stand more than 14.5 dB over the loudness."""
    chain = ','.join(f for f in [pre, 'aresample=44100', 'pan=mono|c0=0.5*c0+0.5*c1' if channels(src) > 1 else ''] if f)
    log = ffmpeg(*cut(start, length), '-i', str(src), '-af', f'{chain},loudnorm=I={lufs}:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-')
    m = json.loads(re.findall(r'\{[^{}]*"input_i"[^{}]*\}', log)[-1])
    dur = float(length or duration(src) - start)
    gain = min(lufs - float(m['input_i']), -1.5 - float(m['input_tp']))
    if gain < lufs - float(m['input_i']) - 0.05:
        print(f"{out.name}: its peaks keep it {lufs - float(m['input_i']) - gain:.1f} dB under {lufs} LUFS")
    fades = f'afade=t=in:d={fade_in},afade=t=out:st={max(0, dur - fade_out):.3f}:d={fade_out}'
    out.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg(*cut(start, length), '-i', str(src), '-af', f'{chain},volume={gain:.2f}dB,{fades}', '-ac', '1', '-ar', str(SR),
           '-c:a', 'libmp3lame', '-b:a', bitrate, str(out))


def tag(path, title, credit):
    """Carries the credit inside the MP3 (ID3 title and comment), so a copy taken off the site keeps it."""
    tmp = path.with_suffix('.tag.mp3')
    ffmpeg('-i', str(path), '-map', '0:a', '-c', 'copy', '-map_metadata', '-1', '-id3v2_version', '3', '-metadata', f'title={title}',
           '-metadata', f'comment={credit}', str(tmp))
    tmp.replace(path)


def probe(src, entry):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', entry, '-of', 'default=nw=1:nk=1', str(src)], capture_output=True, text=True, check=True)
    return r.stdout.split()[0]


def channels(src):
    return int(probe(src, 'stream=channels'))


def duration(src):
    return float(probe(src, 'format=duration'))


def pcm(path):
    return np.frombuffer(ffmpeg('-i', str(path), '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-', capture='out'), dtype=np.float32)


def envelope(x):
    """Loudness 50 times a second, 0-99 over the 36 dB under the loudest 20 ms."""
    hop = SR // 50
    n = len(x) // hop
    db = 10 * np.log10(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    return [int(v) for v in np.round(np.clip((db - db.max() + 36) / 36, 0, 1) * 99)]


def onsets(x, below, gap, rise=6.0):
    """Times (s) where the sound jumps by rise dB within 30 ms, no further than below dB under its loudest 10 ms."""
    hop = SR // 100
    n = len(x) // hop
    db = 10 * np.log10(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    hits, last = [], -1e9
    for i in range(3, n):
        if db[i] >= db.max() - below and db[i] - db[i - 3:i].min() >= rise and i / 100 - last >= gap:
            hits.append(round(i / 100, 2))
            last = i / 100
    return hits


def portal_hum(sec=16):
    """The portal's sound as 1950s science fiction films made theirs, with oscillators: a flying saucer's hum pulsing 7.5
    times a second, a theremin wandering a fifth either side of A4 with its vibrato, ring-modulated bleeps and a tape
    echo. Every wobble fits a whole number of times into sec, so it loops without a seam. -16 dBFS RMS."""
    t = np.arange(int(sec * SR)) / SR
    tau = 2 * np.pi

    def osc(f):  # a sine following the frequency curve f, its cycles rounded to a whole number so it loops
        cyc = np.cumsum(f) / SR
        return np.sin(tau * cyc * round(cyc[-1]) / cyc[-1])
    hum = np.tanh(1.6 * (osc(98 * (1 + 0.004 * np.sin(tau * t / 4))) + 0.5 * osc(196 + 0 * t))) * (0.55 + 0.45 * np.sin(tau * 7.5 * t))
    semis = 5 * np.sin(tau * t / 16) + 3 * np.sin(tau * t / 8 + 1.3) + 1.5 * np.sin(tau * t / 4 + 0.4)
    ther = np.tanh(1.5 * osc(440 * 2 ** (semis / 12) * (1 + 0.02 * np.sin(tau * 6 * t)))) / np.tanh(1.5)
    bleep = np.zeros_like(t)
    for at, f1, f2 in [(1.0, 1200, 1730), (3.7, 900, 1410), (6.2, 1500, 2210), (9.1, 1100, 1650), (11.8, 1350, 1970), (14.3, 1000, 1530)]:
        k = (t >= at) & (t < at + 0.6)
        u = t[k] - at
        bleep[k] = np.sin(tau * np.cumsum(f1 * (1 + 0.8 * u)) / SR) * np.sin(tau * f2 * u) * np.exp(-u / 0.12)
    x = 0.35 * hum + 0.45 * ther + 0.2 * bleep
    d, y = int(0.27 * SR), x.copy()
    for _ in range(8):  # the echo goes round the loop, so the end's echoes sound at the start
        y = x + 0.38 * np.roll(y, d)
    y *= 10 ** (-16 / 20) / np.sqrt(np.mean(y ** 2))
    return y / max(1.0, float(np.abs(y).max()) / 10 ** (-1.5 / 20))


def main():
    credits, audio = [], {'tracks': [], 'moments': [], 'ticks': []}
    for tid, name, src, start, length, pre, credit in TRACKS:
        level(SRC / src, start, length, pre, -20, DATA / 'music' / f'{tid}.mp3', 2, 4, '128k')
        tag(DATA / 'music' / f'{tid}.mp3', name, credit)
        audio['tracks'].append([tid, name])
        credits.append(f'music/{tid}.mp3 ({name}): {credit}')
    ins = [a for path, start, _, _ in SLEIGH_LAYERS for a in ('-ss', str(start), '-t', '10', '-i', str(SRC / path))]
    mix = ';'.join(f'[{k}:a]aresample=44100,pan=mono|c0=0.5*c0+0.5*c1,volume={db}dB,adelay={int(d * 1000)}[l{k}]' if channels(SRC / path) > 1
                   else f'[{k}:a]aresample=44100,volume={db}dB,adelay={int(d * 1000)}[l{k}]' for k, (path, _, db, d) in enumerate(SLEIGH_LAYERS))
    ffmpeg(*ins, '-filter_complex', mix + ';' + ''.join(f'[l{k}]' for k in range(len(SLEIGH_LAYERS))) + f'amix=inputs={len(SLEIGH_LAYERS)}:normalize=0:duration=first',
           '-ac', '1', '-c:a', 'pcm_s16le', str(SRC / 'sfx-sleigh-portal' / 'sleigh-layers.wav'))
    loop = portal_hum()
    out = DATA / 'sfx' / 'portal.mp3'
    subprocess.run(['ffmpeg', '-hide_banner', '-nostdin', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '160k', str(out)],
                   input=loop.astype(np.float32).tobytes(), capture_output=True, check=True)
    tag(out, 'PORTAL', PORTAL_CREDIT)
    for mid, name, src, start, length, pre, (below, gap), credit in MOMENTS:
        out = DATA / 'sfx' / f'{mid}.mp3'
        level(SRC / src, start, length, ','.join(f for f in ['highpass=f=40', pre] if f), -16, out, 0.005, 0.4, '160k')
        tag(out, name, credit)
        x = pcm(out)
        hits = onsets(x, below, gap)
        if mid == 'sleigh':  # the last jingle rings inside the fade-out
            hits = sorted(hits + [h for h in onsets(x, below + 3, gap) if min(abs(h - g) for g in hits) > 0.3])
        soft = [h for h in onsets(x, *SOFT[mid]) if all(abs(h - g) > 0.1 for g in hits)] if mid in SOFT else []
        audio['moments'].append([mid, name, round(len(x) / SR, 2), envelope(x), hits] + ([soft] if soft else []))
        credits.append(f'sfx/{mid}.mp3 ({name}): {credit}')
        print(f'{mid:10} {len(x) / SR:5.2f} s  {len(hits)} onsets  {hits}')
    x = pcm(DATA / 'welcome-take.mp4')  # Timecrow's welcome line: the portal follows his voice
    audio['take'] = [round(len(x) / SR, 2), envelope(x)]
    for kid, src, start, length, pre, fade, credit in TICKS:
        out = DATA / 'sfx' / f'{kid}.mp3'
        filt = f'{pre},highpass=f=40,afade=t=in:d=0.003,afade=t=out:st={length - fade:.3f}:d={fade}'
        x = np.frombuffer(ffmpeg(*cut(start, length), '-i', str(SRC / src), '-af', filt, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-', capture='out'), dtype=np.float32)
        g = 10 ** (-3 / 20) / max(1e-6, float(np.abs(x).max()))  # peaks at -3 dBFS
        ffmpeg(*cut(start, length), '-i', str(SRC / src), '-af', f'{filt},volume={g:.4f}', '-ac', '1', '-ar', str(SR), '-c:a', 'libmp3lame', '-b:a', '160k', str(out))
        tag(out, kid.upper(), credit)
        audio['ticks'].append(kid)
        credits.append(f'sfx/{kid}.mp3: {credit}')
    audio['ticks'].append('portal')  # the other sounds: the bell and the portal's
    lines(audio)
    credits.append(f'sfx/portal.mp3: {PORTAL_CREDIT}')
    (DATA / 'audio.json').write_text(json.dumps(audio, separators=(',', ':')), encoding='utf-8')
    (DATA / 'AUDIO-CREDITS.txt').write_text(
        'The tunnel show\'s backing tracks and sound effects (tools/audio_prep.py): each cut, made mono, levelled\n'
        '(backing tracks to -20 LUFS, effects to -16 LUFS, the bell to -3 dBFS peak) and faded, MP3.\n\n' + '\n'.join(credits) + '\n', encoding='utf-8')


# Timecrow's calls and lead-ins (promo/src/welcome/Lines.tsx, rendered by promo/tools/lines.mjs to data/lines/<id>.mp4):
# [id, frames, end], end the time his last word ends, s into the clip, from the line's ElevenLabs alignment (the voice
# starts AT = 6 frames into a clip). `python tools/audio_prep.py lines` redoes only these.
TUNNEL = Path('D:/OpenThePortal/promo/src/tunnel')
LINE_AT = 6 / 24


def lines(audio):
    audio['lines'] = []
    for mp4 in sorted((DATA / 'lines').glob('*.mp4')):
        n = subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', str(mp4)],
                           capture_output=True, text=True, check=True).stdout.strip().strip(',')
        end = json.loads((TUNNEL / f'{mp4.stem}.json').read_text(encoding='utf-8'))['character_end_times_seconds'][-1]
        audio['lines'].append([mp4.stem, int(n), round(LINE_AT + end, 3)])
        print(f'{mp4.stem:10} {int(n) / 24:5.2f} s  last word ends {LINE_AT + end:5.2f} s')


# The NBC show's voice: the voice actor's recording, cut to data/nbc/welcome.mp3 and data/nbc/lines/<id>.mp3 (a
# moment's id for its lead-in, any other id a call). data/nbc/audio.json: take [s, loudness 50 times a second] and
# lines [id, frames at 24 fps, end], end where the last word ends (the last 20 ms within 31.6 dB of the loudest, as the
# show's RESUME reads the take). `python tools/audio_prep.py nbc` redoes only these.
def nbc():
    d, out = DATA / 'nbc', {'lines': []}
    if (d / 'welcome.mp3').exists():
        x = pcm(d / 'welcome.mp3')
        out['take'] = [round(len(x) / SR, 2), envelope(x)]
        print(f'welcome    {len(x) / SR:5.2f} s')
    for mp3 in sorted((d / 'lines').glob('*.mp3')):
        x = pcm(mp3)
        e = envelope(x)
        end = (max(i for i, v in enumerate(e) if v >= 12) + 1) / 50
        out['lines'].append([mp3.stem, round(len(x) / SR * 24), round(end, 3)])
        print(f'{mp3.stem:10} {len(x) / SR:5.2f} s  last word ends {end:5.2f} s')
    (d / 'audio.json').write_text(json.dumps(out, separators=(',', ':')), encoding='utf-8')


if __name__ == '__main__':
    if sys.argv[1:] == ['nbc']:
        nbc()
    elif sys.argv[1:] == ['lines']:
        audio = json.loads((DATA / 'audio.json').read_text(encoding='utf-8'))
        lines(audio)
        (DATA / 'audio.json').write_text(json.dumps(audio, separators=(',', ':')), encoding='utf-8')
    else:
        main()
