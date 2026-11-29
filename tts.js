// Optional studio-quality voice. GET reports whether it's configured; POST { text } returns MP3 audio.
// Configure ONE of:
//   OPENAI_API_KEY  (uses gpt-4o-mini-tts, which follows spoken-style instructions)
//   ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID  (pick a stock British male voice from the ElevenLabs voice library)
const STYLE = 'Voice: a refined, calm British male AI butler. Standard British accent (Received Pronunciation), smooth low baritone, ' +
  'articulate and precise. Pace: measured and unhurried. Tone: warm and composed with dry, understated wit, never theatrical. ' +
  'Pronounce names and technical terms carefully. For good news, sound genuinely pleased while staying dignified.';

module.exports = async (req, res) => {
  const pass = process.env.ACCESS_PASSCODE;
  if (pass && req.headers['x-passcode'] !== pass) return res.status(401).json({ error: 'Unauthorized' });

  const openai = process.env.OPENAI_API_KEY;
  const xi = process.env.ELEVENLABS_API_KEY, xiVoice = process.env.ELEVENLABS_VOICE_ID;
  const provider = openai ? 'openai' : (xi && xiVoice ? 'elevenlabs' : 'none');

  if (req.method === 'GET') return res.status(200).json({ enabled: provider !== 'none', provider });
  if (req.method !== 'POST') return res.status(405).json({ error: 'GET or POST only' });
  if (provider === 'none') return res.status(404).json({ error: 'No studio voice configured' });

  const text = String((req.body || {}).text || '').slice(0, 700);
  if (!text.trim()) return res.status(400).json({ error: 'No text' });

  try {
    const r = provider === 'openai'
      ? await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + openai, 'content-type': 'application/json' },
          body: JSON.stringify({ model: process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts', voice: process.env.OPENAI_TTS_VOICE || 'ash',
            input: text, instructions: STYLE, response_format: 'mp3' })
        })
      : await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(xiVoice)}/stream?output_format=mp3_44100_64`, {
          method: 'POST',
          headers: { 'xi-api-key': xi, 'content-type': 'application/json' },
          body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5',
            voice_settings: { stability: 0.55, similarity_boost: 0.75 } })
        });
    if (!r.ok) return res.status(502).json({ error: 'Voice provider error' });
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
    for await (const c of r.body) res.write(c);
    return res.end();
  } catch (e) {
    if (!res.headersSent) return res.status(502).json({ error: 'Voice request failed' });
    return res.end();
  }
};
