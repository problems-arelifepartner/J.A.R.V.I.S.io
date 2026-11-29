'use strict';
/* =========================================================
   J.A.R.V.I.S voice copilot (front end)
   Conversation loop: listen -> think (streaming) -> speak sentence by sentence -> listen
   ========================================================= */
const $ = id => document.getElementById(id);
const log = $('log'), orb = $('orb'), statusEl = $('status'), txt = $('txt');
const enc = encodeURIComponent;

/* ---------- storage ---------- */
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

const DEF = { name: '', wake: '07:00', bed: '23:00', voice: '', rate: 0.97, pitch: 0.92, title: '', studio: true, pron: '', web: true, brain: 'auto', interrupt: true, standby: true, sleepAfter: 60, wakePhrases: "Jarvis\nHey Jarvis\nHay Jarvis\nWake up daddy's home\nWake up daddy is home\nWake up Jarvis\nAre you there Jarvis", voiceOut: true, dev: false, auto: false };
const S = { ...DEF, ...lsGet('jv_settings', {}) };
const ST = { lastSeen: 0, wins: [], firedWake: '', firedBed: '', ...lsGet('jv_state', {}) };
const saveS = () => lsSet('jv_settings', S);
const saveST = () => lsSet('jv_state', ST);

/* ---------- runtime state ---------- */
let history = [], busy = false, speaking = false, convo = false, awake = false, audioUnlocked = false;
let thinkLabel = 'Thinking…', rec = null, turnId = 0, ctl = null, lastActive = 0, endAfterSpeech = false;
const SESSION_START = Date.now();

/* ---------- UI helpers ---------- */
function add(cls, text) {
  const d = document.createElement('div'); d.className = 'msg ' + cls; d.textContent = text;
  log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
}
function setState(s, label) { orb.className = 'orb ' + (s || ''); statusEl.textContent = label; }
function idleState() {
  if (busy) return setState('thinking', thinkLabel);
  if (speaking) return setState('speaking', 'Speaking');
  if (convo && !awake) return setState('standby', 'Standing by. Say "Hey Jarvis"');
  if (convo) return setState('listening', 'Listening…');
  setState('', S.standby ? 'Tap once to arm wake words' : 'Tap the orb to talk');
}

/* ---------- settings panel ---------- */
const MAP = { name: 'name', wakeTime: 'wake', bedTime: 'bed', rate: 'rate', pitch: 'pitch', title: 'title', studioOn: 'studio', pron: 'pron', webOn: 'web', brain: 'brain', interrupt: 'interrupt', standby: 'standby', sleepAfter: 'sleepAfter', wakePhrases: 'wakePhrases', voiceOut: 'voiceOut', devOn: 'dev', auto: 'auto' };
for (const [id, key] of Object.entries(MAP)) {
  const el = $(id); if (el.type === 'checkbox') el.checked = !!S[key]; else el.value = S[key];
  el.addEventListener('change', () => { S[key] = el.type === 'checkbox' ? el.checked : (el.type === 'range' ? parseFloat(el.value) : el.type === 'number' ? Math.max(0, parseInt(el.value, 10) || 0) : el.value.trim()); saveS();
    if (id === 'standby') { if (el.checked) { if (!convo) { audioUnlocked = true; unlockAudio(); startStandby(); } } else if (convo && !awake) stopConvo(); idleState(); }
    if (id === 'devOn') add('sys', el.checked ? 'Device control on. Actions still need your tap unless Auto-run is on.' : 'Device control off.'); });
}
$('gear').addEventListener('click', () => { const s = $('settings'); s.hidden = !s.hidden; $('gear').setAttribute('aria-expanded', String(!s.hidden)); });

/* ---------- time helpers & context for the AI ---------- */
const partOfDay = h => h >= 5 && h < 12 ? 'morning' : h < 17 && h >= 12 ? 'afternoon' : h >= 17 && h < 21 ? 'evening' : 'night';
const nm = () => S.title || S.name || 'sir';
const pick = a => a[Math.floor(Math.random() * a.length)];
function awayText(ms) {
  const m = Math.round(ms / 60000); if (m < 60) return m + ' minutes';
  const h = Math.round(m / 60); if (h < 36) return h + ' hours';
  return Math.round(h / 24) + ' days';
}
function ctxString() {
  const d = new Date(), away = ST.lastSeen ? awayText(Date.now() - ST.lastSeen) : 'first visit';
  const recent = ST.wins.slice(-3).map(w => w.t).join('; ');
  return `Local time ${d.toLocaleString()} (${partOfDay(d.getHours())}, timezone ${Intl.DateTimeFormat().resolvedOptions().timeZone}). Address the user as "${nm()}". User name: ${S.name || 'unknown (ask once what to call them, then call set_user_name)'}. ` +
    `Time since last visit: ${away}. Wins logged: ${ST.wins.length}${recent ? ' (recent: ' + recent + ')' : ''}. Wake-up time ${S.wake}, bedtime ${S.bed}.`;
}

/* =========================================================
   Voice OUT: sentence queue, human-ish voice, interruptible
   ========================================================= */
const synth = window.speechSynthesis;
let ttsQueue = [], ttsActive = false, ttsGen = 0, spokenWords = new Set(), idleCbs = [], echoTimer = null;

