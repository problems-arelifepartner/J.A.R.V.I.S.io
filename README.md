# J.A.R.V.I.S Voice Copilot

A voice-controlled AI copilot web app (installable on your phone) powered by the Anthropic API.
Speak or type; it answers out loud and can open apps, start calls, draft messages, navigate, play YouTube, read battery/location and set timers, after you grant permission.

## Project structure
```
index.html      UI
style.css       Styles (dark/light)
app.js          Voice in/out, chat loop, phone actions (tools)
api/chat.js     Serverless backend that holds your API key (Vercel)
manifest.json   PWA manifest (Add to Home Screen)
sw.js           Service worker
icon.svg        App icon
.env.example    Environment variables template
```

## Deploy (about 5 minutes)
GitHub Pages only hosts static files, so it cannot keep your API key secret. Use GitHub for the code and Vercel (free) to host it.

1. Create a new GitHub repository and upload all these files (keep the `api` folder).
2. Get an API key at https://console.anthropic.com.
3. Go to https://vercel.com, sign in with GitHub, choose **Add New > Project**, and import your repository.
4. Before deploying, open **Environment Variables** and add:
   - `ANTHROPIC_API_KEY` = your key
   - `ACCESS_PASSCODE` = any long passcode (stops strangers using your key)
   - `CLAUDE_MODEL` (optional) = `claude-sonnet-5-5`
5. Click **Deploy**. Open the URL on your phone in Chrome, enter the passcode once, and allow the microphone.
6. Optional: in Chrome choose **Add to Home Screen** to install it like an app.

## Local testing
```
npm i -g vercel
cp .env.example .env     # fill in values
vercel dev
```

## How to use
- Tap the mic and speak, or enable **Always listen** and say "Jarvis, open YouTube".
- Switch on **Device control**. Each action appears as an **Open** button you tap to confirm. **Auto-run** tries to launch immediately, but browsers often block it.
- Voice recognition works best in Chrome/Edge on Android. Safari on iPhone is limited.

## Limits of a web app
Browsers are sandboxed. This app can launch apps and links, but cannot tap inside other apps, change system settings silently, read notifications, or run in the background. Full OS control needs a native Android app using an AccessibilityService (a separate project).

## Security
- Never put your API key in `app.js` or any frontend file.
- Always set `ACCESS_PASSCODE`, and set a spend limit in the Anthropic console.
