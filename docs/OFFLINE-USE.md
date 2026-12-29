# Working offline

| Step | Internet |
|---|---|
| Windows installer and the model files | Not needed |
| First opening of the web app and model download | Needed once |
| Recording, recognition, translation, notes, minutes, search, export, reminders | Never |
| Importing `.mmpack` model files | Not needed |
| Optional synchronisation between your own devices | Needed while it synchronises |

To check it yourself: install the models, switch off Wi-Fi, close the app, open it again, and record a short meeting.

The Windows app opens one kind of connection only: the one-time download of its public models from github.com, githubusercontent.com, docker.io and docker.com during setup. Nothing about you or your meetings is sent. Everything else is blocked. The web app can only contact the address it was installed from, and only to update itself, download models, or synchronise when you have switched that on.

## Installing models without internet

On **Language & AI Models** choose **Import without internet** and select the files:

| File | Purpose | Size |
|---|---|---|
| speakers.mmpack | Speech detection and speaker labels, always needed | 34 MB |
| sense.mmpack | English, Chinese, Japanese, Korean | 240 MB |
| whisper-base / small / medium.mmpack | All other languages: Lightweight, Balanced, High Accuracy | 160 / 375 / 945 MB |
| notes-compact / notes-standard.mmpack | Translation of Chinese, Japanese and Korean, and written summaries (standard only): Lightweight, Balanced and High Accuracy | 397 MB / 1.1 GB |

Models larger than 450 MB are split, for example `notes-standard-1of3`. Select all files of a model.

Each file is checked against a fingerprint. A damaged or unknown file is refused.

## Backups

The browser or the app holds the only copy of your meetings. Make a backup from **Backup & Restore** regularly and keep it on another drive. A backup opens only with your password or recovery key.
