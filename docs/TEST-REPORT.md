# Test report, version 1.0.0, 29 December 2026

Tests ran on a Linux computer with 4 processor cores, in Chromium 1243 and in the Electron 45 shell that the Windows app uses. The speech was computer-generated in English, Chinese, Urdu and Arabic. **Nothing has been run on a real Windows PC or iPhone yet, and no real meeting has been recorded.**

## Passed

| Area | Result |
|---|---|
| First account, recovery key, sign-in, wrong password refused | Passed |
| Model download, import from `.mmpack`, split files, damaged file refused | Passed |
| Two-language recording through the browser's microphone input, live transcript | Passed. First text after about 15 to 30 seconds |
| Offline: server stopped and network off, then open, sign in, record, process and export | Passed |
| Browser killed during recording, then recovery and processing | Passed |
| English and Chinese, 42 seconds, 9 statements | All statements, languages and 4 speakers right |
| English and Chinese, 20 minutes, 261 statements, Lightweight models | No statement missing, language right for 261 of 261, 6.5% word errors in English (part of this is number formatting). Took 9 minutes for the transcript, with other work running. One pair of similar synthetic voices was merged into one speaker |
| Notes, minutes, action table, relative dates from the meeting date | Passed. "Next Friday" was correctly held for confirmation |
| Proposals kept apart from decisions | Passed in the test meetings |
| PDF, Word, TXT for transcript, notes, minutes and actions, ZIP package with recording | Created. PDF and Word notes checked visually |
| Playback from a timestamp, naming speakers, correcting text, approval, search in transcripts | Passed |
| Two users: separate data, no access through a changed address, sharing as viewer, revoking | Passed |
| Administrator cannot open another user's meeting | Passed |
| Stored database, backup and sync server searched for readable meeting text | None found |
| Backup and restore on a second device | Passed |
| Optional sync between two browsers, revoked device refused, nothing sent before it is switched on | Passed |
| Reminder at a set minute while the app is open, neutral wording | Passed, 4 seconds after the set minute |
| Phone-size screen layout | Checked in Chromium at 390 x 844 only |
| Final build: accounts, sharing, sync, phone layout, offline and crash tests repeated | Passed |
| Windows setup build (run on Linux): downloads and sets up all models by itself, continues a stopped download, page itself has no internet access, clear message when the download fails, then records and processes a meeting | Passed |
| Desktop shell: starts, imports models, records, cannot reach the internet | Passed on Linux |
| Unit tests | 95 passed |

## Weak results

- **Urdu** (Whisper Small): the right language was found, but translation had serious errors. Example: "We will finish this work in two weeks" became "They will complete this task in the hospital". Arabic had similar errors. High Accuracy was better, but slower than real time, and still imperfect. The app marks every sentence in these languages for review.
- **Urdu set in Windows 1.1.0** (Omnilingual ASR 1B, Whisper Small, Gemma 4 E2B): 36 computer-spoken factory sentences, judged by reading. About 23 had the right English, against about 9 with Whisper Small alone. Word errors in the Urdu text were about 15% on the 20 sentences used for tuning and 25% on 16 others. Numbers, and less common words, are the most frequent mistakes. No recordings of real people were available, so real meetings can be better or worse.
- **Chinese**: similar-sounding words are sometimes confused, for example the word for casting. The app gives the translator a list of foundry terms when the meeting title, subject, agenda or company mentions casting, moulds, metal or machining.
- **Wrong language selected:** if people speak a language that was not chosen, the text is nonsense. Most such sentences are marked, not all. Check the two languages before recording.
- The small language model wrote summaries that nobody had said, so it is no longer used for summaries. The larger model's summaries pass through checks, but these cannot catch every wrong wording. Review before approval.

## Tested on real Windows machines (GitHub, Windows Server)

`.github/workflows/windows-check.yml` runs on every new setup file: checksum, silent install, start, account, model download, Urdu set, a recording with Urdu and English, reminder schedule, installing over the top with data kept, and uninstall. A second job records through a virtual microphone in the usual way, with the direct recorder (`mmrec.exe`), and from an audio file. Both passed for version 1.1.2.

## Not tested

| Item | Why |
|---|---|
| Recording beside an antivirus that guards the microphone | The Windows test machines have no such program. The app's message was checked with the reported codes in a simulation |
| The microphone of a real laptop | The Windows test used a virtual microphone |
| A reminder appearing on Windows while the app is closed | Windows accepted the schedule; the appearance was not watched |
| iPhone Home Screen app: installation, recording, memory use, speed | No iPhone here, and so only phone-size tests in Chromium were run |
| Native iPhone app | The Xcode project was generated but not compiled. That needs a Mac |
| Meetings longer than 20 minutes, and a long live recording | Not run |
| Graphics acceleration | No graphics processor here |
| Real voices, noise, accents, people talking together | Needs real recordings |
| Languages other than English, Chinese, Urdu and Arabic | Not run |

## First check on a Windows PC (about 10 minutes)

1. Install as described in INSTALL-WINDOWS.md and import the model files.
2. Switch off Wi-Fi. Record one minute with two people, one speaking the second language.
3. Compare the transcript with what was said, then export the PDF.
4. Add an action with a custom reminder two minutes ahead, close the app, and see whether Windows shows it.
