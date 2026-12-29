"""Joins the model parts into .mmpack files for import without internet. Files stay under 450 MB; larger models get several.
usage: make-packs.py <models dir> <output dir>"""
import json, os, sys
M, O = sys.argv[1], sys.argv[2]; LIMIT = 450_000_000; os.makedirs(O, exist_ok=True)
for p in json.load(open(os.path.join(M, 'manifest.json')))['packs']:
    parts = [x for f in p['files'] for x in f['parts']]; vol, off = [[0, []]], 0
    for x in parts:
        if vol[-1][1] and sum(y['size'] for y in vol[-1][1]) + x['size'] > LIMIT: vol.append([off, []])
        vol[-1][1].append(x); off += x['size']
    for i, (start, xs) in enumerate(vol):
        n = p['id'] + (f"-{i + 1}of{len(vol)}" if len(vol) > 1 else '') + '.mmpack'
        with open(os.path.join(O, n), 'wb') as o:
            o.write(f"MMPACK2 {p['id']} {p['version']} {start}\n".encode())
            for x in xs:
                with open(os.path.join(M, x['f']), 'rb') as f: o.write(f.read())
        print(n, round(sum(x['size'] for x in xs) / 1e6), 'MB')