/* ---- choosing a British male voice (J.A.R.V.I.S style) ---- */
const FEMALE_RE = /female|woman|kate|serena|hazel|susan|libby|sonia|fiona|martha|stephanie|samantha|karen|moira|tessa|victoria|zira|aria|jenny|catherine|amy|emma|olivia|jessica|allison|ava|ellen|lucy|mia|sara|heera|neerja|veena|ananya|natasha|clara|maisie|abbi|bella|holly|alice|elsa|nova/i;
const MALE_RE = /\bmale\b|daniel|arthur|oliver|george|ryan|thomas|ralph|alfie|harry|rishi|aaron|gordon|william|james|ethan|brian|guy|davis|prabhat|ravi|hemant|gbb|gbd|rjs/i;
function scoreVoice(v) {
  const id = v.name + ' ' + (v.voiceURI || ''), l = v.lang.toLowerCase().replace('_', '-');
  let sc = 0;
  if (l === 'en-gb') sc += 50; else if (/^en-(au|ie|in|za|nz)/.test(l)) sc += 12; else if (l.startsWith('en')) sc += 5; else return -100;
  if (FEMALE_RE.test(id)) sc -= 80; else if (MALE_RE.test(id)) sc += 35;
  if (/daniel|arthur|ryan|george|google uk english male|oliver/i.test(id)) sc += 20;
  if (/natural|neural|online|premium|enhanced/i.test(id)) sc += 15;
  return sc;
}
function bestVoice() {
  if (!synth) return null;
  const vs = synth.getVoices();
  return vs.find(v => v.name === S.voice) || vs.map(v => [scoreVoice(v), v]).filter(x => x[0] > -50).sort((a, b) => b[0] - a[0]).map(x => x[1])[0] || null;
}
function populateVoices() {
  if (!synth) return;
  const vs = synth.getVoices().filter(v => scoreVoice(v) > -50).sort((a, b) => scoreVoice(b) - scoreVoice(a));
  const sel = $('voiceSel'); sel.innerHTML = '';
  sel.add(new Option('Automatic (British male, J.A.R.V.I.S style)', ''));
  vs.forEach(v => sel.add(new Option(v.name + ' (' + v.lang + ')', v.name)));
  sel.value = S.voice || '';
}
if (synth) { synth.onvoiceschanged = populateVoices; populateVoices(); }
$('voiceSel').addEventListener('change', e => { S.voice = e.target.value; saveS(); });
$('voiceTest').addEventListener('click', () => { unlockAudio(); say('Good evening, ' + nm() + '. All systems are online and at your disposal.'); });

