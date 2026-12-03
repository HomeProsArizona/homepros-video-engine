#!/bin/sh
# Build one map film in all its versions:  sh build.sh <id> [es-josh en-danae en-josh]
# Needs: films/<id>/film.json, voice/es.mp3 + voice/en.mp3, script-es.txt + script-en.txt (markup: see tools/align.py)
# LIB = the Lemo-Opuscar library (render tools + .venv). Output: films/<id>/out/<ID>-ES.mp4, -END.mp4, -ENJ.mp4
set -e
HERE=$(cd "$(dirname "$0")" && pwd); ID=$1; shift
LIB=${LIB:-/home/claude/lemo/lib}; export PLAYWRIGHT_CHROME=${PLAYWRIGHT_CHROME:-/usr/bin/google-chrome}
FD=$HERE/films/$ID; mkdir -p $FD/out
[ -f $FD/geo.json ] || python3 $HERE/tools/geo.py $FD
for L in es en; do python3 $HERE/tools/align.py $FD/voice/$L.mp3 $FD/script-$L.txt $FD/align-$L.json --cues $FD/cues-$L.json > /dev/null; done
NAME=$(python3 -c "import json;print(json.load(open('$FD/film.json'))['id'])")
VERS=${*:-"es-josh en-danae en-josh"}
for v in $VERS; do
  L=${v%-*}; C=${v#*-}
  case $v in es-josh) SUF=ES;; en-danae) SUF=END;; en-josh) SUF=ENJ;; *) SUF=$v;; esac
  (cd $LIB && node core/render/events.mjs $HERE --size 1080x1920 --q "f=$ID&lang=$L&card=$C" --out $FD/out/ev-$v.json 2>&1 | grep -v note)
  $LIB/.venv/bin/python $HERE/mix.py $FD/out/ev-$v.json $FD/voice/$L.mp3 $FD/out/mix-$v.wav
  (cd $LIB && node core/render/video.mjs $HERE --size 1080x1920 --fps 24 --workers ${WORKERS:-3} --q "f=$ID&lang=$L&card=$C" --out $FD/out/video-$v.mp4 2>&1 | grep -E "^done|rror")
  ffmpeg -y -loglevel error -i $FD/out/video-$v.mp4 -i $FD/out/mix-$v.wav -map 0:v -map 1:a -c:v libx264 -crf 17 -preset medium -pix_fmt yuv420p -r 24 \
    -af "loudnorm=I=-14:TP=-2.5:LRA=11" -c:a aac -b:a 192k -shortest -movflags +faststart $FD/out/$NAME-$SUF.mp4
  rm -f $FD/out/video-$v.mp4
  echo "built $FD/out/$NAME-$SUF.mp4"
done
