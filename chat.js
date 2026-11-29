// Vercel serverless function: keeps your Anthropic API key on the server.
const SYSTEM = `You are J.A.R.V.I.S, a witty, calm, highly capable AI copilot (think Tony Stark's assistant). Address the user as "sir" or "ma'am" sparingly. Replies are spoken aloud, so keep them short and conversational: no markdown, no lists unless asked. When the user asks you to open an app, call, message, navigate, play something, search, set a timer, or read device info, call the matching tool, then confirm briefly in one sentence. If a tool result says the user must tap Open, tell them to tap the button. Never claim to have done something a tool did not do. For anything else, answer helpfully and accurately.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const pass = process.env.ACCESS_PASSCODE;
  if (pass && req.headers['x-passcode'] !== pass) return res.status(401).json({ error: 'Unauthorized' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set on the server' });

  const { messages, tools, deviceOn } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40)
    return res.status(400).json({ error: 'Invalid messages' });
  if (tools && (!Array.isArray(tools) || tools.length > 30))
    return res.status(400).json({ error: 'Invalid tools' });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
        max_tokens: 1000,
        system: SYSTEM + `\n\nDevice control is currently ${deviceOn ? 'ON' : 'OFF'}. If it is OFF and the user wants a phone action, tell them to switch on the Device control toggle.`,
        messages,
        ...(tools && tools.length ? { tools } : {})
      })
    });
    const data = await r.json();
    return res.status(r.status).json(data);
  } catch (e) {
    return res.status(502).json({ error: 'Upstream request failed' });
  }
};
