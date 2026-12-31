#!/bin/bash
# Fetches the small model files that the Windows build expects in desktop/models. The large models are downloaded by the app itself.
set -e; cd "$(dirname "$0")/.."; B=https://engrjunaid262-debug.github.io/meeting-minutes-ai/models; O=desktop/models
get() { mkdir -p "$O/$1"; [ -s "$O/$1/$2" ] || curl -fsSL -o "$O/$1/$2" "$B/$1/$2"; }
get speakers speakers.segmentation.onnx.00.bin; get speakers speakers.voiceprint.onnx.00.bin
get sense sense.tokens.txt.00.bin; get sense sense.cmvn.json.00.bin; get whisper-base whisper-base.tokens.txt.00.bin
python3 - <<'P'
import json,hashlib,os
for p in json.load(open('scripts/models-manifest.json'))['packs']:
    for f in p['files']:
        for x in f['parts']:
            q='desktop/models/'+x['f']
            if os.path.exists(q): assert hashlib.sha256(open(q,'rb').read()).hexdigest()==x['sha256'],q; print('ok',q)
P
