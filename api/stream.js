import ytdl from '@distube/ytdl-core';
import { getCached, setCached } from './_cache.js';

const VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;

// Parse isi cookies.txt format Netscape (hasil ekspor extension browser)
function parseNetscapeCookies(text) {
  const cookies = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^#HttpOnly_/, '');
    if (!line.trim() || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const [domain, , path, secure, expires, name, value] = parts;
    cookies.push({
      domain,
      path,
      secure: secure.toUpperCase() === 'TRUE',
      expirationDate: Number(expires) || undefined,
      name,
      value,
    });
  }
  return cookies;
}

let agent = null;
function getAgent() {
  if (agent !== null) return agent;
  const raw = process.env.YOUTUBE_COOKIES;
  if (!raw) {
    agent = undefined;
    return agent;
  }
  const cookies = parseNetscapeCookies(raw);
  agent = cookies.length > 0 ? ytdl.createAgent(cookies) : undefined;
  return agent;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { id } = req.query;

  if (!id || !VIDEO_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'Parameter id tidak valid' });
  }

  const cacheKey = `stream:${id}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return res.status(200).json(cached);
  }

  try {
    const info = await ytdl.getInfo(
      `https://www.youtube.com/watch?v=${id}`,
      { agent: getAgent() }
    );
    const format = ytdl.chooseFormat(info.formats, {
      quality: 'highestaudio',
      filter: 'audioonly',
    });

    if (!format || !format.url) {
      return res.status(404).json({ error: 'Stream audio tidak ditemukan' });
    }

    const result = {
      videoId: id,
      url: format.url,
      mimeType: format.mimeType,
      bitrate: format.audioBitrate,
    };

    // URL stream YouTube hanya berlaku beberapa jam, jadi cache 30 menit saja
    setCached(cacheKey, result, 1800);

    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      error: 'Gagal mengambil stream',
      message: String(err?.message || err),
    });
  }
}
