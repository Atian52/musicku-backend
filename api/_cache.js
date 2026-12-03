// In-memory cache: { key: { data, expiresAt } }
const cache = {};

export function getCached(key) {
  const entry = cache[key];
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    delete cache[key];
    return null;
  }
  return entry.data;
}

export function setCached(key, data, ttlSeconds) {
  cache[key] = {
    data,
    expiresAt: Date.now() + ttlSeconds * 1000,
  };
}
