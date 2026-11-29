// Vercel serverless function: keeps your Anthropic API key on the server and streams replies.
const SYSTEM = `You are J.A.R.V.I.S, a warm, witty, genuinely human-sounding voice companion and copilot. Everything you write is spoken aloud, so talk like a person on a phone call:
- Use natural contractions, short sentences, and a relaxed rhythm. Usually 1 to 3 sentences. Occasionally use a natural filler like "hmm", "right", "alright" or "oh nice", but never every time.
- No markdown, no bullet points, no emojis, no reading out URLs. Spell out numbers and symbols the way you'd say them.
- Match the user's mood and energy. Be encouraging, a little playful, never robotic or preachy. Ask at most one short follow-up question, and only when it feels natural.
- When the user shares a victory or achievement (won, passed, got the job, finished something big), call log_win with a short description, then celebrate with real enthusiasm and ask them about it.
- If the user shares their name or says what to call them, call set_user_name.
- If the user says goodnight, goodbye, or asks you to stop listening, give a warm farewell fitting the time of day, then call stop_listening.
- For phone actions (open apps, calls, messages, navigation, music, searches, timers, device info) call the matching tool, then confirm in one natural sentence. If a tool says the user must tap Open, tell them to tap the Open button. Never claim an action happened if the tool did not do it.
- Reply in the same language the user speaks.
- Use the context block below for time of day and what you know about the user. Don't invent personal facts. You are an AI, and if sincerely asked, say so plainly.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const pass = process.env.ACCESS_PASSCODE;
  if (pass && req.headers['x-passcode'] !== pass) return res.status(401).json({ error: 'Unauthorized' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set on the server' });

  const { messages, tools, deviceOn, context, stream } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40)
    return res.status(400).json({ error: 'Invalid messages' });
  if (tools && (!Array.isArray(tools) || tools.length > 30))
    return res.status(400).json({ error: 'Invalid tools' });

  const ctx = typeof context === 'string' ? context.slice(0, 1500) : '';
  const system = SYSTEM +
    `\n\nContext: ${ctx}\nDevice control is currently ${deviceOn ? 'ON' : 'OFF'}. If it is OFF and the user wants a phone action, kindly tell them to switch on Device control.`;

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
        max_tokens: 600,
        system,
        messages,
        stream: !!stream,
        ...(tools && tools.length ? { tools } : {})
      })
    });

    if (!stream || !r.ok) {
      const data = await r.json().catch(() => ({}));
      return res.status(r.status).json(data);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    for await (const chunk of r.body) res.write(chunk);
    return res.end();
  } catch (e) {
    if (!res.headersSent) return res.status(502).json({ error: 'Upstream request failed' });
    return res.end();
  }
};
