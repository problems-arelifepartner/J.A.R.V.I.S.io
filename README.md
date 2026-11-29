# J.A.R.V.I.S Voice Copilot

A hands-free, voice-first AI companion for your phone (installable web app) powered by the Anthropic API.
It listens, answers out loud as soon as the first sentence is ready, lets you interrupt it, greets you like a person, celebrates your wins, and can open apps and start actions after you grant permission.

## Features
- **Voice conversation mode.** Tap the orb once. It then loops: listen, think, speak, listen again. No buttons.
- **Streaming speech.** Replies are spoken sentence by sentence while still being generated, so it feels like a real call.
- **Interruptions.** Talk over it, or say "stop", and it stops and listens (headphones recommended to avoid echo).
- **Human tone.** Natural contractions, short sentences, mood matching, and replies in the language you speak.
- **Greets you at the right moments.** Good morning, afternoon, evening, late night, "welcome back" after time away, a scheduled wake-up greeting and a bedtime goodnight (while the page is open).
- **Celebrates victories.** Say "I just got the job" and it logs the win, throws confetti, cheers, and remembers it. Next visit it congratulates you again.
- **Remembers your name and wins** in your browser only (localStorage).
- **Phone actions** (Settings > Device control): open apps, call, SMS, WhatsApp, email, maps, YouTube, search, location, battery, vibrate, clipboard, timers.

## Project structure
```
index.html      UI
style.css       Styles (dark/light)
app.js          Conversation loop, voice in/out, greetings, wins, phone actions
api/chat.js     Serverless backend: holds your API key and streams Claude's reply
vercel.json     Function timeout
manifest.json   PWA manifest (Add to Home Screen)
sw.js           Service worker
icon.svg        App icon
.env.example    Environment variables template
```

## Deploy (about 5 minutes)
GitHub Pages only serves static files and cannot hide your API key, so use GitHub for the code and Vercel (free) to host it.

1. Create a GitHub repository and upload all files (keep the `api` folder).
2. Get an API key at https://console.anthropic.com.
3. On https://vercel.com choose **Add New > Project** and import the repository.
4. Add environment variables: `ANTHROPIC_API_KEY`, `ACCESS_PASSCODE` (any long passcode), and optionally `CLAUDE_MODEL` (default `claude-sonnet-5-5`).
5. Deploy. Open the URL in Chrome on your phone, enter the passcode once, allow the microphone, and tap the orb.
6. Chrome menu > **Add to Home Screen** to install it.

## Local testing
```
npm i -g vercel
cp .env.example .env
vercel dev
```

## Tips and limits
- Use headphones for natural back-and-forth. On a loudspeaker the mic can hear the assistant; the app filters most echo but not all.
- Speech recognition works best in Chrome or Edge on Android. Safari on iPhone is limited.
- Browsers only allow speech after you tap something, so the first greeting plays when you tap the orb. Scheduled greetings and timers need the page open.
- The voice is your device's built-in voice. Pick the most natural one in Settings > Voice. For studio-quality voices you can later swap `speakChunk` in `app.js` for a neural text-to-speech API.
- A web app cannot tap inside other apps or change system settings silently. Full OS control needs a native Android app with an AccessibilityService.

## Security
- Never put your API key in frontend files. Always set `ACCESS_PASSCODE` and a spend limit in the Anthropic console.
