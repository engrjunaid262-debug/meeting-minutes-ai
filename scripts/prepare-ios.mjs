// Copies the built app and the small models into the Xcode project. Usage: node scripts/prepare-ios.mjs <models folder>
import fs from 'node:fs'; import path from 'node:path'; import { execSync } from 'node:child_process'
const src = process.argv[2]; if (!src || !fs.existsSync(path.join(src, 'speakers'))) { console.error('Give the models folder, for example: node scripts/prepare-ios.mjs ../models'); process.exit(1) }
execSync('npx cap sync ios', { stdio: 'inherit' })
for (const p of ['speakers', 'sense', 'whisper-base', 'notes-compact']) fs.cpSync(path.join(src, p), path.join('ios/App/App/public/models', p), { recursive: true })
console.log('Ready. Open ios/App in Xcode, choose your team under Signing and Capabilities, then Run or Archive.')
