import { getCached, setCached } from './_cache.js';
import {
  MAX_HOME_SECONDS,
  durationToSeconds,
  extractVideoId,
  fetchVideoDetailsMap,
  isCleanMusicVideo,
  rankTrendingItems,
  setCdnCache,
} from './_ranking.js';

const YOUTUBE_KEY = process.env.YOUTUBE_API_KEY;

const MAX_TRENDING_ITEMS = 20;
const MAX_SECTION_ITEMS = 15;
const CACHE_SECONDS = 2 * 60 * 60; // 2 jam
const RECENT_DAYS = 180;

const TRENDING_ID_TITLE = '🔥 Trending Indonesia';
const TRENDING_GLOBAL_TITLE = '🌍 Top Hits Global';
const TOP_HITS_ID_TITLE = '🎧 Top Hits Indonesia';

// `genre` dipakai aplikasi untuk mencocokkan rak dengan genre yang sering
// diputar pengguna (id harus sama dengan id di listening_history.dart).
const GENRE_SECTIONS = [
  { genre: 'pop', title: '✨ Pop Indonesia', query: 'lagu pop hits indonesia official' },
  { genre: 'indie', title: '🎸 Indie Indonesia', query: 'lagu indie indonesia hits official' },
  { genre: 'galau', title: '💔 Lagu Galau', query: 'lagu galau viral indonesia official' },
  { genre: 'dangdut', title: '💃 Dangdut Koplo', query: 'dangdut koplo trending official' },
];

function deduplicateByTitle(items) {
  const seen = new Set();
  return items.filter((item) => {
    const id = extractVideoId(item);
    const title = (item?.snippet?.title || '')
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, '')
      .trim();
    const key = `${id ? '' : 't:'}${title || id}`;
    if (!id || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Chart musik resmi YouTube per negara (hanya 1 unit kuota per panggilan).
async function fetchTrendingByRegion(regionCode, maxItems) {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet,contentDetails,statistics');
  url.searchParams.set('chart', 'mostPopular');
  url.searchParams.set('regionCode', regionCode);
  url.searchParams.set('videoCategoryId', '10');
  url.searchParams.set('maxResults', '50');
  url.searchParams.set('key', YOUTUBE_KEY);

  const response = await fetch(url.toString());
  if (!response.ok) return [];
  const data = await response.json();

  const filtered = (data.items || []).filter((video) => {
    const seconds = durationToSeconds(video.contentDetails?.duration);
    return isCleanMusicVideo(video, seconds, MAX_HOME_SECONDS);
  });

  const detailsMap = new Map(filtered.map((v) => [v.id, v]));
  const ranked = rankTrendingItems(filtered, detailsMap);
  return deduplicateByTitle(ranked).slice(0, maxItems);
}

// Cari lagu hits/trending (menggunakan videos.list batch 1 unit untuk filter durasi & ranking).
async function searchTrendingHits(query, maxItems = MAX_SECTION_ITEMS) {
  const publishedAfter = new Date(
    Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('q', query);
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoCategoryId', '10');
  url.searchParams.set('videoEmbeddable', 'true');
  url.searchParams.set('order', 'relevance');
  url.searchParams.set('publishedAfter', publishedAfter);
  url.searchParams.set('regionCode', 'ID');
  url.searchParams.set('maxResults', '25');
  url.searchParams.set('key', YOUTUBE_KEY);

  const response = await fetch(url.toString());
  if (!response.ok) return [];
  const data = await response.json();
  const rawItems = data.items || [];

  const ids = rawItems.map(extractVideoId).filter(Boolean);
  const detailsMap = await fetchVideoDetailsMap(ids, YOUTUBE_KEY).catch(
    () => new Map()
  );

  const filtered = rawItems.filter((item) => {
    const details = detailsMap.get(extractVideoId(item));
    if (!details) return true;
    const seconds = durationToSeconds(details.contentDetails?.duration);
    return isCleanMusicVideo(item, seconds, MAX_HOME_SECONDS);
  });

  const ranked = rankTrendingItems(filtered, detailsMap, { query });
  return deduplicateByTitle(ranked).slice(0, maxItems);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cacheKey = 'home:sections:v2';
  const cached = getCached(cacheKey);
  if (cached) {
    setCdnCache(res, CACHE_SECONDS);
    return res.status(200).json(cached);
  }

  if (!YOUTUBE_KEY) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    const [trendingId, trendingGlobal, topHitsId, ...genreItems] =
      await Promise.all([
        fetchTrendingByRegion('ID', MAX_TRENDING_ITEMS).catch(() => []),
        fetchTrendingByRegion('US', 15).catch(() => []),
        searchTrendingHits(
          'lagu hits indonesia terpopuler official audio',
          MAX_TRENDING_ITEMS
        ).catch(() => []),
        ...GENRE_SECTIONS.map((section) =>
          searchTrendingHits(section.query, MAX_SECTION_ITEMS).catch(() => [])
        ),
      ]);

    const trendingItems =
      trendingId.length > 0
        ? trendingId
        : await searchTrendingHits(
            'lagu trending indonesia terbaru official',
            MAX_TRENDING_ITEMS
          ).catch(() => []);

    const sections = [
      { title: TRENDING_ID_TITLE, items: trendingItems },
      ...(topHitsId.length > 0
        ? [{ title: TOP_HITS_ID_TITLE, items: topHitsId }]
        : []),
      ...(trendingGlobal.length > 0
        ? [{ title: TRENDING_GLOBAL_TITLE, items: trendingGlobal }]
        : []),
      ...GENRE_SECTIONS.map((section, i) => ({
        title: section.title,
        genre: section.genre,
        items: genreItems[i],
      })),
    ];

    const payload = { sections };

    if (sections.some((section) => section.items.length > 0)) {
      setCached(cacheKey, payload, CACHE_SECONDS);
      setCdnCache(res, CACHE_SECONDS);
    }

    return res.status(200).json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
