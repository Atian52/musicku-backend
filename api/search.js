import { getCached, setCached } from './_cache.js';

const YOUTUBE_KEY = process.env.YOUTUBE_API_KEY;

const RESULT_LIMIT = 20;
const CACHE_SECONDS = 6 * 60 * 60; // 6 jam

// Cache juga di CDN Vercel (dibagi ke semua instance server), jadi pencarian
// yang sama dari pengguna mana pun tidak memakan kuota YouTube lagi.
function setCdnCache(res) {
  res.setHeader(
    'Cache-Control',
    `public, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=86400`
  );
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const raw = Array.isArray(req.query.q) ? req.query.q[0] : req.query.q;

  if (!raw || raw.trim().length < 2) {
    return res.status(400).json({ error: 'Parameter q minimal 2 karakter' });
  }

  // "Tulus  Hati" dan "tulus hati" dianggap pencarian yang sama.
  const query = raw.trim().toLowerCase().replace(/\s+/g, ' ');

  const cacheKey = `search:${query}`;
  const cached = getCached(cacheKey);
  if (cached) {
    setCdnCache(res);
    return res.status(200).json(cached);
  }

  if (!YOUTUBE_KEY) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('q', `${query} music`);
    url.searchParams.set('type', 'video');
    url.searchParams.set('videoCategoryId', '10'); // Music category
    url.searchParams.set('videoEmbeddable', 'true');
    url.searchParams.set('maxResults', String(RESULT_LIMIT));
    url.searchParams.set('key', YOUTUBE_KEY);

    const response = await fetch(url.toString());
    const data = await response.json();

    if (!response.ok) {
      if (response.status === 403) {
        return res.status(403).json({
          error: 'quota_exceeded',
          message: 'Kuota harian habis. Coba lagi besok sekitar pukul 14:00 WIB.',
        });
      }
      return res.status(response.status).json(data);
    }

    let items = data.items || [];

    // Urutkan dari yang paling banyak ditonton. videos.list hanya 1 unit kuota
    // untuk semua hasil sekaligus (search sendiri 100 unit). Kalau gagal,
    // urutan relevansi dari YouTube dipakai apa adanya.
    const ids = items.map((item) => item.id?.videoId).filter(Boolean);
    if (ids.length > 0) {
      try {
        const statsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
        statsUrl.searchParams.set('part', 'statistics');
        statsUrl.searchParams.set('id', ids.join(','));
        statsUrl.searchParams.set('key', YOUTUBE_KEY);

        const statsResponse = await fetch(statsUrl.toString());
        if (statsResponse.ok) {
          const statsData = await statsResponse.json();
          const views = new Map(
            (statsData.items || []).map((video) => [
              video.id,
              Number(video.statistics?.viewCount) || 0,
            ])
          );
          items = [...items].sort(
            (a, b) =>
              (views.get(b.id?.videoId) || 0) - (views.get(a.id?.videoId) || 0)
          );
        }
      } catch (_) {
        // abaikan: tetap tampilkan hasil tanpa pengurutan populer
      }
    }

    const payload = { ...data, items };

    setCached(cacheKey, payload, CACHE_SECONDS);
    setCdnCache(res);

    return res.status(200).json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
