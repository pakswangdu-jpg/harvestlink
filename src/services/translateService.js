const TRANSLATE_GTX_URL = 'https://translate.googleapis.com/translate_a/single';
const TRANSLATE_DICT_URL = 'https://clients5.google.com/translate_a/t';
const TRANSLATE_MYMEMORY_URL = 'https://api.mymemory.translated.net/get';
const CACHE_PREFIX = 'harvestlink_translate_v2_';
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DIRECT_FETCH_TIMEOUT_MS = 7000;

const inFlightTranslations = new Map();

export const MESSAGE_TRANSLATION_LANGUAGES = [
  { value: 'ceb', label: 'Cebuano (Bisaya)' },
  { value: 'tl', label: 'Filipino (Tagalog)' },
  { value: 'en', label: 'English' },
];

function readCache(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { value, cachedAt } = JSON.parse(raw);
    if (Date.now() - cachedAt > CACHE_TTL_MS) return null;
    return value;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify({ value, cachedAt: Date.now() }));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

async function fetchJsonWithTimeout(url, fetchImpl, timeoutMs = DIRECT_FETCH_TIMEOUT_MS) {
  if (typeof fetchImpl !== 'function') return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function parseGoogleSingle(data, effectiveSource) {
  const segments = data?.[0];
  if (!Array.isArray(segments)) return null;
  const translated = segments.map((segment) => segment?.[0] || '').join('').trim();
  if (!translated) return null;
  const detectedSourceLang = effectiveSource !== 'auto' ? effectiveSource : (data?.[2] || null);
  return { translated, detectedSourceLang };
}

function parseDictChrome(data, effectiveSource) {
  if (!Array.isArray(data) || !data.length) return null;
  if (typeof data[0] === 'string') {
    const translated = data.join('').trim();
    if (!translated) return null;
    return { translated, detectedSourceLang: effectiveSource !== 'auto' ? effectiveSource : null };
  }
  if (Array.isArray(data[0]) && typeof data[0][0] === 'string') {
    const translated = data.map((entry) => (Array.isArray(entry) ? (entry[0] || '') : '')).join('').trim();
    if (!translated) return null;
    const detectedSourceLang = effectiveSource !== 'auto' ? effectiveSource : (data[0][1] || null);
    return { translated, detectedSourceLang };
  }
  return null;
}

function parseMyMemory(data, sourceLang) {
  if (!data || Number(data.responseStatus) !== 200 || data.quotaFinished) return null;
  const translated = String(data.responseData?.translatedText || '').trim();
  if (!translated) return null;
  if (/^MYMEMORY WARNING:|^PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(translated)) return null;
  return { translated, detectedSourceLang: sourceLang || null };
}

async function defaultTranslateViaBackend(text, targetLang, sourceLang) {
  try {
    const { translateMessageViaApi } = await import('./messageService.js');
    const payload = await translateMessageViaApi(text, targetLang, sourceLang);
    const translated = String(payload?.translated || '').trim();
    if (!translated) return null;
    return {
      translated,
      detectedSourceLang: payload?.detectedSourceLang || (sourceLang !== 'auto' ? sourceLang : null),
    };
  } catch {
    return null;
  }
}

export async function translateText(
  text,
  targetLang,
  {
    sourceLang = 'auto',
    fetchImpl = globalThis.fetch,
    translateViaBackend = defaultTranslateViaBackend,
    skipCache = false,
  } = {},
) {
  const trimmed = String(text || '').trim();
  if (!trimmed || !targetLang) return null;

  const effectiveSource = sourceLang && sourceLang !== targetLang ? sourceLang : 'auto';
  const cacheKey = `${CACHE_PREFIX}${effectiveSource}__${targetLang}__${trimmed}`;

  if (!skipCache) {
    const cached = readCache(cacheKey);
    if (cached) return cached;
  }

  if (inFlightTranslations.has(cacheKey)) {
    return inFlightTranslations.get(cacheKey);
  }

  const run = (async () => {
    // 1. Primary fast path: direct Google Translate gtx endpoint.
    const gtxUrl = `${TRANSLATE_GTX_URL}?${new URLSearchParams({
      client: 'gtx',
      sl: effectiveSource,
      tl: targetLang,
      dt: 't',
      q: trimmed,
    }).toString()}`;
    const gtxResult = parseGoogleSingle(await fetchJsonWithTimeout(gtxUrl, fetchImpl), effectiveSource);
    if (gtxResult) {
      writeCache(cacheKey, gtxResult);
      return gtxResult;
    }

    // 2. Backend proxy fallback (bypasses browser IP 429 limits, adblockers, and mobile proxies).
    if (typeof translateViaBackend === 'function') {
      const backendResult = await translateViaBackend(trimmed, targetLang, effectiveSource);
      if (backendResult?.translated) {
        writeCache(cacheKey, backendResult);
        return backendResult;
      }
    }

    // 3. Alternate browser Google endpoint (separate quota/route, CORS-enabled).
    const dictUrl = `${TRANSLATE_DICT_URL}?${new URLSearchParams({
      client: 'dict-chrome-ex',
      sl: effectiveSource,
      tl: targetLang,
      q: trimmed,
    }).toString()}`;
    const dictResult = parseDictChrome(await fetchJsonWithTimeout(dictUrl, fetchImpl), effectiveSource);
    if (dictResult) {
      writeCache(cacheKey, dictResult);
      return dictResult;
    }

    // 4. Independent non-Google provider fallback (MyMemory, CORS-enabled).
    const myMemorySource = effectiveSource !== 'auto'
      ? effectiveSource
      : (targetLang === 'en' ? 'tl' : 'en');
    if (myMemorySource !== targetLang) {
      const myMemoryUrl = `${TRANSLATE_MYMEMORY_URL}?${new URLSearchParams({
        q: trimmed,
        langpair: `${myMemorySource}|${targetLang}`,
      }).toString()}`;
      const myMemoryResult = parseMyMemory(await fetchJsonWithTimeout(myMemoryUrl, fetchImpl), myMemorySource);
      if (myMemoryResult) {
        writeCache(cacheKey, myMemoryResult);
        return myMemoryResult;
      }
    }

    return null;
  })();

  inFlightTranslations.set(cacheKey, run);
  try {
    return await run;
  } finally {
    inFlightTranslations.delete(cacheKey);
  }
}
