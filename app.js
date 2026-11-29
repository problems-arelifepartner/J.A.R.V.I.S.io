'use strict';
const $ = id => document.getElementById(id);
const log = $('log'), orb = $('orb'), statusEl = $('status'), txt = $('txt');
let history = [], busy = false, speaking = false, rec = null, listening = false, wantListen = false;
const enc = encodeURIComponent;

/* ---------- UI helpers ---------- */
function add(cls, text) {
  const d = document.createElement('div');
  d.className = 'msg ' + cls; d.textContent = text;
  log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
}
function setState(s, label) { orb.className = 'orb ' + (s || ''); statusEl.textContent = label || 'Standing by'; }

/* ---------- Device actions ---------- */
const APPS = {
  whatsapp: 'whatsapp://send', youtube: 'https://www.youtube.com/', instagram: 'instagram://app',
  facebook: 'fb://feed', twitter: 'twitter://timeline', x: 'twitter://timeline', telegram: 'tg://',
  spotify: 'spotify://', gmail: 'googlegmail://', maps: 'https://maps.google.com/',
  'google maps': 'https://maps.google.com/',
  camera: 'intent://#Intent;action=android.media.action.IMAGE_CAPTURE;end',
  settings: 'intent://#Intent;action=android.settings.SETTINGS;end',
  phone: 'tel:', dialer: 'tel:', messages: 'sms:', sms: 'sms:', email: 'mailto:', mail: 'mailto:',
  calendar: 'https://calendar.google.com/', drive: 'https://drive.google.com/',
  chrome: 'https://www.google.com/', netflix: 'https://www.netflix.com/',
  linkedin: 'https://www.linkedin.com/', amazon: 'https://www.amazon.in/',
  snapchat: 'snapchat://', discord: 'discord://', zoom: 'zoomus://', skype: 'skype:'
};

function openUrl(url, label) {
  const row = document.createElement('div'); row.className = 'act';
  const span = document.createElement('span'); span.textContent = label;
  const a = document.createElement('a'); a.textContent = 'Open'; a.href = url;
  if (/^https?:/.test(url)) { a.target = '_blank'; a.rel = 'noopener'; }
  row.append(span, a); log.appendChild(row); log.scrollTop = log.scrollHeight;
  a.addEventListener('click', () => { row.classList.add('done'); a.remove(); });
  if ($('auto').checked) { try { a.click(); } catch (e) {} }
  return $('auto').checked
    ? 'Launched "' + label + '" (if the browser blocked it, an Open button is on screen).'
    : 'Prepared "' + label + '". The user must tap the Open button on screen to confirm.';
}
function need() { if (!$('devOn').checked) throw new Error('Device control is switched off. Ask the user to turn on the Device control toggle.'); }

const tools = [
  { name: 'open_app', description: 'Open an app or website on the phone by name (WhatsApp, YouTube, Spotify, Camera, Settings, Gmail, Maps...) or a URL.',
    props: { app: { type: 'string' } }, req: ['app'],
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
    run: ({ seconds, label }) => { need(); setTimeout(() => { const m = 'Sir, your ' + (label || 'timer') + ' is up.'; add('', m); speak(m); if (navigator.vibrate) navigator.vibrate([300, 150, 300]); }, seconds * 1000); return 'Timer set for ' + seconds + ' seconds'; } },
  { name: 'get_time', description: 'Get the current local date and time.', props: {}, req: [], run: () => new Date().toLocaleString() }
];
const toolSchemas = tools.map(t => ({ name: t.name, description: t.description, input_schema: { type: 'object', properties: t.props, required: t.req } }));

/* ---------- AI (via your own backend at /api/chat) ---------- */
async function callApi(messages) {
  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-passcode': localStorage.getItem('jv_pass') || '' },
    body: JSON.stringify({ messages, tools: toolSchemas, deviceOn: $('devOn').checked })
  });
  if (r.status === 401) {
    const p = prompt('Enter the access passcode');
    if (p) { localStorage.setItem('jv_pass', p); return callApi(messages); }
    throw new Error('Passcode required');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && (data.error.message || data.error)) || r.statusText);
  return data;
}

