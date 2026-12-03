"""Word timing for a narration from its script, without a speech model.
Speech stretches come from ffmpeg silencedetect; the script's syllables are spread over the speech time only
(pauses are skipped), so every phrase lands on its own stretch of speech.
Script markup (one string):  plain words · {display|spoken words} (one caption token, spoken as the words after |) ·
*word* = highlighted · [key] before a token = record that token's start time as cue `key`.
python3 align.py <audio> <script.txt> <out.json> [--truth words.json]
out.json: {"tts": text sent to TTS, "dur": speech end, "tokens": [[display, start, end, hl]], "cues": {key: t}}
Also importable: parse(script) -> (tts_text, tokens) to build the TTS text before the audio exists."""
import re, sys, json, subprocess

TOK = re.compile(r'(\[[^\]]+\])|(\{[^}|]*\|[^}]*\})|(\S+)')
def parse(script):
    toks, cue = [], None
    for m in TOK.finditer(script):
        if m.group(1): cue = m.group(1)[1:-1]; continue
        if m.group(2):
            d, s = m.group(2)[1:-1].split('|', 1); d, s = d.strip(), s.strip()
        else:
            d = s = m.group(3)
        hl = d.startswith('*') and d.rstrip('.,;:?!¿¡').endswith('*') or (d.startswith('¿*') or d.startswith('¡*'))
        d = d.replace('*', ''); s = s.replace('*', '')
        toks.append({'d': d, 's': s, 'hl': bool(hl), 'cue': cue}); cue = None
    tts = ' '.join(t['s'] for t in toks)
    return tts, toks

VOW = re.compile(r'[aeiouáéíóúüyAEIOUÁÉÍÓÚÜY]+')
def syl(word):
    w = re.sub(r'[^\wáéíóúüñÁÉÍÓÚÜÑ$%.,]', '', word)
    n = len(VOW.findall(w)) or 1
    n += sum(len(x) - 1 for x in re.findall(r'\d+', w))     # digits read aloud take time
    return n

def speech_spans(audio, noise='-32dB', d=0.14):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-i', audio, '-af', f'silencedetect=noise={noise}:d={d}', '-f', 'null', '-'], capture_output=True, text=True).stderr
    dur = float(re.search(r'Duration: (\d+):(\d+):([\d.]+)', r).groups()[2]) + 60 * float(re.search(r'Duration: (\d+):(\d+)', r).groups()[1])
    ss = [float(x) for x in re.findall(r'silence_start: ([\d.]+)', r)]
    se = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', r)]
    sil = list(zip(ss, se + [dur] * (len(ss) - len(se))))
    spans, t = [], 0.0
    for a, b in sil:
        if a > t + 0.02: spans.append([t, a])
        t = b
    if t < dur - 0.05: spans.append([t, dur])
    return spans

def align(audio, script, noise='-32dB', d=0.08):
    tts, toks = parse(script)
    spans = [sp for sp in speech_spans(audio, noise, d) if sp[1] - sp[0] > 0.12]
    w = [syl(t['s']) for t in toks]
    # phrases: token runs ending in punctuation
    ph, cur = [], []
    for i, t in enumerate(toks):
        cur.append(i)
        if re.search(r'[.?!;:,]$', t['s']) or i == len(toks) - 1: ph.append(cur); cur = []
    n, m = len(ph), len(spans)
    pw = [sum(w[i] for i in p) for p in ph]
    T = sum(b - a for a, b in spans); r = T / sum(pw)
    import math
    # DP: assign spans to phrase groups. seg(j) = span j; each span holds a contiguous run of phrases (>=1)
    INF = 1e18
    best = [[INF] * (n + 1) for _ in range(m + 1)]; arg = [[None] * (n + 1) for _ in range(m + 1)]
    best[0][0] = 0
    for j in range(1, m + 1):
        for jj in range(max(0, j - 4), j):
            dur = sum(spans[q][1] - spans[q][0] for q in range(jj, j))
            for i in range(1, n + 1):
                for k in range(max(0, i - 6), i):
                    if best[jj][k] >= INF: continue
                    sw = sum(pw[k:i]); c = math.log(dur / (sw * r)) ** 2 + 0.15 * (j - jj - 1) + 0.05 * (i - k - 1)
                    if best[jj][k] + c < best[j][i]: best[j][i] = best[jj][k] + c; arg[j][i] = (jj, k)
    groups, j, i = [], m, n
    while j > 0:
        jj, k = arg[j][i]; groups.append((jj, j, k, i)); j, i = jj, k
    groups.reverse()
    out = []
    for jj, j, k, i in groups:
        sp = spans[jj:j]; T2 = sum(b - a for a, b in sp)
        def clock(x):
            for a, b in sp:
                if x <= b - a + 1e-9: return a + x
                x -= b - a
            return sp[-1][1]
        idx = [x for p in ph[k:i] for x in p]
        W = sum(w[x] for x in idx); acc = 0
        for x in idx:
            s0 = clock(T2 * acc / W); acc += w[x]; e0 = clock(T2 * acc / W)
            t = toks[x]; out.append([t['d'], round(s0, 3), round(e0, 3), t['hl'], t['cue']])
    # snap word starts to nearby fine energy dips (short pauses between words)
    fine = [a for a, b in speech_spans(audio, '-26dB', 0.04)]
    for i in range(1, len(out)):
        st = out[i][1]; near = min(fine, key=lambda x: abs(x - st)) if fine else st
        if abs(near - st) < 0.28 and near > out[i - 1][1] + 0.05: out[i][1] = round(near, 3)
    cues = {o[4]: o[1] for o in out if o[4]}
    return {'tts': tts, 'dur': round(spans[-1][1], 3), 'tokens': [o[:4] for o in out], 'cues': cues}

if __name__ == '__main__':
    audio, sf, outf = sys.argv[1:4]
    res = align(audio, open(sf).read())
    if '--cues' in sys.argv:                      # exact times (e.g. from the TTS word list) override estimates
        import os
        cf = sys.argv[sys.argv.index('--cues') + 1]
        if os.path.exists(cf):
            ov = json.load(open(cf)); _, toks = parse(open(sf).read())
            for i, t in enumerate(toks):
                if t['cue'] in ov: res['tokens'][i][1] = ov[t['cue']]
            res['cues'].update(ov)
    json.dump(res, open(outf, 'w'), ensure_ascii=False, indent=1)
    if '--truth' in sys.argv:
        tr = json.load(open(sys.argv[sys.argv.index('--truth') + 1]))
        errs = [abs(a[1] - b) for a, b in zip(res['tokens'], tr)]
        print('tokens', len(res['tokens']), 'truth', len(tr), 'mean err %.3f  max %.3f  p90 %.3f' % (sum(errs) / len(errs), max(errs), sorted(errs)[int(.9 * len(errs))]))
    print('cues', res['cues'], 'dur', res['dur'])
