import json, re, sys
sys.path.insert(0, '.')
import tools.align as A
norm = lambda w: re.sub(r'[^\wáéíóúüñ]', '', w.lower())
fid = sys.argv[1]
for L in ['es', 'en']:
    words = json.load(open(f'films/{fid}/words-{L}.json'))
    _, toks = A.parse(open(f'films/{fid}/script-{L}.txt').read())
    out, cues, i, bad = [], {}, 0, 0
    for t in toks:
        sw = [x for x in t['s'].split() if norm(x)] or [t['s']]
        ws = words[i:i + len(sw)]
        if [norm(x) for x in sw] != [norm(w['text']) for w in ws]: bad += 1
        out.append([t['d'], ws[0]['start'], ws[-1]['end'], t['hl']]); i += len(sw)
        if t['cue']: cues[t['cue']] = ws[0]['start']
    json.dump({'dur': words[-1]['end'], 'tokens': out, 'cues': cues}, open(f'films/{fid}/align-{L}.json', 'w'), ensure_ascii=False)
    print(L, 'mismatch', bad, 'used', i, '/', len(words), cues)