async function ask(text) {
  if (busy || !text.trim()) return;
  busy = true; add('you', text); txt.value = ''; setState('thinking', 'Processing');
  history.push({ role: 'user', content: text });
  const turn = history.slice(-16).map(m => ({ ...m }));
  let out = '';
  try {
    for (let i = 0; i < 6; i++) {
      const data = await callApi(turn);
      const blocks = data.content || [];
      out = blocks.filter(b => b.type === 'text').map(b => b.text).join(' ').trim() || out;
      const uses = blocks.filter(b => b.type === 'tool_use');
      if (data.stop_reason !== 'tool_use' || !uses.length) break;
      turn.push({ role: 'assistant', content: blocks });
      const results = [];
      for (const u of uses) {
        const tool = tools.find(t => t.name === u.name);
        try { results.push({ type: 'tool_result', tool_use_id: u.id, content: String(await tool.run(u.input || {})) }); }
        catch (e) { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: ' + e.message, is_error: true }); }
      }
      turn.push({ role: 'user', content: results });
    }
    out = out || 'Done.';
    add('', out); history.push({ role: 'assistant', content: out });
    busy = false; await speak(out);
  } catch (e) {
    add('sys', 'Fault: ' + (e.message || e)); history.pop();
  }
  busy = false; setState(listening ? 'listening' : '', listening ? 'Listening' : 'Standing by');
}

/* ---------- Voice out ---------- */
function speak(t) {
  return new Promise(res => {
    if (!$('voiceOut').checked || !window.speechSynthesis) return res();
    const u = new SpeechSynthesisUtterance(t.replace(/[*_`#>]/g, '').replace(/https?:\/\/\S+/g, 'link'));
    const vs = speechSynthesis.getVoices();
    u.voice = vs.find(v => /en-(GB|IN)/.test(v.lang) && /male|daniel|ravi/i.test(v.name)) || vs.find(v => /^en/.test(v.lang)) || null;
    u.rate = 1; u.pitch = .9; speaking = true; setState('speaking', 'Speaking');
    const end = () => { speaking = false; res(); }; u.onend = end; u.onerror = end;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  });
}

/* ---------- Voice in ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function handleHeard(t) {
  t = t.trim(); if (!t) return;
  if ($('wake').checked) {
    const m = t.match(/\b(?:jarvis|service)\b[,\s]*(.*)/i);
    if (!m) return; t = m[1].trim();
    if (!t) { speak('Yes?'); return; }
  }
  ask(t);
}
function startRec() {
  if (!SR) { add('sys', 'Voice input is not supported in this browser. Use Chrome or Edge, or type.'); return; }
  rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = $('wake').checked;
  rec.onresult = e => {
    let fin = '', interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) (e.results[i].isFinal ? (fin += e.results[i][0].transcript) : (interim += e.results[i][0].transcript));
    if (speaking || busy) return;
    if (interim) txt.value = interim;
    if (fin) { txt.value = ''; handleHeard(fin); }
  };
  rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wantListen = false; add('sys', 'Microphone permission denied. Allow it in your browser settings.'); } };
  rec.onend = () => {
    if (wantListen) setTimeout(() => { try { rec.start(); } catch (e) {} }, 300);
    else { listening = false; $('mic').classList.remove('on'); if (!busy && !speaking) setState('', 'Standing by'); }
  };
  try { rec.start(); listening = true; wantListen = true; $('mic').classList.add('on'); setState('listening', 'Listening'); } catch (e) {}
}
function stopRec() { wantListen = false; try { rec && rec.stop(); } catch (e) {} listening = false; $('mic').classList.remove('on'); setState('', 'Standing by'); }

$('mic').addEventListener('click', () => { if (window.speechSynthesis) speechSynthesis.cancel(); listening ? stopRec() : startRec(); });
$('wake').addEventListener('change', () => { if (listening) { stopRec(); setTimeout(startRec, 300); } else if ($('wake').checked) startRec(); });
$('send').addEventListener('click', () => ask(txt.value));
txt.addEventListener('keydown', e => { if (e.key === 'Enter') ask(txt.value); });
$('devOn').addEventListener('change', e => add('sys', e.target.checked ? 'Device control enabled. Actions still need your tap unless Auto-run is on.' : 'Device control disabled.'));

['Open YouTube', "What's the time?", 'Navigate to the nearest airport', 'Set a 2 minute timer', 'Battery status', 'Tell me a joke']
  .forEach(c => { const b = document.createElement('button'); b.textContent = c; b.onclick = () => ask(c); $('chips').appendChild(b); });

add('sys', 'Good day. Tap the mic and speak, or type. Turn on "Device control" to let me open apps and perform phone actions.');
if (window.speechSynthesis) speechSynthesis.getVoices();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
