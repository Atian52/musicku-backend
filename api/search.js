import { getCached, setCached } from './_cache.js';
import {
  extractVideoId,
  fetchVideoDetailsMap,
  rankTrendingItems,
  setCdnCache,
} from './_ranking.js';

const YOUTUBE_KEY = process.env.YOUTUBE_API_KEY;

const RESULT_LIMIT = 25;
const CACHE_SECONDS = 6 * 60 * 60; // 6 jam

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

  const cacheKey = `search:v2:${query}`;
  const cached = getCached(cacheKey);
  if (cached) {
    setCdnCache(res, CACHE_SECONDS);
    return res.status(200).json(cached);
  }

  if (!YOUTUBE_KEY) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('q', query);
    url.searchParams.set('type', 'video');
    url.searchParams.set('videoCategoryId', '10'); // Music category
    url.searchParams.set('videoEmbeddable', 'true');
    url.searchParams.set('regionCode', 'ID');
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

    // Ambil statistik, durasi, dan tanggal rilis (1 unit kuota total)
    // untuk memprioritaskan lagu resmi yang sedang trending/banyak diputar.
    const ids = items.map(extractVideoId).filter(Boolean);
    if (ids.length > 0) {
      try {
        const detailsMap = await fetchVideoDetailsMap(ids, YOUTUBE_KEY);
        if (detailsMap.size > 0) {
          items = rankTrendingItems(items, detailsMap, { query });
        }
      } catch (_) {
        // abaikan: tetap tampilkan hasil relevansi YouTube
      }
    }

    const payload = { ...data, items };

    setCached(cacheKey, payload, CACHE_SECONDS);
    setCdnCache(res, CACHE_SECONDS);

    return res.status(200).json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
