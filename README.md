# Meeting Minutes AI: Offline Multilingual Meeting Assistant

Developed by Junaid Shahzad for Qadri Group. Version 1.0.0.

Records a meeting, recognises two chosen languages, and writes an English transcript, detailed notes, short minutes and an action list. Everything runs on the device. No cloud service, no account elsewhere, no analytics.

| Guide | |
|---|---|
| docs/INSTALL-WINDOWS.md | Installer and web app on Windows |
| docs/INSTALL-IPHONE.md | Home Screen app, and the Xcode project |
| docs/OFFLINE-USE.md | What needs internet, model files, backups |
| docs/HOSTING.md | Putting the web app on an HTTPS address |
| docs/TROUBLESHOOTING.md | Common problems |
| docs/TEST-REPORT.md | What was tested, and what was not |

## How a meeting is processed

1. The microphone is recorded at 16 kHz and saved, encrypted, every 5 seconds.
2. A segmentation model finds speech and speaker changes.
3. The language of each segment is chosen between the two selected languages.
4. SenseVoice recognises English, Chinese, Japanese and Korean. Whisper recognises all other languages and translates them straight to English.
5. A local language model (Qwen3) translates Chinese, Japanese and Korean. Every number in the original must reappear in English, or the sentence is flagged.
6. Voice prints group the segments into Speaker 1, 2, 3.
7. Fixed rules, not the language model, find decisions, proposals, actions, owners and dates. Each one links to the sentence it came from.
8. The language model writes short summaries for each agenda item. A line is dropped if it contains a number, name, decision or attribution that is not in the transcript. With the Lightweight models the notes use the exact sentences instead, because the small model proved unreliable at summarising.

A detail that was not said is written as "Not Specified". A proposal is never listed as a decision unless somebody agreed to it.

## Models

| Tier | For English and Chinese | For other languages | Suited to |
|---|---|---|---|
| Lightweight | 0.7 GB | 0.4 GB | iPhone, older laptops |
| Balanced | 1.4 GB | 1.8 GB | Windows laptops with 8 GB of memory |
| High Accuracy | 1.4 GB | 2.3 GB | 16 GB of memory; slow for Arabic, Hindi |
| Urdu set (Windows only) | 4.0 GB extra | about 5 GB while processing | 8 GB of memory at least, 16 GB recommended. Omnilingual ASR 1B writes the Urdu, Whisper Small gives a second opinion, Gemma 4 E2B writes the English |

Licences: Whisper and pyannote MIT, CAM++, Qwen3, Omnilingual ASR and Gemma 4 Apache-2.0, Urdu word frequencies (`public/urdu-words.txt`) from [wordfreq](https://github.com/rspeer/wordfreq) CC-BY-SA 4.0, SenseVoice FunASR Model License 1.1. Have the SenseVoice licence checked before selling or redistributing the app outside the company.

## Privacy and security

- Each account has its own random data key, wrapped by the password (Argon2id, 64 MB, 3 passes) and by a recovery key. Passwords are never stored. There is no master password.
- Records and audio are encrypted with AES-256-GCM. Each meeting has its own key. Sharing wraps that key for one other account. Revoking access locks the meeting with a new key.
- An administrator can remove an account but cannot open its meetings.
- Anyone who can use the unlocked device while a user is signed in can see that user's meetings. Use the automatic lock. User names and display names are visible to other accounts on the device.
- A viewer cannot change a meeting in the app. As with any file a person can read, the app cannot stop them from copying what they see.
- Exports and ZIP packages are ordinary, unencrypted files.

## Known limits

- Speech recognition and translation make mistakes, above all with noise, several people talking together, strong accents, Arabic and Urdu. Review before approval.
- An iPhone stops recording when it locks or another app opens.
- A web app cannot notify when it is closed. The Windows installer and the native iPhone build hand reminders to the operating system.
- The 60 nearest reminders are handed over at a time. The list is renewed whenever the app is opened.
- Synchronisation works in the web app only, against your own server.

## For developers

Requires Node.js 20 or newer (24 for the iPhone project).

```
npm install
npm test                 # unit tests
npm run build            # writes dist/
npm run serve            # http://localhost:8443, expects ../models
```

- `src/engine` speech pipeline, `src/core` storage, encryption, reminders, models, `src/export` documents, `src/ui` screens
- `server/server.mjs` web server and optional sync, no dependencies
- `desktop/` Windows shell. Put or link `speakers` and `sense` from the models folder into `desktop/models`, then `npm run windows`
- `ios/` Xcode project, see docs/INSTALL-IPHONE.md
- `scripts/build-models.py` rebuilds the model packs from the original downloads, `scripts/make-packs.py` writes the import files

Storage: browser database `mmai-accounts` (accounts and share grants), `mmai-u-<id>` (one per account, encrypted), `mmai-models`.
