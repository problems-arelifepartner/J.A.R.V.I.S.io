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

const DEF = { name: '', wake: '07:00', bed: '23:00', voice: '', rate: 1.02, interrupt: true, wakeWord: false, voiceOut: true, dev: false, auto: false };
const S = { ...DEF, ...lsGet('jv_settings', {}) };
const ST = { lastSeen: 0, wins: [], firedWake: '', firedBed: '', ...lsGet('jv_state', {}) };
const saveS = () => lsSet('jv_settings', S);
const saveST = () => lsSet('jv_state', ST);

/* ---------- runtime state ---------- */
let history = [], busy = false, speaking = false, convo = false, audioUnlocked = false;
let rec = null, turnId = 0, ctl = null, lastActive = 0, endAfterSpeech = false;
const SESSION_START = Date.now();

/* ---------- UI helpers ---------- */
function add(cls, text) {
  const d = document.createElement('div'); d.className = 'msg ' + cls; d.textContent = text;
  log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
}
function setState(s, label) { orb.className = 'orb ' + (s || ''); statusEl.textContent = label; }
function idleState() {
  if (busy) return setState('thinking', 'Thinking…');
  if (speaking) return setState('speaking', 'Speaking');
  if (convo) return setState('listening', 'Listening…');
  setState('', 'Tap the orb to talk');
}

/* ---------- settings panel ---------- */
const MAP = { name: 'name', wakeTime: 'wake', bedTime: 'bed', rate: 'rate', interrupt: 'interrupt', wakeWord: 'wakeWord', voiceOut: 'voiceOut', devOn: 'dev', auto: 'auto' };
for (const [id, key] of Object.entries(MAP)) {
  const el = $(id); if (el.type === 'checkbox') el.checked = !!S[key]; else el.value = S[key];
  el.addEventListener('change', () => { S[key] = el.type === 'checkbox' ? el.checked : (el.type === 'range' ? parseFloat(el.value) : el.value.trim()); saveS();
    if (id === 'devOn') add('sys', el.checked ? 'Device control on. Actions still need your tap unless Auto-run is on.' : 'Device control off.'); });
}
$('gear').addEventListener('click', () => { const s = $('settings'); s.hidden = !s.hidden; $('gear').setAttribute('aria-expanded', String(!s.hidden)); });

/* ---------- time helpers & context for the AI ---------- */
const partOfDay = h => h >= 5 && h < 12 ? 'morning' : h < 17 && h >= 12 ? 'afternoon' : h >= 17 && h < 21 ? 'evening' : 'night';
const nm = () => S.name || 'there';
const pick = a => a[Math.floor(Math.random() * a.length)];
function awayText(ms) {
  const m = Math.round(ms / 60000); if (m < 60) return m + ' minutes';
  const h = Math.round(m / 60); if (h < 36) return h + ' hours';
  return Math.round(h / 24) + ' days';
}
function ctxString() {
  const d = new Date(), away = ST.lastSeen ? awayText(Date.now() - ST.lastSeen) : 'first visit';
  const recent = ST.wins.slice(-3).map(w => w.t).join('; ');
  return `Local time ${d.toLocaleString()} (${partOfDay(d.getHours())}). User name: ${S.name || 'unknown (ask once what to call them, then call set_user_name)'}. ` +
    `Time since last visit: ${away}. Wins logged: ${ST.wins.length}${recent ? ' (recent: ' + recent + ')' : ''}. Wake-up time ${S.wake}, bedtime ${S.bed}.`;
}

/* =========================================================
   Voice OUT: sentence queue, human-ish voice, interruptible
   ========================================================= */
const synth = window.speechSynthesis;
let ttsQueue = [], ttsActive = false, ttsGen = 0, spokenWords = new Set(), idleCbs = [], echoTimer = null;

function populateVoices() {
  if (!synth) return;
  const vs = synth.getVoices().filter(v => /^en/i.test(v.lang) || v.lang.toLowerCase().startsWith((navigator.language || 'en').slice(0, 2)));
  const sel = $('voiceSel'); sel.innerHTML = '';
  const auto = new Option('Automatic (best available)', ''); sel.add(auto);
  vs.forEach(v => sel.add(new Option(v.name + ' (' + v.lang + ')', v.name)));
  sel.value = S.voice || '';
}
if (synth) { synth.onvoiceschanged = populateVoices; populateVoices(); }
$('voiceSel').addEventListener('change', e => { S.voice = e.target.value; saveS(); });