/* ---- optional studio voice from /api/tts ---- */
const studio = { available: false, probed: false };
const player = new Audio();
function silentWav() {
  const n = 800, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
function unlockAudio() { // mobile browsers only allow audio after a tap
  try { player.src = silentWav(); player.play().catch(() => {}); } catch (e) {}
  if (synth) { const w = new SpeechSynthesisUtterance(' '); w.volume = 0; synth.speak(w); }
}
async function probeStudio() {
  try {
    const r = await fetch('/api/tts', { headers: { 'x-passcode': localStorage.getItem('jv_pass') || '' } });
    if (!r.ok) return;
    studio.probed = true; studio.available = !!(await r.json()).enabled; $('studioRow').hidden = !studio.available;
  } catch (e) {}
}
const useStudio = () => studio.available && S.studio !== false;
function fetchAudio(text) {
  return fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-passcode': localStorage.getItem('jv_pass') || '' }, body: JSON.stringify({ text }) })
    .then(r => { if (!r.ok) throw new Error('tts'); return r.blob(); }).then(b => URL.createObjectURL(b)).catch(() => null);
}
probeStudio();

/* ---- pronunciation ---- */
const PRON = { 'J.A.R.V.I.S': 'Jarvis', JARVIS: 'Jarvis', OK: 'okay', SQL: 'sequel', JPEG: 'jay peg', GUI: 'gooey', 'Wi-Fi': 'why fy', WiFi: 'why fy', iOS: 'eye O S', macOS: 'mac O S', 'e.g.': 'for example', 'i.e.': 'that is', 'etc.': 'et cetera', 'vs.': 'versus', 'Dr.': 'Doctor', 'Mr.': 'Mister', 'Mrs.': 'Missus' };
const WORD_ACR = new Set(['NASA', 'NATO', 'UNESCO', 'UNICEF', 'OPEC', 'COVID', 'FIFA', 'UEFA', 'LASER', 'RADAR', 'SCUBA', 'ASEAN', 'ISRO', 'DRDO', 'BRICS', 'IKEA', 'AIDS', 'PIN', 'SIM', 'LAN', 'WAN', 'GIF', 'ASAP', 'CAPTCHA']);
const esc = k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pronounce(t) {
  const rules = Object.entries(PRON);
  (S.pron || '').split('\n').forEach(l => { const i = l.indexOf('='); if (i > 0) rules.push([l.slice(0, i).trim(), l.slice(i + 1).trim()]); });
  for (const [k, v] of rules) if (k && v) t = t.replace(new RegExp('(?<![\\p{L}\\p{N}])' + esc(k) + '(?![\\p{L}\\p{N}])', 'gu'), v);
  t = t.replace(/(\d)\s?°\s?C\b/g, '$1 degrees Celsius').replace(/(\d)\s?°\s?F\b/g, '$1 degrees Fahrenheit').replace(/(\d)\s?%/g, '$1 percent')
    .replace(/(\d)\s?km\/h/g, '$1 kilometres per hour').replace(/(\d)\s?mph\b/g, '$1 miles per hour').replace(/(\d)\s?km\b/g, '$1 kilometres')
    .replace(/(\d)\s?kg\b/g, '$1 kilograms').replace(/(\d)\s?cm\b/g, '$1 centimetres').replace(/(\d)\s?mm\b/g, '$1 millimetres')
    .replace(/(\d)\s?(GB|MB|TB)\b/g, (m, n, u) => n + ' ' + { GB: 'gigabytes', MB: 'megabytes', TB: 'terabytes' }[u])
    .replace(/([$£€₹])\s?(\d[\d,]*(?:\.\d+)?)\s?(trillion|billion|million|thousand|crore|lakh)?/gi, (m, c, n, u) => n + (u ? ' ' + u : '') + ' ' + { $: 'dollars', '£': 'pounds', '€': 'euros', '₹': 'rupees' }[c])
    .replace(/\s&\s/g, ' and ');
  return t.replace(/\b[A-Z]{2,5}\b/g, w => WORD_ACR.has(w) ? w[0] + w.slice(1).toLowerCase() : w.split('').join(' '));
}
const cleanForSpeech = t => t.replace(/https?:\/\/\S+/g, 'the link').replace(/[*_`#>~]/g, '').replace(/\s+/g, ' ').trim();

/* ---- speaking ---- */
function speakChunk(raw) {
  const clean = cleanForSpeech(raw); if (!clean || !S.voiceOut) return;
  const t = pronounce(clean);
  (clean + ' ' + t).toLowerCase().split(/\s+/).forEach(w => spokenWords.add(w.replace(/[^\p{L}\p{N}]/gu, '')));
  ttsQueue.push({ text: t, audio: useStudio() ? fetchAudio(t) : null }); pump();
}
function pump() {
  if (ttsActive) return;
  const it = ttsQueue.shift();
  if (!it) {
    speaking = false; lastActive = Date.now(); clearTimeout(echoTimer); echoTimer = setTimeout(() => spokenWords.clear(), 2000);
    idleState(); const cbs = idleCbs; idleCbs = []; cbs.forEach(f => f()); return;
  }
  const gen = ttsGen; ttsActive = true; speaking = true; setState('speaking', 'Speaking');
  const done = () => { if (gen !== ttsGen) return; ttsActive = false; pump(); };
  const browser = () => {
    if (gen !== ttsGen) return; if (!synth) return done();
    const u = new SpeechSynthesisUtterance(it.text), v = bestVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-GB';
    u.rate = S.rate; u.pitch = S.pitch; u.onend = done; u.onerror = done; synth.speak(u);
  };
  if (!it.audio) return browser();
  it.audio.then(url => {
    if (gen !== ttsGen) { if (url) URL.revokeObjectURL(url); return; }
    if (!url) return browser();
    player.onended = () => { URL.revokeObjectURL(url); done(); };
    player.onerror = () => { URL.revokeObjectURL(url); browser(); };
    player.src = url; player.playbackRate = S.rate; player.play().catch(browser);
  });
}
function cancelSpeech() {
  ttsGen++; ttsQueue = []; ttsActive = false; speaking = false; idleCbs = [];
  player.onended = player.onerror = null; try { player.pause(); } catch (e) {}
  if (synth) synth.cancel(); idleState();
}
const whenSpeechIdle = f => (!speaking && !ttsQueue.length) ? f() : idleCbs.push(f);

/* split a streaming reply into speakable sentences */
function makeSplitter(emit) {
  let buf = ''; const re = /([.!?…]+["')\]]*|\n)(\s+|$)/;
  return {
    push(d) {
      buf += d; let m;
      while ((m = re.exec(buf)) && m[0].length) {
        const end = m.index + m[1].length, s = buf.slice(0, end).trim(); buf = buf.slice(end + m[2].length); if (s) emit(s);
        if (!buf) break;
      }
      if (buf.length > 150) { const i = buf.lastIndexOf(', '); if (i > 40) { emit(buf.slice(0, i + 1).trim()); buf = buf.slice(i + 2); } }
    },
    flush() { if (buf.trim()) emit(buf.trim()); buf = ''; }
  };
}

/* speak something directly (greetings, reminders) and show it */
function say(text) {
  cancelSpeech(); add('', text); speakChunk(text);
  history.push({ role: 'assistant', content: text });
}

/* =========================================================
   Phone actions (tools the AI can call)
   ========================================================= */
const APPS = {
  whatsapp: 'whatsapp://send', youtube: 'https://www.youtube.com/', instagram: 'instagram://app', facebook: 'fb://feed',
  twitter: 'twitter://timeline', x: 'twitter://timeline', telegram: 'tg://', spotify: 'spotify://', gmail: 'googlegmail://',
  maps: 'https://maps.google.com/', 'google maps': 'https://maps.google.com/',
  camera: 'intent://#Intent;action=android.media.action.IMAGE_CAPTURE;end', settings: 'intent://#Intent;action=android.settings.SETTINGS;end',
  phone: 'tel:', dialer: 'tel:', messages: 'sms:', sms: 'sms:', email: 'mailto:', mail: 'mailto:',
  calendar: 'https://calendar.google.com/', drive: 'https://drive.google.com/', chrome: 'https://www.google.com/',
  netflix: 'https://www.netflix.com/', linkedin: 'https://www.linkedin.com/', amazon: 'https://www.amazon.in/',
  snapchat: 'snapchat://', discord: 'discord://', zoom: 'zoomus://', skype: 'skype:'
};
function openUrl(url, label) {
  const row = document.createElement('div'); row.className = 'act';
  const span = document.createElement('span'); span.textContent = label;
  const a = document.createElement('a'); a.textContent = 'Open'; a.href = url;
  if (/^https?:/.test(url)) { a.target = '_blank'; a.rel = 'noopener'; }
  row.append(span, a); log.appendChild(row); log.scrollTop = log.scrollHeight;
  a.addEventListener('click', () => { row.classList.add('done'); a.remove(); });
  if (S.auto) { try { a.click(); } catch (e) {} }
  return S.auto ? 'Launched "' + label + '" (if the browser blocked it, an Open button is on screen).'
    : 'Prepared "' + label + '". The user must tap the Open button on screen to confirm.';
}
function need() { if (!S.dev) throw new Error('Device control is switched off. Ask the user to turn on Device control in Settings.'); }

async function webCall(body) {
  const go = () => fetch('/api/web', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-passcode': localStorage.getItem('jv_pass') || '' }, body: JSON.stringify(body) });
  let r = await go();
  if (r.status === 401) { const p = prompt('Enter the access passcode'); if (p) { localStorage.setItem('jv_pass', p); r = await go(); } }
  const d = await r.json().catch(() => ({}));
  return String(d.text || d.error || 'No result').slice(0, 7000);
}

const tools = [
  { name: 'search_web', description: 'Search the internet for current or factual information. Use specific queries and search again with different wording if needed.', props: { query: { type: 'string' } }, req: ['query'],
    run: ({ query }) => webCall({ action: 'search', query }) },
  { name: 'read_page', description: 'Open a web page by URL and read its text content.', props: { url: { type: 'string' } }, req: ['url'],
    run: ({ url }) => webCall({ action: 'read', url }) },
  { name: 'open_app', description: 'Open an app or website by name (WhatsApp, YouTube, Spotify, Camera, Settings, Gmail, Maps...) or a URL.', props: { app: { type: 'string' } }, req: ['app'],
    run: ({ app }) => { need(); const k = app.toLowerCase().trim(); let u = APPS[k]; if (!u && /^https?:\/\//.test(app)) u = app; if (!u) u = 'https://www.google.com/search?q=' + enc(app); return openUrl(u, 'Open ' + app); } },
  { name: 'call_number', description: 'Start a phone call to a number.', props: { number: { type: 'string' } }, req: ['number'],
    run: ({ number }) => { need(); return openUrl('tel:' + number.replace(/[^\d+]/g, ''), 'Call ' + number); } },
  { name: 'send_sms', description: 'Compose an SMS to a number.', props: { number: { type: 'string' }, text: { type: 'string' } }, req: ['number', 'text'],
    run: ({ number, text }) => { need(); return openUrl('sms:' + number.replace(/[^\d+]/g, '') + '?body=' + enc(text), 'Text ' + number); } },
  { name: 'send_whatsapp', description: 'Compose a WhatsApp message, optionally to a number with country code.', props: { number: { type: 'string' }, text: { type: 'string' } }, req: ['text'],
    run: ({ number, text }) => { need(); return openUrl('https://wa.me/' + (number ? number.replace(/\D/g, '') : '') + '?text=' + enc(text), 'WhatsApp message'); } },
  { name: 'send_email', description: 'Compose an email.', props: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } }, req: ['to'],
    run: ({ to, subject, body }) => { need(); return openUrl('mailto:' + to + '?subject=' + enc(subject || '') + '&body=' + enc(body || ''), 'Email ' + to); } },
  { name: 'navigate', description: 'Get directions to a place in Maps.', props: { destination: { type: 'string' } }, req: ['destination'],
    run: ({ destination }) => { need(); return openUrl('https://www.google.com/maps/dir/?api=1&destination=' + enc(destination), 'Navigate to ' + destination); } },
  { name: 'play_youtube', description: 'Search and play something on YouTube.', props: { query: { type: 'string' } }, req: ['query'],
    run: ({ query }) => { need(); return openUrl('https://www.youtube.com/results?search_query=' + enc(query), 'YouTube: ' + query); } },
  { name: 'web_search', description: 'Open a Google search.', props: { query: { type: 'string' } }, req: ['query'],
    run: ({ query }) => { need(); return openUrl('https://www.google.com/search?q=' + enc(query), 'Search: ' + query); } },
  { name: 'get_location', description: "Get the device's GPS coordinates (the browser asks permission).", props: {}, req: [],
    run: () => { need(); return new Promise((res, rej) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => res('lat ' + p.coords.latitude.toFixed(4) + ', lon ' + p.coords.longitude.toFixed(4)), e => rej(new Error(e.message)), { timeout: 10000 }) : rej(new Error('Geolocation unavailable'))); } },
  { name: 'get_battery', description: 'Read battery level and charging state.', props: {}, req: [],
    run: async () => { need(); if (!navigator.getBattery) throw new Error('Battery API not available in this browser'); const b = await navigator.getBattery(); return Math.round(b.level * 100) + '% ' + (b.charging ? 'charging' : 'not charging'); } },
  { name: 'vibrate', description: 'Vibrate the phone briefly.', props: {}, req: [],
    run: () => { need(); return navigator.vibrate ? (navigator.vibrate([200, 100, 200]), 'Vibrated') : 'Vibration unsupported here'; } },
  { name: 'copy_to_clipboard', description: 'Copy text to the clipboard.', props: { text: { type: 'string' } }, req: ['text'],
    run: async ({ text }) => { need(); await navigator.clipboard.writeText(text); return 'Copied'; } },
  { name: 'set_timer', description: 'Set a countdown timer that speaks when done (page must stay open).', props: { seconds: { type: 'number' }, label: { type: 'string' } }, req: ['seconds'],
    run: ({ seconds, label }) => { need(); setTimeout(() => { say('Pardon the interruption, ' + nm() + '. Your ' + (label || 'timer') + ' is up.'); if (navigator.vibrate) navigator.vibrate([300, 150, 300]); }, seconds * 1000); return 'Timer set for ' + seconds + ' seconds'; } },
  { name: 'get_time', description: 'Get the current local date and time.', props: {}, req: [], run: () => new Date().toLocaleString() },
  /* no device permission needed for these three */
  { name: 'log_win', description: "Record a victory or achievement the user just shared (e.g. 'got the job', 'won the match') and trigger a celebration.", props: { win: { type: 'string' } }, req: ['win'],
    run: ({ win }) => { ST.wins.push({ t: String(win).slice(0, 120), ts: Date.now() }); ST.wins = ST.wins.slice(-30); saveST(); confetti(); return 'Win recorded. Total wins: ' + ST.wins.length; } },
  { name: 'set_user_name', description: 'Save what the user wants to be called.', props: { name: { type: 'string' } }, req: ['name'],
    run: ({ name }) => { S.name = String(name).slice(0, 40); $('name').value = S.name; saveS(); return 'Saved name ' + S.name; } },
  { name: 'stop_listening', description: 'Stop the microphone after you finish speaking (use after goodnight or goodbye).', props: {}, req: [],
    run: () => { endAfterSpeech = true; return 'Will stop listening after the farewell.'; } }
];
const toolSchemas = tools.map(t => ({ name: t.name, description: t.description, input_schema: { type: 'object', properties: t.props, required: t.req } }));

/* =========================================================
   Brain: streaming call to /api/chat
   ========================================================= */
const speakable = str => str.split('```').filter((_, i) => i % 2 === 0).join(' ');
const DEEP_RE = /\b(explain|compare|analy[sz]e|research|plan|strategy|why|how (?:does|do|can|should|would)|write|code|debug|essay|summari[sz]e|pros and cons|difference between|step by step|calculate|solve|recommend)\b/i;
function pickTier(t) {
  if (S.brain === 'pro') return 'pro';
  if (S.brain === 'fast') return 'fast';
  return (DEEP_RE.test(t) || t.split(/\s+/).length > 30) ? 'pro' : 'fast';
}

async function streamTurn(messages, signal, onText, onSearch, tier) {
  const r = await fetch('/api/chat', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-passcode': localStorage.getItem('jv_pass') || '' },
    body: JSON.stringify({ messages, tools: toolSchemas, deviceOn: S.dev, context: ctxString(), stream: true, tier, web: S.web })
  });
  if (r.status === 401) {
    const p = prompt('Enter the access passcode');
    if (p) { localStorage.setItem('jv_pass', p); return streamTurn(messages, signal, onText, onSearch, tier); }
    throw new Error('Passcode required');
  }
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d.error && (d.error.message || d.error)) || r.statusText); }
  if (r.headers.get('x-jarvis-web') === 'backend' && !streamTurn.warned) {
    streamTurn.warned = true;
    add('sys', 'Native web search is not enabled on your Anthropic account, so I am using the built-in backend web lookup instead.');
  }

  const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '', stop = null; const blocks = [];
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true }); let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i); buf = buf.slice(i + 2);
      const line = raw.split('\n').find(l => l.startsWith('data:')); if (!line) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
      if (ev.type === 'content_block_start') {
        const c = ev.content_block;
        if (c.type === 'tool_use' || c.type === 'server_tool_use') {
          blocks[ev.index] = { type: c.type, id: c.id, name: c.name, input: {}, _j: '' };
          if (c.type === 'server_tool_use') onSearch(c.name);
        } else if (/_tool_result$/.test(c.type)) blocks[ev.index] = c;
        else if (c.type === 'text') { if (blocks.some(x => x && x.type === 'text' && x.text)) onText(' '); blocks[ev.index] = { type: 'text', text: '', citations: [] }; }
        else blocks[ev.index] = null;
      } else if (ev.type === 'content_block_delta') {
        const b = blocks[ev.index]; if (!b) continue;
        if (ev.delta.type === 'text_delta') { b.text += ev.delta.text; onText(ev.delta.text); }
        else if (ev.delta.type === 'citations_delta') b.citations.push(ev.delta.citation);
        else if (ev.delta.type === 'input_json_delta') b._j += ev.delta.partial_json;
      } else if (ev.type === 'content_block_stop') {
        const b = blocks[ev.index];
        if (b && (b.type === 'tool_use' || b.type === 'server_tool_use')) { try { b.input = b._j ? JSON.parse(b._j) : {}; } catch (e) { b.input = {}; } delete b._j; }
      } else if (ev.type === 'message_delta') stop = ev.delta.stop_reason;
      else if (ev.type === 'error') throw new Error((ev.error && ev.error.message) || 'Stream error');
    }
  }
  const clean = blocks.filter(b => b && (b.type !== 'text' || b.text))
    .map(b => b.type === 'text' ? (b.citations.length ? b : { type: 'text', text: b.text }) : b);
  return { blocks: clean, stop_reason: stop };
}

