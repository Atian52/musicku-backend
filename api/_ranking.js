export const MIN_SONG_SECONDS = 60;
export const MAX_HOME_SECONDS = 360;
export const MAX_SEARCH_SECONDS = 480;

const NON_SONG_REGEX =
  /\b(full\s*album|nonstop|1\s*jam|1\s*hour|2\s*hours?|mashup|reaction|podcast|#?shorts?|karaoke|instrumental|tutorial|sped\s*up|slowed|reverb|cover)\b/i;

const NON_MUSIC_NOISE_REGEX =
  /\b(full\s*album|nonstop|1\s*jam|1\s*hour|2\s*hours?|reaction|podcast|#?shorts?|karaoke|tutorial)\b/i;

const OFFICIAL_TITLE_REGEX =
  /\b(official\s*(?:music\s*)?(?:audio|video|lyric(?:s)?\s*video|mv|visualizer))\b/i;

const OFFICIAL_CHANNEL_REGEX = /(?:\s*-\s*topic|vevo|\bofficial)$/i;

export function setCdnCache(res, sMaxAgeSeconds) {
  res.setHeader(
    'Cache-Control',
    `public, s-maxage=${sMaxAgeSeconds}, stale-while-revalidate=86400`
  );
}

// "PT3M45S" -> 225. Format tidak valid/live ("P0D") dianggap Infinity.
export function durationToSeconds(iso = '') {
  const m = String(iso).match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return Infinity;
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

export function extractVideoId(item) {
  if (!item) return '';
  if (typeof item.id === 'string') return item.id;
  return item.id?.videoId || '';
}

export function isCleanMusicVideo(
  item,
  seconds,
  maxSeconds = MAX_HOME_SECONDS,
  { allowCoverRemix = false } = {}
) {
  const title = item?.snippet?.title || '';
  if (!title) return false;
  if (seconds < MIN_SONG_SECONDS || seconds > maxSeconds) return false;
  const regex = allowCoverRemix ? NON_MUSIC_NOISE_REGEX : NON_SONG_REGEX;
  if (regex.test(title)) return false;
  return true;
}

export function attachItemStatistics(items, detailsMap) {
  return items.map((item) => {
    const id = extractVideoId(item);
    const details = detailsMap.get(id);
    if (!details || item.statistics) return item;
    return {
      ...item,
      ...(details.statistics ? { statistics: details.statistics } : {}),
    };
  });
}

export async function fetchVideoDetailsMap(ids, apiKey) {
  const map = new Map();
  if (!ids.length || !apiKey) return map;

  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'statistics,contentDetails,snippet');
  url.searchParams.set('id', ids.slice(0, 50).join(','));
  url.searchParams.set('key', apiKey);

  const response = await fetch(url.toString());
  if (!response.ok) return map;

  const data = await response.json();
  for (const video of data.items || []) {
    if (video?.id) {
      map.set(video.id, video);
    }
  }
  return map;
}

function scoreVideo(
  item,
  details,
  index,
  queryLower = '',
  allowCoverRemix = false
) {
  const snippet = details?.snippet || item?.snippet || {};
  const title = snippet.title || '';
  const channel = snippet.channelTitle || '';
  const viewCount = Number(details?.statistics?.viewCount) || 0;
  const publishedAt = Date.parse(snippet.publishedAt || '') || 0;
  const ageDays =
    publishedAt > 0
      ? Math.max((Date.now() - publishedAt) / (24 * 60 * 60 * 1000), 1)
      : 365;
  const viewsPerDay = viewCount / ageDays;

  let score =
    Math.log10(viewCount + 10) * 1.1 +
    Math.log10(viewsPerDay + 1) * 1.6 -
    index * 0.14;

  // Dorong lagu rilisan lebih baru (tren Spotify / chart terkini)
  if (ageDays <= 90) {
    score += 1.6;
  } else if (ageDays <= 365) {
    score += 0.9;
  }

  // Dorong kecocokan penuh kata kunci kueri pada judul/artis
  if (queryLower) {
    const tokens = queryLower.split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.length > 0) {
      const hay = `${title} ${channel}`.toLowerCase();
      if (tokens.every((t) => hay.includes(t))) {
        score += 2.0;
      }
    }
  }

  // Dorong rilisan resmi artis/label
  if (OFFICIAL_CHANNEL_REGEX.test(channel)) score += 1.8;
  if (OFFICIAL_TITLE_REGEX.test(title)) score += 1.4;

  // Cek durasi lagu standar (1-8 menit)
  if (details?.contentDetails?.duration) {
    const secs = durationToSeconds(details.contentDetails.duration);
    if (secs >= MIN_SONG_SECONDS && secs <= MAX_SEARCH_SECONDS) {
      score += 1.5;
    } else {
      score -= 6.0;
    }
  }

  // Penalti untuk unggahan non-lagu kecuali dicari eksplisit atau di rak Cover & Remix
  const activeNoiseRegex = allowCoverRemix ? NON_MUSIC_NOISE_REGEX : NON_SONG_REGEX;
  const noiseMatch = title.match(activeNoiseRegex);
  if (noiseMatch) {
    const matchedTerm = noiseMatch[0].toLowerCase();
    if (!queryLower || !queryLower.includes(matchedTerm)) {
      score -= 4.5;
    }
  }

  return score;
}

export function rankTrendingItems(
  items,
  detailsMap,
  { query = '', allowCoverRemix = false } = {}
) {
  const queryLower = query.trim().toLowerCase();
  const seenIds = new Set();
  const unique = [];

  for (const item of items) {
    const id = extractVideoId(item);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    unique.push(item);
  }

  const ranked = unique
    .map((item, index) => {
      const id = extractVideoId(item);
      const details = detailsMap.get(id);
      return {
        item,
        score: scoreVideo(item, details, index, queryLower, allowCoverRemix),
      };
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);

  return attachItemStatistics(ranked, detailsMap);
}
