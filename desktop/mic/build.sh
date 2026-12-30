#!/bin/bash
# Builds the small Windows recorder on any system: pip install ziglang
cd "$(dirname "$0")"; python3 -m ziglang cc -target x86_64-windows-gnu -O2 -s -Wall mmrec.c mmrec.rc -o mmrec.exe -lole32 -lwinmm -lshell32 -luuid