function abortTurn() { turnId++; if (ctl) ctl.abort(); busy = false; }

/* sources shown under web-based answers (https links only) */
function collectSources(blocks, cited, fallback) {
  for (const b of blocks) {
    if (b.type === 'text') (b.citations || []).forEach(c => { if (c.url) cited.set(c.url, c.title || c.url); });
    else if (b.type === 'web_search_tool_result' && Array.isArray(b.content))
      b.content.forEach(x => { if (x.url) fallback.set(x.url, x.title || x.url); });
    else if (b.type === 'web_fetch_tool_result' && b.content && b.content.url) fallback.set(b.content.url, (b.content.content && b.content.content.title) || b.content.url);
  }
}
function showSources(cited, fallback) {
  const m = cited.size ? cited : fallback; if (!m.size) return;
  const row = document.createElement('div'); row.className = 'sources'; row.append('Sources:');
  let n = 0;
  for (const [url, title] of m) {
    if (!/^https:\/\//.test(url) || n >= 5) continue;
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
    a.textContent = (title && title.length < 40 ? title : host) || host; row.appendChild(a); n++;
  }
  if (n) { log.appendChild(row); log.scrollTop = log.scrollHeight; }
}

async function ask(text) {
  text = text.trim(); if (!text) return;
  audioUnlocked = true; if (!studio.probed) probeStudio(); cancelSpeech(); abortTurn();
  const my = turnId; ctl = new AbortController(); busy = true; lastActive = Date.now();
  const tier = pickTier(text); thinkLabel = tier === 'pro' ? 'Thinking deeply…' : 'Thinking…';
  add('you', text); txt.value = ''; idleState();
  history.push({ role: 'user', content: text });
  const turn = history.slice(-16).map(m => ({ ...m })); while (turn.length && turn[0].role !== 'user') turn.shift();
  const bubble = add('', '…'); let shown = ''; const split = makeSplitter(speakChunk);
  const cited = new Map(), fallback = new Map(); let retried = false, spokenPrev = '';
  try {
    for (let n = 0; n < 8; n++) {
      let res;
      try {
        res = await streamTurn(turn, ctl.signal,
          d => { if (my !== turnId) return; shown += d; bubble.textContent = shown; log.scrollTop = log.scrollHeight;
                 const cur = speakable(shown); if (cur.startsWith(spokenPrev)) split.push(cur.slice(spokenPrev.length)); spokenPrev = cur; },
          name => { if (my === turnId && !speaking) setState('thinking', name === 'web_fetch' ? 'Reading a page…' : 'Searching the web…'); }, tier);
      } catch (e) {
        if (e.name === 'AbortError' || retried || shown.trim()) throw e;
        retried = true; await new Promise(r => setTimeout(r, 900)); n--; continue;
      }
      if (my !== turnId) return;
      split.flush(); collectSources(res.blocks, cited, fallback);
      if (res.stop_reason === 'pause_turn') { turn.push({ role: 'assistant', content: res.blocks }); continue; }
      const uses = res.blocks.filter(b => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) break;
      turn.push({ role: 'assistant', content: res.blocks });
      const results = [];
      for (const u of uses) {
        const tool = tools.find(t => t.name === u.name);
        if (u.name === 'search_web') setState('thinking', 'Searching the web…'); else if (u.name === 'read_page') setState('thinking', 'Reading a page…');
        try { results.push({ type: 'tool_result', tool_use_id: u.id, content: String(await tool.run(u.input || {})) }); }
        catch (e) { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: ' + e.message, is_error: true }); }
      }
      turn.push({ role: 'user', content: results }); shown += ' ';
    }
    if (my !== turnId) return;
    if (!shown.trim()) { shown = 'Done.'; bubble.textContent = shown; speakChunk(shown); }
    history.push({ role: 'assistant', content: shown.trim() });
    showSources(cited, fallback);
  } catch (e) {
    if (e.name === 'AbortError' || my !== turnId) return;
    bubble.textContent = 'Sorry, I hit a snag: ' + (e.message || e); history.pop();
    speakChunk('Sorry, I ran into a problem. Could you say that again?');
  }
  if (my === turnId) {
    busy = false; lastActive = Date.now(); idleState();
    if (endAfterSpeech) { endAfterSpeech = false; whenSpeechIdle(() => S.standby ? goStandby(true) : stopConvo()); }
  }
}

/* =========================================================
   Voice IN: continuous listening with interruption
   ========================================================= */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);
const isEcho = t => { const w = norm(t); if (!w.length) return true; return w.filter(x => spokenWords.has(x)).length / w.length >= 0.8; };
const STOP_RE = /^(stop|quiet|enough|cancel|shush|hold on|wait)\b/i;

/* ---------- wake phrases ---------- */
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
const sim = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length);
/* Normalise speech so "Hay Jarvis", "hey, JARVIS!" and "wake up daddy's home" all compare equal. */
function canon(t) {
  return t.toLowerCase().replace(/[’`]/g, "'")
    .replace(/\bj[\s.]*a[\s.]*r[\s.]*v[\s.]*i[\s.]*s\b/g, 'jarvis')
    .replace(/\b(jarvas|jarvus|jarves|jarbis|garvis|jarvice|jervis|jarvish|charvis|jar vis)\b/g, 'jarvis')
    .replace(/^service\b/, 'jarvis')
    .replace(/\bdaddy'?s\b/g, 'daddy is').replace(/\b(hay|hei|haye)\b/g, 'hey')
    .replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
}
const wakeList = () => (S.wakePhrases || '').split(/[\n,;]+/).map(canon).filter(Boolean);
function matchWake(raw) {
  const h = canon(raw).split(' ').filter(Boolean); if (!h.length) return null;
  let best = null;
  for (const ph of wakeList()) {
    const n = ph.split(' ').length, fuzzy = n >= 2 && ph.length >= 10;
    for (let i = 0; i + n <= h.length; i++) {
      const w = h.slice(i, i + n).join(' ');
      if (w === ph || (fuzzy && sim(w, ph) >= 0.84)) {
        if (!best || n > best.n || (n === best.n && i < best.i)) best = { phrase: ph, n, i, rest: h.slice(i + n).join(' ') };
        break;
      }
    }
  }
  return best;
}
function wakeReply(ph) {
  const n = nm(), p = partOfDay(new Date().getHours());
  if (/daddy|home/.test(ph)) return pick([`Welcome home, ${n}. All systems are online.`, `Welcome home, ${n}. I trust the day was productive.`, `Ah, welcome home, ${n}. Shall I get things started?`]);
  if (/\bthere\b/.test(ph)) return pick([`Always, ${n}. At your service.`, `I'm here, ${n}. What do you need?`]);
  if (/\bwake\b/.test(ph)) return partGreeting(p);
  return pick([`Yes, ${n}?`, `At your service, ${n}.`, `I'm here, ${n}. What do you need?`]);
}
function wake(m) {
  awake = true; lastActive = Date.now(); add('sys', 'Wake phrase heard: "' + m.phrase + '"'); idleState();
  if (m.rest.split(' ').filter(Boolean).length >= 2) ask(m.rest); else say(wakeReply(m.phrase));
}

function heard(t, final) {
  t = t.trim(); if (!t) return;
  if (!awake) { if (final) { const m = matchWake(t); if (m) wake(m); } return; } // standby: only listen for wake phrases
  if (speaking) {
    if (isEcho(t)) return;
    if (STOP_RE.test(t)) { cancelSpeech(); abortTurn(); idleState(); return; }
    if (S.interrupt && norm(t).length >= 2) { cancelSpeech(); abortTurn(); } else return;
  }
  lastActive = Date.now();
  if (!final) { txt.value = t; return; }
  txt.value = '';
  if (STOP_RE.test(t) && norm(t).length <= 2) return;
  ask(t);
}

function startRec() {
  if (!SR) { add('sys', 'Voice input is not supported in this browser. Please use Chrome or Edge, or type.'); return false; }
  rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = true;
  rec.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) heard(e.results[i][0].transcript, e.results[i].isFinal);
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { convo = false; awake = false; add('sys', 'Microphone permission was denied. Allow it in your browser settings and tap the orb again.'); idleState(); }
  };
  rec.onend = () => { if (convo) setTimeout(() => { try { rec.start(); } catch (e) {} }, 250); };
  try { rec.start(); return true; } catch (e) { return false; }
}
function startConvo() { // orb tap: wake me manually
  audioUnlocked = true; unlockAudio(); if (!studio.probed) probeStudio();
  if (!convo) { convo = true; if (!startRec()) { convo = false; return; } }
  awake = true; lastActive = Date.now(); idleState(); greet('start');
}
function startStandby() { // listen quietly for wake phrases
  if (!convo) { convo = true; if (!startRec()) { convo = false; return false; } }
  awake = false; idleState(); return true;
}
function goStandby(quiet) {
  awake = false; cancelSpeech(); abortTurn(); txt.value = ''; idleState();
  if (!quiet) add('sys', 'Standing by. Say a wake phrase to call me.');
}
function stopConvo() {
  convo = false; awake = false; try { rec && rec.stop(); } catch (e) {} cancelSpeech(); abortTurn(); idleState();
}
orb.addEventListener('click', () => { if (!convo || !awake) startConvo(); else if (S.standby) goStandby(); else stopConvo(); });
/* drift back to standby after a quiet spell */
setInterval(() => {
  if (awake && S.standby && S.sleepAfter > 0 && !busy && !speaking && Date.now() - lastActive > S.sleepAfter * 1000) goStandby();
}, 2000);
/* arm wake-word listening with the first tap (browsers require a tap before they allow the mic and speech) */
if (S.standby) {
  document.addEventListener('pointerdown', () => { if (S.standby && !convo) { audioUnlocked = true; unlockAudio(); startStandby(); } }, { once: true, capture: true });
  if (SR) { setTimeout(() => { if (!convo) { try { startStandby(); } catch (e) {} } }, 400); } // works without a tap if mic access was already granted
}
$('send').addEventListener('click', () => ask(txt.value));
txt.addEventListener('keydown', e => { if (e.key === 'Enter') ask(txt.value); });

