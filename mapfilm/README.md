# Map films (Conoce tu estado / Know your state)

Satellite-map short films, 1080×1920. Style approved by Josh on Dec 2, 2026. The full rules are in the claude.ai project doc
`claude/map-film-style-rules.md`. Every Conoce tu estado film uses this style.

## Pieces
- `film.js` + `index.html`: the engine (a page with `window.render(t)`, rendered frame by frame by the Lemo-Opuscar render tools). Query: `?f=<film>&lang=es|en&card=josh|danae`.
- `films/<id>/film.json`: one film. Title, source, card label, CTA, the places (`geo`) and the stops (rank, value, cue).
- `films/<id>/script-es.txt`, `script-en.txt`: the narration in markup. `{shown|spoken}` is one caption token, `*word*` is highlighted, and `[cue]` marks a time (see `tools/align.py`).
- `films/<id>/cues-<lang>.json` (optional): exact cue times from the ElevenLabs word list. These override the estimates.
- `tools/tiles.py`: USGS National Map imagery (public domain) stitched into mosaics in `maps/`.
- `tools/geo.py`: Census TIGERweb boundaries (places, counties, lakes, NPS areas) plus close-up mosaics for one film.
- `tools/align.py`: word timing from the script and the audio (silence detection; no speech model needed).
- `mix.py`: voice + sound effects + music bed. `build.sh`: everything, for all three versions.
- `shared/`: Arizona outline + the 21 ACS places, end cards.

## Build a film
1. Base imagery once: `python3 tools/tiles.py maps L4 4 -179 -20 -30 72`, then L5 (`5 -135 14 -88 50`), L7 (`7 -118 30 -106.5 39`), L8 (`8 -115.2 31.2 -108.9 37.1`) and L9 (`9 -115.0 31.25 -109.0 37.05`).
2. Write `films/<id>/film.json` and both scripts. Generate the voices with ElevenLabs (Josh ES: ixrMyA2IBgPbQ9f3DnpH; Danae EN: VNMwFzNt2u8rT99Mi3q2; eleven_v4) from the spoken text (`python3 -c "import tools.align as a; print(a.parse(open('films/<id>/script-es.txt').read())[0])"`) into `films/<id>/voice/es.mp3` and `en.mp3`.
3. `LIB=<lemo-opuscar library> sh build.sh <id>` produces `films/<id>/out/<ID>-ES.mp4`, `-END.mp4` and `-ENJ.mp4`.

Versions: ES = Josh's voice and card. END = Danae's voice and card. ENJ = Danae's voice with Josh's card.
