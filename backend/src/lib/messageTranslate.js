import { ApiError } from './ApiError.js';

const MAX_TRANSLATE_TEXT_LENGTH = 2000;
const FETCH_TIMEOUT_MS = 9000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

const SUPPORTED_TARGET_LANGUAGES = new Set(['en', 'tl', 'ceb']);
const SUPPORTED_SOURCE_LANGUAGES = new Set(['auto', 'en', 'tl', 'ceb']);

const translationCache = new Map();

export function normalizeTranslateLanguage(value, { allowAuto = false } = {}) {
  if (!value || typeof value !== 'string') return null;
  const tag = value.trim().toLowerCase().replace(/_/g, '-');
  if (!tag) return null;
  if (allowAuto && tag === 'auto') return 'auto';
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  if (tag === 'tl' || tag.startsWith('tl-') || tag === 'fil' || tag.startsWith('fil-')) return 'tl';
  if (tag === 'ceb' || tag.startsWith('ceb-')) return 'ceb';
  return null;
}

function readMemoryCache(key) {
  const entry = translationCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    translationCache.delete(key);
    return null;
  }
  return entry.value;
}

function writeMemoryCache(key, value) {
  if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey !== undefined) translationCache.delete(oldestKey);
  }
  translationCache.set(key, { value, cachedAt: Date.now() });
}

async function fetchJsonWithTimeout(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function parseGoogleSingleResponse(data, effectiveSource) {
  const segments = data?.[0];
  if (!Array.isArray(segments)) return null;
  const translated = segments.map((segment) => segment?.[0] || '').join('').trim();
  if (!translated) return null;
  const detectedSourceLang = effectiveSource !== 'auto'
    ? effectiveSource
    : (normalizeTranslateLanguage(data?.[2]) || data?.[2] || null);
  return { translated, detectedSourceLang };
}

export function parseDictChromeResponse(data, effectiveSource) {
  if (!Array.isArray(data) || !data.length) return null;
  if (typeof data[0] === 'string') {
    const translated = data.join('').trim();
    if (!translated) return null;
    return { translated, detectedSourceLang: effectiveSource !== 'auto' ? effectiveSource : null };
  }
  if (Array.isArray(data[0]) && typeof data[0][0] === 'string') {
    const translated = data.map((entry) => (Array.isArray(entry) ? (entry[0] || '') : '')).join('').trim();
    if (!translated) return null;
    const rawDetected = data[0][1] || null;
    const detectedSourceLang = effectiveSource !== 'auto'
      ? effectiveSource
      : (normalizeTranslateLanguage(rawDetected) || rawDetected || null);
    return { translated, detectedSourceLang };
  }
  return null;
}

export function parseMyMemoryResponse(data, sourceLang) {
  if (!data || Number(data.responseStatus) !== 200 || data.quotaFinished) return null;
  const translated = String(data.responseData?.translatedText || '').trim();
  if (!translated) return null;
  if (/^MYMEMORY WARNING:|^PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(translated)) return null;
  return { translated, detectedSourceLang: sourceLang || null };
}

/**
 * Translates a chat message between English, Filipino/Tagalog, and Cebuano/Bisaya
 * using free upstream providers with automatic multi-endpoint fallback and in-memory caching.
 */
export async function translateChatMessage(
  text,
  targetLang,
  { sourceLang = 'auto', fetchImpl = globalThis.fetch } = {},
) {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    throw new ApiError('Enter a message to translate.', 400);
  }
  if (trimmed.length > MAX_TRANSLATE_TEXT_LENGTH) {
    throw new ApiError('Message is too long to translate at once.', 400);
  }

  const normalizedTarget = normalizeTranslateLanguage(targetLang);
  if (!normalizedTarget || !SUPPORTED_TARGET_LANGUAGES.has(normalizedTarget)) {
    throw new ApiError('Unsupported translation language.', 400);
  }

  const normalizedSource = normalizeTranslateLanguage(sourceLang, { allowAuto: true }) || 'auto';
  const effectiveSource = SUPPORTED_SOURCE_LANGUAGES.has(normalizedSource) && normalizedSource !== normalizedTarget
    ? normalizedSource
    : 'auto';

  const cacheKey = `${effectiveSource}__${normalizedTarget}__${trimmed}`;
  const cached = readMemoryCache(cacheKey);
  if (cached) return cached;

  if (typeof fetchImpl !== 'function') {
    throw new ApiError('Translation service is temporarily unavailable.', 503, 'TRANSLATION_UNAVAILABLE');
  }

  const attempts = [
    async () => {
      const url = `https://translate.googleapis.com/translate_a/single?${new URLSearchParams({
        client: 'gtx',
        sl: effectiveSource,
        tl: normalizedTarget,
        dt: 't',
        q: trimmed,
      }).toString()}`;
      return parseGoogleSingleResponse(await fetchJsonWithTimeout(url, fetchImpl), effectiveSource);
    },
    async () => {
      const url = `https://translate.google.com/translate_a/single?${new URLSearchParams({
        client: 'tw-ob',
        sl: effectiveSource,
        tl: normalizedTarget,
        dt: 't',
        q: trimmed,
      }).toString()}`;
      return parseGoogleSingleResponse(await fetchJsonWithTimeout(url, fetchImpl), effectiveSource);
    },
    async () => {
      const url = `https://clients5.google.com/translate_a/t?${new URLSearchParams({
        client: 'dict-chrome-ex',
        sl: effectiveSource,
        tl: normalizedTarget,
        q: trimmed,
      }).toString()}`;
      return parseDictChromeResponse(await fetchJsonWithTimeout(url, fetchImpl), effectiveSource);
    },
  ];

  // MyMemory requires an explicit 2-3 letter source language (cannot accept "auto").
  const myMemorySource = effectiveSource !== 'auto'
    ? effectiveSource
    : (normalizedTarget === 'en' ? 'tl' : 'en');
  if (myMemorySource !== normalizedTarget) {
    attempts.push(async () => {
      const url = `https://api.mymemory.translated.net/get?${new URLSearchParams({
        q: trimmed,
        langpair: `${myMemorySource}|${normalizedTarget}`,
      }).toString()}`;
      return parseMyMemoryResponse(await fetchJsonWithTimeout(url, fetchImpl), myMemorySource);
    });
  }

  for (const attempt of attempts) {
    const result = await attempt();
    if (result?.translated) {
      writeMemoryCache(cacheKey, result);
      return result;
    }
  }

  throw new ApiError('Translation service is temporarily unavailable.', 503, 'TRANSLATION_UNAVAILABLE');
}