function bestVoice() {
  if (!synth) return null;
  const vs = synth.getVoices(), lang = (navigator.language || 'en-US').slice(0, 2).toLowerCase();
  return vs.find(v => v.name === S.voice)
    || vs.find(v => v.lang.toLowerCase().startsWith(lang) && /natural|neural|online|premium|enhanced/i.test(v.name))
    || vs.find(v => /^en/i.test(v.lang) && /natural|neural|online|premium|enhanced/i.test(v.name))
    || vs.find(v => /google uk english male|daniel|aaron|ravi|alex|samantha|google us english/i.test(v.name))
    || vs.find(v => v.lang.toLowerCase().startsWith(lang))
    || vs.find(v => /^en/i.test(v.lang)) || null;
}
const cleanForSpeech = t => t.replace(/https?:\/\/\S+/g, 'the link').replace(/[*_`#>~]/g, '').replace(/\s+/g, ' ').trim();

function speakChunk(raw) {
  const t = cleanForSpeech(raw);
  if (!t || !S.voiceOut || !synth) return;
  t.toLowerCase().split(/\s+/).forEach(w => spokenWords.add(w.replace(/[^\p{L}\p{N}]/gu, '')));
  ttsQueue.push(t); pump();
}
function pump() {
  if (ttsActive) return;
  const t = ttsQueue.shift();
  if (!t) {
    speaking = false; clearTimeout(echoTimer); echoTimer = setTimeout(() => spokenWords.clear(), 2000);
    idleState(); const cbs = idleCbs; idleCbs = []; cbs.forEach(f => f()); return;
  }
  const gen = ttsGen, u = new SpeechSynthesisUtterance(t), v = bestVoice();
  if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = S.rate; u.pitch = 1;
  ttsActive = true; speaking = true; setState('speaking', 'Speaking');
  const done = () => { if (gen !== ttsGen) return; ttsActive = false; pump(); };
  u.onend = done; u.onerror = done;
  synth.speak(u);
}
function cancelSpeech() {
  ttsGen++; ttsQueue = []; ttsActive = false; speaking = false; idleCbs = [];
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

const tools = [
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
    run: ({ seconds, label }) => { need(); setTimeout(() => { say('Hey ' + nm() + ', your ' + (label || 'timer') + ' is up.'); if (navigator.vibrate) navigator.vibrate([300, 150, 300]); }, seconds * 1000); return 'Timer set for ' + seconds + ' seconds'; } },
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
async function streamTurn(messages, signal, onText) {
  const r = await fetch('/api/chat', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-passcode': localStorage.getItem('jv_pass') || '' },
    body: JSON.stringify({ messages, tools: toolSchemas, deviceOn: S.dev, context: ctxString(), stream: true })
  });
  if (r.status === 401) {
    const p = prompt('Enter the access passcode');
    if (p) { localStorage.setItem('jv_pass', p); return streamTurn(messages, signal, onText); }
    throw new Error('Passcode required');
  }
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d.error && (d.error.message || d.error)) || r.statusText); }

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
        blocks[ev.index] = c.type === 'tool_use' ? { type: 'tool_use', id: c.id, name: c.name, input: {}, _j: '' } : { type: 'text', text: '' };
      } else if (ev.type === 'content_block_delta') {
        const b = blocks[ev.index]; if (!b) continue;
        if (ev.delta.type === 'text_delta') { b.text += ev.delta.text; onText(ev.delta.text); }
        else if (ev.delta.type === 'input_json_delta') b._j += ev.delta.partial_json;
      } else if (ev.type === 'content_block_stop') {
        const b = blocks[ev.index];
        if (b && b.type === 'tool_use') { try { b.input = b._j ? JSON.parse(b._j) : {}; } catch (e) { b.input = {}; } delete b._j; }
      } else if (ev.type === 'message_delta') stop = ev.delta.stop_reason;
      else if (ev.type === 'error') throw new Error((ev.error && ev.error.message) || 'Stream error');
    }
  }
  return { blocks: blocks.filter(b => b && (b.type !== 'text' || b.text)), stop_reason: stop };
}

function abortTurn() { turnId++; if (ctl) ctl.abort(); busy = false; }

async function ask(text) {
  text = text.trim(); if (!text) return;
  audioUnlocked = true; cancelSpeech(); abortTurn();
  const my = turnId; ctl = new AbortController(); busy = true; lastActive = Date.now();
  add('you', text); txt.value = ''; idleState();
  history.push({ role: 'user', content: text });
  const turn = history.slice(-16).map(m => ({ ...m })); while (turn.length && turn[0].role !== 'user') turn.shift();
  const bubble = add('', '…'); let shown = ''; const split = makeSplitter(speakChunk);
  try {
    for (let n = 0; n < 6; n++) {
      const res = await streamTurn(turn, ctl.signal, d => { if (my !== turnId) return; shown += d; bubble.textContent = shown; log.scrollTop = log.scrollHeight; split.push(d); });
      if (my !== turnId) return;
      split.flush();
      const uses = res.blocks.filter(b => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) break;
      turn.push({ role: 'assistant', content: res.blocks });
      const results = [];
      for (const u of uses) {
        const tool = tools.find(t => t.name === u.name);
        try { results.push({ type: 'tool_result', tool_use_id: u.id, content: String(await tool.run(u.input || {})) }); }
        catch (e) { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: ' + e.message, is_error: true }); }
      }
      turn.push({ role: 'user', content: results }); shown += ' ';
    }
    if (my !== turnId) return;
    if (!shown.trim()) { shown = 'Done.'; bubble.textContent = shown; speakChunk(shown); }
    history.push({ role: 'assistant', content: shown.trim() });
  } catch (e) {
    if (e.name === 'AbortError' || my !== turnId) return;
    bubble.textContent = 'Sorry, I hit a snag: ' + (e.message || e); history.pop();
    speakChunk('Sorry, I ran into a problem. Could you say that again?');
  }
  if (my === turnId) {
    busy = false; lastActive = Date.now(); idleState();
    if (endAfterSpeech) { endAfterSpeech = false; whenSpeechIdle(stopConvo); }
  }
}

/* =========================================================
   Voice IN: continuous listening with interruption
   ========================================================= */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);
const isEcho = t => { const w = norm(t); if (!w.length) return true; return w.filter(x => spokenWords.has(x)).length / w.length >= 0.8; };
const STOP_RE = /^(stop|quiet|enough|cancel|shush|hold on|wait)\b/i;

function heard(t, final) {
  t = t.trim(); if (!t) return;
  if (speaking) {
    if (isEcho(t)) return;
    if (STOP_RE.test(t)) { cancelSpeech(); abortTurn(); idleState(); return; }
    if (S.interrupt && norm(t).length >= 2) { cancelSpeech(); abortTurn(); } else return;
  }
  if (!final) { txt.value = t; return; }
  txt.value = '';
  if (S.wakeWord && Date.now() - lastActive > 25000) {
    const m = t.match(/\b(?:jarvis|service|jar vis)\b[,\s]*(.*)/i);
    if (!m) return; t = m[1].trim();
    if (!t) { say('Yes, ' + nm() + '?'); return; }
  }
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
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { convo = false; add('sys', 'Microphone permission was denied. Allow it in your browser settings and tap the orb again.'); idleState(); }
  };
  rec.onend = () => { if (convo) setTimeout(() => { try { rec.start(); } catch (e) {} }, 250); };
  try { rec.start(); return true; } catch (e) { return false; }
}
function startConvo() {
  audioUnlocked = true;
  if (synth) { synth.cancel(); const w = new SpeechSynthesisUtterance(' '); w.volume = 0; synth.speak(w); } // unlock speech on mobile
  convo = true; if (!startRec()) { convo = false; return; }
  idleState(); greet('start');
}
function stopConvo() {
  convo = false; try { rec && rec.stop(); } catch (e) {} cancelSpeech(); abortTurn(); idleState();
}
orb.addEventListener('click', () => convo ? stopConvo() : startConvo());
$('send').addEventListener('click', () => ask(txt.value));
txt.addEventListener('keydown', e => { if (e.key === 'Enter') ask(txt.value); });

/* =========================================================
   Human moments: greetings, welcome back, wins, reminders
   ========================================================= */
function partGreeting(p) {
  const n = nm();
  return pick({
    morning: [`Good morning, ${n}! Hope you slept well. What's on the agenda today?`, `Morning, ${n}! Ready to make today a good one?`],
    afternoon: [`Good afternoon, ${n}. How's the day treating you?`, `Hey ${n}, good afternoon! What can I do for you?`],
    evening: [`Good evening, ${n}. How was your day?`, `Evening, ${n}! Hope the day went well. What do you need?`],
    night: [`Still up, ${n}? I'm right here whenever you need me.`, `Burning the midnight oil, ${n}? I'm all ears.`]
  }[p]);
}
function greet(kind) {
  const now = new Date(), p = partOfDay(now.getHours()), away = ST.lastSeen ? Date.now() - ST.lastSeen : 0;
  let t;
  if (!S.name && !ST.lastSeen) t = "Hello! I'm Jarvis, your voice copilot. I can chat, answer questions, and open things on your phone. What should I call you?";
  else if (kind === 'return') t = pick([`Welcome back, ${nm()}!`, `Hey ${nm()}, good to have you back.`, `Oh, you're back! Where were we, ${nm()}?`]);
  else {
    t = (away > 3 * 3600e3 ? pick([`Welcome back, ${nm()}. It's been ${awayText(away)}. `, `Good to see you again, ${nm()}. `]) : '') + partGreeting(p);
    const w = ST.wins[ST.wins.length - 1];
    if (w && Date.now() - w.ts < 3 * 86400e3 && away > 3600e3) t += ` And congratulations again on ${w.t}!`;
  }
  say(t); ST.lastSeen = Date.now(); saveST();
}

$('chips') && [['🏆 I won!', 'I just won something big!'], ['Good morning', 'Good morning Jarvis'], ['Goodnight', 'Goodnight Jarvis'], ['What time is it?', 'What time is it?'], ['Open YouTube', 'Open YouTube']].forEach(([l, q]) => {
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
  if (S.wake && hm === S.wake && ST.firedWake !== day) { ST.firedWake = day; saveST(); say(`Good morning, ${nm()}! It's ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Rise and shine, today's going to be a good one.`); }
  else if (S.bed && hm === S.bed && ST.firedBed !== day) { ST.firedBed = day; saveST(); say(`It's getting late, ${nm()}. Time to wind down. Good night, sleep well, and I'll be here in the morning.`); }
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

add('sys', 'Tap the orb to start a hands-free voice conversation. Headphones work best. Say "stop" any time to interrupt me.');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