/* =========================================================
   Human moments: greetings, welcome back, wins, reminders
   ========================================================= */
function partGreeting(p) {
  const n = nm();
  return pick({
    morning: [`Good morning, ${n}. I trust you slept well. What's on the agenda today?`, `Good morning, ${n}. All systems are online and at your disposal.`],
    afternoon: [`Good afternoon, ${n}. How may I be of service?`, `Good afternoon, ${n}. Shall we get on with it?`],
    evening: [`Good evening, ${n}. I hope the day treated you well.`, `Good evening, ${n}. At your service.`],
    night: [`Still up, ${n}? I'm at your disposal, as always.`, `Burning the midnight oil, ${n}? I'm all ears.`]
  }[p]);
}
function greet(kind) {
  const now = new Date(), p = partOfDay(now.getHours()), away = ST.lastSeen ? Date.now() - ST.lastSeen : 0;
  let t;
  if (!S.name && !ST.lastSeen) t = "Hello. I'm Jarvis, at your service. I can answer questions, look things up, and open things on your phone. What should I call you?";
  else if (kind === 'return') t = pick([`Welcome back, ${nm()}.`, `Welcome home, ${nm()}. All systems are online.`, `Ah, you're back, ${nm()}. Where were we?`]);
  else {
    t = (away > 3 * 3600e3 ? pick([`Welcome back, ${nm()}. It's been ${awayText(away)}. `, `Good to see you again, ${nm()}. `]) : '') + partGreeting(p);
    const w = ST.wins[ST.wins.length - 1];
    if (w && Date.now() - w.ts < 3 * 86400e3 && away > 3600e3) t += ` And congratulations again on ${w.t}!`;
  }
  say(t); ST.lastSeen = Date.now(); saveST();
}

