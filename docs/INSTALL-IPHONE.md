# Install on iPhone

An iPhone cannot install an app from a file sent on WhatsApp. Apple allows two routes.

## A. Home Screen app (works without an Apple developer account)

Address: https://engrjunaid262-debug.github.io/meeting-minutes-ai/ (iOS 16.4 or newer, about 2 GB free).

1. Send the HTTPS link by WhatsApp or email.
2. Open it in **Safari**. From WhatsApp, tap the link, then the Safari icon.
3. Tap **Share** (on newer iPhones first tap the three dots), then **Add to Home Screen**. If you see **Open as Web App**, keep it on. Tap **Add**.
4. Open **Minutes AI** from the Home Screen. Create the account there, because the Home Screen app has its own storage, separate from Safari.
5. Go to **More**, **Language & AI Models**. Lightweight is chosen for phones. Stay on Wi-Fi and press **Install for these languages** (about 0.7 GB for English and Chinese). Keep the screen on until it says **Ready for offline use**.
6. Switch on Airplane Mode and make a one-minute test recording.

What to expect on an iPhone:

- The screen must stay on and the app in front during the meeting. iOS stops the microphone when the phone locks, a call arrives or another app opens. Everything recorded until then is saved, and you can continue the recording.
- Memory is limited. If the app closes while it writes the notes, open the meeting and press **Resume processing**. For long meetings, turn off the live transcript, or make an encrypted backup and process it on Windows.
- Reminders appear while the app is open. For alerts at any time, use **Reminder Centre, Add to calendar**.

## B. Native app through Xcode (TestFlight, App Store or company distribution)

The folder `ios/` is a complete Xcode project. Building and signing need a Mac with a current Xcode and an Apple Developer account. No signed `.ipa` is supplied, because it cannot be made without your Apple certificate.

1. On the Mac install Node.js 24 or newer. Unzip `Meeting-Minutes-AI-source.zip`.
2. In the source folder run:
   ```
   npm install
   npm run build
   node server/unpack-models.mjs "../Model files" dist ../models
   npm run ios -- ../models
   ```
3. Open `ios/App/App.xcodeproj` in Xcode. Under **Signing & Capabilities** choose your team. Change the bundle identifier if `pk.qadrigroup.meetingminutes` is not yours.
4. Connect an iPhone and press **Run** to test. Use **Product, Archive, Distribute App** for TestFlight, ad hoc or App Store.

The native build contains the Lightweight models, so nothing is downloaded, and iOS delivers its reminders with the app closed. Apple asks one question about encryption when you upload; the app uses standard AES and elliptic-curve encryption.
