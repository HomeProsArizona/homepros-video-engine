"""Conoce tu estado — mix: the voice as is, squeegee foley on the pulls, a stamp on each number, a warm desert pulse.
Run: LIB=<library> $LIB/.venv/bin/python mix.py <events.json> <voice.mp3> <out.wav>
"""
import os, sys, json, subprocess, numpy as np, soundfile as sf
HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.environ.get('LIB', '/home/claude/lemo/lib')
sys.path.insert(0, LIB)
from core.audio.sfx import SR, bp, lp, hp, noise, norm, t_, env_exp, clack, thump, whoosh, compress, limit

EVF, VOF, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
EVJ = json.load(open(EVF)); EV, DUR = EVJ['ev'], EVJ['dur']
N = int(round(DUR * SR)); VO_AT = 0.3
rng = np.random.default_rng(7)
def buf(): return np.zeros((N, 2), np.float32)
def put(dst, x, t, g=1.0, pan=0.0):
    i = int(round(t * SR)); x = np.asarray(x, np.float32)
    if i >= N or i < 0: return
    n = min(len(x), N - i); l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    dst[i:i + n, 0] += x[:n] * g * l * 1.414; dst[i:i + n, 1] += x[:n] * g * r * 1.414
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)

def scrape(d, bright=1.0):
    x_t = t_(d); grain = .65 + .35 * np.abs(np.sin(2 * np.pi * (230 + 50 * bright) * x_t + rng.random() * 6)) ** 2
    x = bp(noise(d), 700 * bright, min(9000, 5200 * bright)) * grain + lp(noise(d), 380) * .3
    e = np.minimum(1, x_t / .02) * np.minimum(1, (d - x_t) / .06)
    return norm(x * e)
def squelch(f=140):
    d = .16; x_t = t_(d)
    return norm(np.sin(2 * np.pi * f * x_t * (1 - .9 * x_t)) * env_exp(d, .05) + lp(noise(d), 900) * env_exp(d, .03) * .5)
def stamp():
    d = .14; x_t = t_(d)
    return norm(lp(noise(d), 1200) * env_exp(d, .012) + np.sin(2 * np.pi * 160 * x_t) * env_exp(d, .03) * .7 + bp(noise(d), 2500, 6000) * env_exp(d, .006) * .4)

foley, music = buf(), buf()
from core.audio.sfx import click, ding, pop as popfx
def riser(d):
    x = t_(d); f = 200 + 1800 * (x / d) ** 2
    return norm(bp(noise(d), 300, 6000) * (x / d) ** 1.5 + np.sin(2 * np.pi * np.cumsum(f) / SR) * .15 * (x / d))
def tick(f=2600):
    d = .03; x = t_(d); return norm(hp(noise(d), 2500) * env_exp(d, .003) + np.sin(2 * np.pi * f * x) * env_exp(d, .004) * .4)
for e in EV:
    t, ty = e['t'], e['type']
    if ty == 'rise': put(foley, riser(e['dur']), t, .18)
    elif ty == 'pop': put(foley, thump(1.2, 65), t, .55); put(foley, whoosh(.3, 1), t - .1, .2)
    elif ty == 'tick': put(foley, click(1.2, .6), t, .25, .2)
    elif ty == 'dot': put(foley, popfx(.6 + .02 * e['i']), t, .12, -.5 + e['i'] / 21)
    elif ty == 'whoosh': put(foley, whoosh(min(1.4, e['dur'] + .2), 1), t, .32 if e.get('far') else .24)
    elif ty == 'pin': put(foley, thump(1, 90), t + .3, .3); put(foley, click(.9, .7), t + .3, .2)
    elif ty == 'card': put(foley, whoosh(.2, .7), t, .1, .3)
    elif ty == 'count':
        n = int(e['dur'] / .05)
        for k in range(n): put(foley, tick(2200 + 900 * k / n), t + k * .05, .09, .4)
    elif ty == 'stamp': put(foley, stamp(), t, .45, .3); put(foley, ding(.6), t, .08, .3)
    elif ty == 'thunk': put(foley, thump(1.2, 70), t, .5); put(foley, clack(.8, .8), t, .22)
    elif ty == 'end': put(foley, whoosh(.5, 1), t, .2)

# 96 BPM: soft kick on 1 and 3, shaker on 8ths, a nylon-ish pluck ostinato in A minor pentatonic, a held pad
B = 60 / 96
def kick(v=1.0):
    x = t_(.3); f = 50 + 55 * np.exp(-x / .03); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x / .14) * v
def shaker(v=1.0):
    x = t_(.07); return bp(rng.standard_normal(len(x)), 5000, 10000) * np.sin(np.pi * x / .07) ** 2 * v
def pluck(m, v=1.0):
    x = t_(.9); f = hz(m)
    s = sum(a * np.sin(2 * np.pi * f * k * x) * np.exp(-x / (.35 / k)) for k, a in [(1, 1), (2, .45), (3, .25), (4, .12)])
    return s * np.minimum(1, x / .004) * v
END = next(e['t'] for e in EV if e['type'] == 'end')
PAT = [57, 64, 69, 64, 60, 64, 67, 64]
k = 0
while k * B < END:
    t = k * B
    if t >= 1.0 and k % 2 == 0: put(music, kick(.9), t, .45)
    if t >= 1.0: put(music, shaker(.6), t + B / 2, .08, .4)
    k += 1
k = 0
while k * B / 2 < END:
    root = [0, 0, -4, -2][(k // 16) % 4]
    put(music, pluck(PAT[k % 8] + root, .5), k * B / 2, .13, -.3 + .6 * (k % 2)); k += 1
for i, ch in enumerate([(45, 57, 60, 64), (45, 57, 60, 64), (41, 53, 57, 60), (43, 55, 59, 62)]):
    pass
x = t_(DUR - END); ch = sum(np.sin(2 * np.pi * hz(m) * x) for m in (45, 57, 60, 64, 69)) / 5 * np.minimum(1, x / .3) * np.exp(-x / 3)
put(music, ch, END, .2)

vw = OUT + '.vo48.wav'
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', VOF, '-ar', str(SR), '-ac', '1', vw], check=True)
vo, _ = sf.read(vw, dtype='float32'); os.remove(vw)
vo = hp(vo, 70); vo = compress(vo / (np.abs(vo).max() + 1e-9) * .9, thr=.3, ratio=2.5)
voice = buf(); put(voice, vo, VO_AT, 1.0, 0)
env = np.abs(voice[:, 0]); kk = int(.08 * SR); env = np.convolve(env, np.ones(kk) / kk, 'same'); env = np.minimum(1, env / (env.max() * .25))
duck = 1 - .6 * env; ks = int(.15 * SR); duck = np.convolve(duck, np.ones(ks) / ks, 'same')
music = music * duck[:, None]
rms = lambda x: np.sqrt(np.mean(x ** 2) + 1e-12)
vm = np.abs(voice[:, 0]) > .02
music *= (rms(voice[vm, 0]) / 4.0) / rms(music[vm, 0])
mix = voice + music + foley * .8
fo = int(.8 * SR); mix[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 2
mix = np.stack([limit(mix[:, 0], .95), limit(mix[:, 1], .95)], 1)
sf.write(OUT, mix, SR, subtype='PCM_24')
print('mix', OUT, round(DUR, 2), 's peak', float(np.abs(mix).max()))
