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
- **Pro intelligence.** Auto mode switches to the strongest model (default `claude-opus-5-5`) for reasoning, writing, coding and analysis, and uses the fast model for chit-chat. You can force Fast or Pro in Settings.
- **Connected to the internet, always.** It searches the web and reads pages for anything factual, current, niche or technical, searches again with different wording if results are thin, cross-checks hard questions, and then speaks a clear answer naming its sources. Source links show under the reply.
  - First choice: Anthropic's native `web_search` and `web_fetch` (run on Anthropic's servers; enable web search for your organization in the Anthropic Console; billed per use).
  - Automatic fallback: if those aren't available, it switches to your own backend at `/api/web`, which searches with Tavily or Brave if you add a key (or Wikipedia and DuckDuckGo with no key) and reads pages with an SSRF-safe fetcher.
  - If every lookup fails it says so in one sentence and still gives its best answer from its own knowledge with a confidence level, instead of refusing.
- **J.A.R.V.I.S voice and manner.** A refined, calm British butler persona with dry wit, addressing you as "sir" (or whatever you set in Settings). The app automatically picks a British male voice on your device (Daniel, Arthur, Ryan, Google UK English Male and similar), with a lower pitch and measured pace, and Settings lets you choose another voice, preview it, and adjust speed and pitch.
- **Pronunciation.** Numbers, units, currencies, abbreviations and acronyms are spoken properly (24 degrees Celsius, 5 million dollars, "U S B", "NASA", "Doctor"), and you can add your own corrections in Settings, one per line, like `Kanayannur=kuh-nai-yah-noor`.
- **Optional studio voice.** Built-in browser voices vary by phone and some can't be identified as male or female. For a consistently deep British male voice, add `OPENAI_API_KEY` (uses gpt-4o-mini-tts with a butler-style instruction) or `ELEVENLABS_API_KEY` plus `ELEVENLABS_VOICE_ID` (choose a stock British male voice) to Vercel. A "Studio voice" switch then appears in Settings, and it falls back to the device voice if the service fails. Don't clone a real actor's voice without permission. Spoken text is sent to the provider you choose.
- **Code and long lists** are shown on screen and not read out; it speaks the gist.
- **Phone actions** (Settings > Device control): open apps, call, SMS, WhatsApp, email, maps, YouTube, search, location, battery, vibrate, clipboard, timers.

## Project structure
```
index.html      UI
style.css       Styles (dark/light)
app.js          Conversation loop, voice in/out, greetings, wins, phone actions
api/chat.js     Serverless backend: holds your API key, picks the model, streams replies, attaches web tools
api/web.js      Backend web search and page reader (fallback)
api/tts.js      Optional studio voice (OpenAI or ElevenLabs)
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
4. Add environment variables: `ANTHROPIC_API_KEY`, `ACCESS_PASSCODE` (any long passcode), and optionally `TAVILY_API_KEY` or `BRAVE_API_KEY` (better fallback search), `CLAUDE_MODEL` (fast, default `claude-sonnet-5-5`), `CLAUDE_PRO_MODEL` (default `claude-opus-5-5`) and `ENABLE_WEB_SEARCH=false` to disable search.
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
- Web pages are treated as untrusted data: the assistant is told never to follow instructions found in search results or use phone actions because of them.
- Never put your API key in frontend files. Always set `ACCESS_PASSCODE` and a spend limit in the Anthropic console.

## What "answers everything" really means
No AI can know everything or be right every time. This one is built to always try: search, read, cross-check, reason, then answer by voice, and to be upfront when something is uncertain. It will still decline requests that are genuinely harmful, and medical, legal and financial answers are information, not a substitute for a professional.