$('chips') && [['🏆 I won!', 'I just won something big!'], ['Good morning', 'Good morning Jarvis'], ['Goodnight', 'Goodnight Jarvis'], ['What time is it?', 'What time is it?'], ['📰 Today\'s news', 'What are the top news headlines today?'], ['Ask me anything', 'Surprise me with an interesting fact from today\'s news'], ['Open YouTube', 'Open YouTube']].forEach(([l, q]) => {
  const b = document.createElement('button'); b.textContent = l;
  b.onclick = () => { if (/won/.test(q)) confetti(); ask(q); }; $('chips').appendChild(b);
});

/* welcome back when you return to the tab after a while */
function touch() { ST.lastSeen = Date.now(); saveST(); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return touch();
  if (audioUnlocked && ST.lastSeen && Date.now() - ST.lastSeen > 20 * 60e3 && !busy && !speaking) greet('return');
});
window.addEventListener('pagehide', touch);
setInterval(() => { if (!document.hidden) touch(); }, 60000);

/* scheduled morning and bedtime greetings (page must be open) */
setInterval(() => {
  if (!audioUnlocked || busy || speaking) return;
  const d = new Date(), hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'), day = d.toDateString();
  if (S.wake && hm === S.wake && ST.firedWake !== day) { ST.firedWake = day; saveST(); say(`Good morning, ${nm()}. It's ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. The day awaits.`); }
  else if (S.bed && hm === S.bed && ST.firedBed !== day) { ST.firedBed = day; saveST(); say(`It's getting late, ${nm()}. Might I suggest some rest? Good night, and I shall be here in the morning.`); }
}, 15000);

/* confetti for victories */
function confetti() {
  const c = $('confetti'), x = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cols = ['#22d3ee', '#fbbf24', '#34d399', '#f472b6', '#a78bfa'];
  const ps = Array.from({ length: 120 }, () => ({ x: c.width / 2, y: c.height / 3, vx: (Math.random() - .5) * 14, vy: Math.random() * -12 - 3, s: 4 + Math.random() * 5, c: pick(cols), r: Math.random() * 6 }));
  const t0 = performance.now();
  (function f(t) {
    x.clearRect(0, 0, c.width, c.height);
    ps.forEach(p => { p.vy += .35; p.x += p.vx; p.y += p.vy; p.r += .2; x.fillStyle = p.c; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * .6); x.restore(); });
    if (t - t0 < 3000) requestAnimationFrame(f); else x.clearRect(0, 0, c.width, c.height);
  })(t0);
}

add('sys', 'Tap the orb to start a hands-free voice conversation. Headphones work best. Say "stop" any time to interrupt me. Settings > Voice lets you choose a British male voice and preview it.');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
