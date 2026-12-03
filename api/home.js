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
const MAX_SECTION_ITEMS = 16;
const CACHE_SECONDS = 4 * 60 * 60; // 4 jam untuk hemat kuota dengan genre lebih banyak

// `genre` dipakai aplikasi untuk mencocokkan rak dengan genre yang sering
// diputar pengguna maupun rak utama gaya YouTube Music.
const GENRE_SECTIONS = [
  { genre: 'pop', title: '✨ Pop Indonesia', query: 'lagu pop hits indonesia official' },
  { genre: 'indie', title: '🎸 Indie Indo', query: 'lagu indie indonesia hits official' },
  { genre: 'galau', title: '💔 Lagu Galau', query: 'lagu galau viral indonesia official' },
  { genre: 'dangdut', title: '💃 Dangdut Koplo', query: 'dangdut koplo trending indonesia official' },
  { genre: 'campursari', title: '🎻 Campursari & Jawa', query: 'lagu campursari jawa hits official' },
  { genre: 'akustik', title: '🪕 Akustik Indo', query: 'lagu akustik santai indonesia official' },
  { genre: 'rock', title: '⚡ Rock Indo', query: 'lagu rock indonesia hits official' },
  { genre: 'melayu', title: '🎤 Pop Melayu', query: 'lagu pop melayu indonesia hits official' },
];

function interleaveUnique(lists, maxItems) {
  const result = [];
  const seen = new Set();
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < maxLen && result.length < maxItems; i++) {
    for (const list of lists) {
      const item = list[i];
      if (!item) continue;
      const id = extractVideoId(item);
      const title = (item?.snippet?.title || '')
        .toLowerCase()
        .replace(/\(.*?\)|\[.*?\]/g, '')
        .trim();
      const key = `${id ? '' : 't:'}${title || id}`;
      if (!id || seen.has(id) || seen.has(key)) continue;
      seen.add(id);
      seen.add(key);
      result.push(item);
      if (result.length >= maxItems) break;
    }
  }
  return result;
}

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
async function fetchTrendingByRegion(
  regionCode,
  maxItems,
  { allowCoverRemix = false } = {}
) {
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
    return isCleanMusicVideo(video, seconds, MAX_HOME_SECONDS, {
      allowCoverRemix,
    });
  });

  const detailsMap = new Map(filtered.map((v) => [v.id, v]));
  const ranked = rankTrendingItems(filtered, detailsMap, { allowCoverRemix });
  return deduplicateByTitle(ranked).slice(0, maxItems);
}

// Cari lagu hits/trending gaya YouTube Music (tanpa membatasi rilisan baru kecuali diminta).
async function searchTrendingHits(
  query,
  maxItems = MAX_SECTION_ITEMS,
  { recentDays = null, allowCoverRemix = false } = {}
) {
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('q', query);
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoCategoryId', '10');
  url.searchParams.set('videoEmbeddable', 'true');
  url.searchParams.set('order', 'relevance');
  if (recentDays != null) {
    const publishedAfter = new Date(
      Date.now() - recentDays * 24 * 60 * 60 * 1000
    ).toISOString();
    url.searchParams.set('publishedAfter', publishedAfter);
  }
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
    return isCleanMusicVideo(item, seconds, MAX_HOME_SECONDS, {
      allowCoverRemix,
    });
  });

  const ranked = rankTrendingItems(filtered, detailsMap, {
    query,
    allowCoverRemix,
  });
  return deduplicateByTitle(ranked).slice(0, maxItems);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cacheKey = 'home:sections:v4';
  const cached = getCached(cacheKey);
  if (cached) {
    setCdnCache(res, CACHE_SECONDS);
    return res.status(200).json(cached);
  }

  if (!YOUTUBE_KEY) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    const [
      trendingChartId,
      trendingGlobal,
      ytmTrendingSearch,
      mixLaguSearch,
      coverRemixItems,
      ...genreItems
    ] = await Promise.all([
      fetchTrendingByRegion('ID', MAX_TRENDING_ITEMS, {
        allowCoverRemix: true,
      }).catch(() => []),
      fetchTrendingByRegion('US', 12).catch(() => []),
      searchTrendingHits(
        'lagu viral trending youtube music indonesia dj remix pop',
        MAX_TRENDING_ITEMS,
        { recentDays: 365, allowCoverRemix: true }
      ).catch(() => []),
      searchTrendingHits(
        'lagu hits populer indonesia barat sheila on 7 tulus bernadya',
        MAX_SECTION_ITEMS
      ).catch(() => []),
      searchTrendingHits(
        'lagu cover reggae dj remix viral indonesia',
        MAX_SECTION_ITEMS,
        { allowCoverRemix: true }
      ).catch(() => []),
      ...GENRE_SECTIONS.map((section) =>
        searchTrendingHits(section.query, MAX_SECTION_ITEMS).catch(() => [])
      ),
    ]);

    const ytmTrending = interleaveUnique(
      [trendingChartId, ytmTrendingSearch],
      MAX_TRENDING_ITEMS
    );
    const mixLagu = interleaveUnique(
      [mixLaguSearch, genreItems[0] || [], trendingGlobal],
      MAX_SECTION_ITEMS
    );

    const sections = [
      ...(mixLagu.length > 0
        ? [{ title: '🎶 Mix lagu', genre: 'mix_lagu', items: mixLagu }]
        : []),
      ...(ytmTrending.length > 0
        ? [
            {
              title: '🔥 Lagu trending untuk kamu',
              genre: 'ytm_trending',
              items: ytmTrending,
            },
          ]
        : []),
      ...(coverRemixItems.length > 0
        ? [
            {
              title: '🎧 Cover dan remix',
              genre: 'cover_remix',
              items: coverRemixItems,
            },
          ]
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
