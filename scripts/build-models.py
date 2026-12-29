"""Builds the model packs that the app downloads or imports.
usage: build-models.py <dir with downloads> <output dir> [--packs DIR]
Splits every file into parts under 45 MB (works on static hosts) and records SHA-256 checksums.
The Whisper decoder is altered in one harmless way: its cache length becomes adjustable, which saves memory."""
import hashlib, json, os, sys, shutil, onnx, onnxruntime as ort
src, out = sys.argv[1], sys.argv[2]
packs_dir = sys.argv[sys.argv.index('--packs') + 1] if '--packs' in sys.argv else None
PART = 45_000_000
tmp = os.path.join(out, '.tmp'); os.makedirs(tmp, exist_ok=True)
def sense_cmvn(p):
    m = ort.InferenceSession(p).get_modelmeta().custom_metadata_map
    q = os.path.join(tmp, 'cmvn.json'); json.dump({k: [float(x) for x in m[k].split(',')] for k in ('neg_mean', 'inv_stddev')}, open(q, 'w')); return q
def dyn(p, name):
    m = onnx.load(p)
    for t in list(m.graph.input) + list(m.graph.output):
        if 'self' in t.name:
            d = t.type.tensor_type.shape.dim[2]; d.ClearField('dim_value'); d.dim_param = 'C'
    del m.graph.value_info[:]
    q = os.path.join(tmp, name + '-dec.onnx'); onnx.save(m, q); return q
X = src + '/x/'
sv = X + 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/'
P = [dict(id='speakers', name='Voice activity and speaker labels', version='1', purpose='Finds speech, speaker changes and who is speaking', license='MIT (pyannote segmentation 3.0), Apache-2.0 (3D-Speaker CAM++)', source='github.com/k2-fsa/sherpa-onnx',
          files={'segmentation.onnx': X + 'sherpa-onnx-pyannote-segmentation-3-0/model.onnx', 'voiceprint.onnx': src + '/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx'}),
     dict(id='sense', name='SenseVoice Small', version='2024-07-17', purpose='Speech recognition for English, Chinese, Japanese and Korean', license='FunASR Model License 1.1', source='github.com/FunAudioLLM/SenseVoice',
          files={'model.onnx': sv + 'model.int8.onnx', 'tokens.txt': sv + 'tokens.txt', 'cmvn.json': sense_cmvn(sv + 'model.int8.onnx')})]
for n, label in (('base', 'Whisper Base'), ('small', 'Whisper Small'), ('medium', 'Whisper Medium')):
    d = X + f'sherpa-onnx-whisper-{n}/'
    P.append(dict(id='whisper-' + n, name=label, version='1', purpose='Speech recognition and English translation for all other languages', license='MIT (OpenAI Whisper)', source='github.com/openai/whisper',
                  files={'encoder.onnx': d + f'{n}-encoder.int8.onnx', 'decoder.onnx': dyn(d + f'{n}-decoder.int8.onnx', n), 'tokens.txt': d + f'{n}-tokens.txt'}))
P.append(dict(id='notes-compact', name='Qwen3 0.6B', version='q4', purpose='Translates Chinese, Japanese and Korean, and writes summaries (compact)', license='Apache-2.0', source='github.com/QwenLM/Qwen3', files={'model.gguf': src + '/qwen3-0.6b-q4km.gguf'}))
P.append(dict(id='notes-standard', name='Qwen3 1.7B', version='q4', purpose='Translates Chinese, Japanese and Korean, and writes summaries (standard)', license='Apache-2.0', source='github.com/QwenLM/Qwen3', files={'model.gguf': src + '/qwen3-1.7b-q4km.gguf'}))
man = dict(version='1', packs=[])
for p in P:
    files, total = [], 0
    for name, path in p['files'].items():
        parts = []
        with open(path, 'rb') as f:
            i = 0
            while (b := f.read(PART)):
                fn = f"{p['id']}/{p['id']}.{name}.{i:02d}.bin"; os.makedirs(os.path.join(out, p['id']), exist_ok=True)
                open(os.path.join(out, fn), 'wb').write(b); parts.append(dict(f=fn, size=len(b), sha256=hashlib.sha256(b).hexdigest())); i += 1
        size = sum(x['size'] for x in parts); total += size; files.append(dict(name=name, size=size, parts=parts))
    man['packs'].append({**{k: v for k, v in p.items() if k != 'files'}, 'size': total, 'files': files}); print(p['id'], round(total / 1e6), 'MB')
json.dump(man, open(os.path.join(out, 'manifest.json'), 'w'), indent=1); shutil.rmtree(tmp)
if packs_dir: import subprocess; subprocess.check_call([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make-packs.py'), out, packs_dir])
