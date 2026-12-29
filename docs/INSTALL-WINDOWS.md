# Install on Windows

There are two ways. Both keep every meeting on your computer.

## A. Installer (.exe), recommended

1. Copy `Meeting-Minutes-AI-Setup.exe` to the computer. It needs Windows 10 or 11 (64-bit), 8 GB of memory and about 5 GB of free disk space.
2. Double-click it. The file is not code signed, so Windows SmartScreen may say "Windows protected your PC". Choose **More info**, then **Run anyway**. Your IT team can sign the file with a company certificate to remove this message.
3. Accept the licence, keep the suggested folder and choose **Install**. No administrator rights are needed.
4. Open **Meeting Minutes AI** from the Start Menu or the desktop.
5. Create the first account. Save the recovery key somewhere safe. It is the only way back in if you forget the password.
6. Stay connected to the internet. The app sets up its language models by itself: about 1.5 GB of models is downloaded once and checked. A stopped download continues where it was. The top bar shows the progress. When it says **Ready for offline use**, the internet is no longer needed.
   For meetings in Urdu, choose Urdu on the New Meeting page and press **Install now**. This downloads another 4 GB once. The computer needs 8 GB of memory, better 16 GB.
7. Make a one-minute test recording before your first real meeting. If Windows asks about the microphone, allow it. If nothing is heard, see TROUBLESHOOTING.md.

**No internet on that computer, or a firewall blocks the download?** The models come from public pages on github.com, githubusercontent.com, docker.io and docker.com. Ask IT to allow these, or copy `sense` and the `notes-standard` files (1of3, 2of3, 3of3), plus `whisper-base` for other languages, from the `Model files` folder and choose them under **Language & AI Models, Import without internet**.

**Languages other than English, Chinese, Japanese and Korean** work after setup, but are weaker. For better results import `whisper-small`, or import the three `whisper-medium` files and choose High Accuracy.

Uninstall: Windows Settings, Apps. Your meetings stay on the computer unless you first use **Delete all application data** in Privacy & Security.

## B. From a web address (PWA)

This needs the app to be placed on an HTTPS address first. See HOSTING.md.

1. Open the link in Microsoft Edge or Google Chrome.
2. Press **Install application** at the top of the page, or the install icon in the address bar.
3. Open it from the Start Menu, create your account, and install the models once while online.

The web address holds the Lightweight models only, because of the host's size limit. The Windows program from section A uses the larger Balanced models and gives better translation and notes.

The installer and the web app each have their own storage. To move meetings from one to the other, use **Backup & Restore**.
