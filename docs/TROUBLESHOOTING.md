# Troubleshooting

**Windows says the installer is from an unknown publisher.** It is not code signed. Choose More info, Run anyway, or have IT sign it.

**No sound, or "microphone not available".** Windows: Settings, Privacy & security, Microphone, turn on all three switches, including "Let desktop apps access your microphone". The recording screen shows a button for this page if the microphone fails. Browser: click the lock icon beside the address and allow the microphone. iPhone: Settings, Safari, Microphone. Close other programs that use the microphone, and check the microphone chosen on the recording screen. The level bars must move when you speak.

**The live transcript is behind.** Recording is not affected. The first text appears about 15 to 30 seconds after the start, because the models load first. On slower computers switch the live transcript off and process afterwards, or choose Lightweight.

**Arabic, Urdu, Hindi and similar languages are inaccurate.** For Urdu on Windows, press **Install now** on the New Meeting page after choosing Urdu; this adds a much stronger set (4 GB). For the others use High Accuracy. In every case place the microphone close to the speakers, and correct the flagged sentences. English and Chinese are much stronger. High Accuracy can take longer than the meeting itself.

**Names or technical words are wrong.** Add them under "Names and technical terms" in the meeting details. For Chinese, write the pair, for example `铸件 casting`. Then correct the transcript and press Regenerate in Detailed Notes.

**Two people are shown as one speaker, or one person as two.** Enter the number of speakers in the meeting details and process again, or use Name speakers and Edit in the transcript.

**The app closed during a recording or while processing.** Open the meeting and press Process recording or Resume processing. Recordings are saved every 5 seconds.

**A date is marked "Date Requires Confirmation".** The words were ambiguous. Confirm it, choose another date, or mark it as not a deadline. No reminder is set before that.

**No reminder appeared.** The web app can only notify while it is open. Use Add to calendar. On Windows check Settings, System, Notifications, Meeting Minutes AI, and Focus Assist.

**Forgotten password.** Use Forgot password with the recovery key. Without the key the data cannot be opened by anyone.

**Not enough storage.** Delete unused models, or export old meetings as a ZIP package and delete them. One hour of recording takes about 120 MB.

**The web app does not update.** Close every window of the app and open it again.

**Safari removed the data.** Safari may clear sites that are not used for some weeks. The Home Screen app is not affected in the same way, but keep backups.

**Windows refuses the microphone, codes such as `0x80070057` and `0x0000000B`.** An antivirus with microphone protection is the most likely cause; Kaspersky by default lets only trusted programs listen. Allow `Meeting Minutes AI.exe` and `resources\mmrec.exe` there, then restart the app. On a company computer ask IT. Until then, record with the Windows Sound Recorder and choose **Use an existing audio file** on the meeting's recording page.
