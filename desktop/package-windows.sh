#!/bin/bash
# Builds the Windows installer on Linux without Wine. Run after "npm run build", from this folder.
# On a Windows PC use "npm run windows" in the main folder instead.
set -e; cd "$(dirname "$0")"; V=$(node -p "require('./package.json').version"); O=../release
npx electron-builder --win dir --x64
C=${ELECTRON_BUILDER_CACHE:-$HOME/.cache/electron-builder}
# The first time, electron-builder's own installer step is started only because it fetches 7-Zip and NSIS. It may fail afterwards without Wine.
ls -d $C/nsis-resources-*/nsis-resources-*-*/ $C/7zip@*/7zip-*/bin/7za > /dev/null 2>&1 || timeout -k 5 150 npx electron-builder --win nsis --x64 -c.compression=store --prepackaged $O/win-unpacked > /dev/null 2>&1 || true
Z=$(ls $C/7zip@*/7zip-*/bin/7za | head -1); N=$(ls -d $C/nsis-3*/nsis-3*-*/ | head -1); R=$(ls -d $C/nsis-resources-*/nsis-resources-*-*/ | head -1)
rm -f $O/app.7z $O/Meeting-Minutes-AI-Setup-$V.exe; (cd $O/win-unpacked && $Z a -bd -mx=${LEVEL:-5} -mf=BCJ ../app.7z . > /dev/null)
chmod +x $N/linux/makensis; NSISDIR=$N $N/linux/makensis -V2 -DVERSION=$V -DAPP7Z=$(realpath $O/app.7z) -DPLUGINS=$R/plugins/x86-unicode -DOUT=$(realpath $O)/Meeting-Minutes-AI-Setup-$V.exe installer.nsi
