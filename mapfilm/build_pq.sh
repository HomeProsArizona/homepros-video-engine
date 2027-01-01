#!/bin/sh
# Build one ¿Por qué? film version: sh build_pq.sh <id> <lang> <card> <SUFFIX>
set -e
HERE=$(cd "$(dirname "$0")" && pwd); ID=$1; L=$2; C=$3; SUF=$4
LIB=/home/claude/lemo/lib; FD=$HERE/films/$ID; mkdir -p $FD/out
NAME=$(python3 -c "import json;print(json.load(open('$FD/film.json'))['id'])")
Q="f=$ID&lang=$L&card=$C"
python3 $LIB/render.py $HERE "$Q" events $FD/out/ev-$L-$C.json > /dev/null 2>&1
LIB=$LIB python3 $HERE/mix.py $FD/out/ev-$L-$C.json $FD/voice/$L.mp3 $FD/out/mix-$L-$C.wav
python3 $LIB/render.py $HERE "$Q" video $FD/out/video-$L-$C.mp4 --fps 24 --workers ${WORKERS:-2} 2>&1 | grep -E "^done|rror|Trace" || true
ffmpeg -y -loglevel error -i $FD/out/video-$L-$C.mp4 -i $FD/out/mix-$L-$C.wav -map 0:v -map 1:a -c:v libx264 -crf 19 -preset veryfast -pix_fmt yuv420p -r 24 \
  -af "loudnorm=I=-14:TP=-1.5:LRA=11" -c:a aac -b:a 192k -ar 48000 -shortest -movflags +faststart $FD/out/$NAME-$SUF.tmp.mp4
mv $FD/out/$NAME-$SUF.tmp.mp4 $FD/out/$NAME-$SUF.mp4
echo "built $FD/out/$NAME-$SUF.mp4"
