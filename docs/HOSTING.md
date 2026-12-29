# Putting the web app on an HTTPS address

The microphone, installation and offline use only work from an HTTPS address (or `localhost`). Only the program files are on that address. Meetings are never sent to it, unless a user switches on synchronisation on your own server.

## First step: prepare the files

Unzip `Meeting-Minutes-AI-web-app.zip`. It contains `app`, `server.mjs`, `unpack-models.mjs` and the guides. Then turn the `Model files` into a models folder, which also checks them:

```
node unpack-models.mjs "../Model files" ./app ./models
```

## A. Company server (allows optional synchronisation)

Copy `app`, `models` and `server.mjs` to a server with Node.js 20 or newer:

```
node server.mjs --app ./app --models ./models --port 8443 --cert fullchain.pem --key privkey.pem
```

Use a certificate that the phones and computers already trust. A self-signed one does not work on iPhone. Behind a reverse proxy such as nginx or IIS, leave out `--cert` and `--key` and let the proxy handle HTTPS.

Add `--sync ./sync-data` to offer encrypted synchronisation. It stays off for every user until that user turns it on. The server stores encrypted records only. Back up that folder and allow 24 MB request bodies in the proxy.

## B. Static web hosting

Upload the contents of `app`, and put the `models` folder inside it. The largest file is 45 MB. No server program is needed, and synchronisation is not available. If the host lets you set headers, add `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. If not, the app adds them itself after the first visit.

## Try it on one computer

`node server.mjs --app ./app --models ./models` and open http://localhost:8443
