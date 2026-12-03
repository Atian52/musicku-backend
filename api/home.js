import { getCached, setCached } from './_cache.js';

const YOUTUBE_KEY = process.env.YOUTUBE_API_KEY;

// Beranda ala YT Music: rak ringkas (maks 10 lagu) berisi lagu pendek (1-4 menit).
const MAX_ITEMS = 10;
const MIN_SECONDS = 60;
const MAX_SECONDS = 240;
const POPULAR_DAYS = 30;

const TRENDING_TITLE = '🔥 Lagi Ramai Sekarang';

// `genre` dipakai aplikasi untuk mencocokkan rak dengan genre yang sering
// diputar pengguna (id harus sama dengan id di listening_history.dart).
const GENRE_SECTIONS = [
  { genre: 'pop', title: '✨ Pop Indonesia', query: 'lagu pop indonesia' },
  { genre: 'dangdut', title: '💃 Dangdut Koplo', query: 'dangdut koplo' },
  { genre: 'indie', title: '🎸 Indie Indonesia', query: 'lagu indie indonesia' },
  { genre: 'galau', title: '💔 Lagu Galau', query: 'lagu galau indonesia' },
];

// "PT3M45S" -> 225. Format lain (live "P0D", video > 24 jam) dianggap tidak valid.
function durationToSeconds(iso = '') {
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return Infinity;
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

// Lagu yang benar-benar sedang populer di YouTube Indonesia (kategori Musik).
// videos.list hanya memakan 1 unit kuota, jauh lebih murah dari search (100 unit).
async function fetchTrending() {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('chart', 'mostPopular');
  url.searchParams.set('regionCode', 'ID');
  url.searchParams.set('videoCategoryId', '10');
  url.searchParams.set('maxResults', '50');
  url.searchParams.set('key', YOUTUBE_KEY);

  const response = await fetch(url.toString());
  const data = await response.json();

  return (data.items || [])
    .filter((video) => {
      const seconds = durationToSeconds(video.contentDetails?.duration);
      return seconds >= MIN_SECONDS && seconds <= MAX_SECONDS;
    })
    .slice(0, MAX_ITEMS);
}

// Lagu pendek (< 4 menit) paling banyak ditonton dalam 30 hari terakhir.
async function searchPopular(query) {
  const publishedAfter = new Date(
    Date.now() - POPULAR_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('q', `${query} music`);
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoCategoryId', '10');
  url.searchParams.set('videoEmbeddable', 'true');
  url.searchParams.set('videoDuration', 'short');
  url.searchParams.set('order', 'viewCount');
  url.searchParams.set('publishedAfter', publishedAfter);
  url.searchParams.set('regionCode', 'ID');
  url.searchParams.set('maxResults', String(MAX_ITEMS));
  url.searchParams.set('key', YOUTUBE_KEY);

  const response = await fetch(url.toString());
  const data = await response.json();
  return data.items || [];
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cacheKey = 'home:sections';
  const cached = getCached(cacheKey);
  if (cached) {
    return res.status(200).json(cached);
  }

  if (!YOUTUBE_KEY) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    const [trending, ...genreItems] = await Promise.all([
      fetchTrending().catch(() => []),
      ...GENRE_SECTIONS.map((section) =>
        searchPopular(section.query).catch(() => [])
      ),
    ]);

    // Cadangan kalau chart mostPopular kosong.
    const trendingItems =
      trending.length > 0
        ? trending
        : await searchPopular('lagu trending indonesia').catch(() => []);

    const sections = [
      { title: TRENDING_TITLE, items: trendingItems },
      ...GENRE_SECTIONS.map((section, i) => ({
        title: section.title,
        genre: section.genre,
        items: genreItems[i],
      })),
    ];

    const payload = { sections };

    // Cache 1 jam, tapi jangan simpan hasil kosong (mis. kuota habis).
    if (sections.some((section) => section.items.length > 0)) {
      setCached(cacheKey, payload, 3600);
    }

    return res.status(200).json(payload);
  } catch (err) {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
