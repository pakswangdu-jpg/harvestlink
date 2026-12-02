import { ApiError } from './ApiError.js';

const MAX_TTS_TEXT_LENGTH = 1200;
const MAX_CHUNK_LENGTH = 180;
const FETCH_TIMEOUT_MS = 10000;

const SUPPORTED_LANGUAGES = new Set(['en', 'tl', 'ceb']);

export function normalizeSpeechLanguage(value) {
  if (!value || typeof value !== 'string') return null;
  const tag = value.trim().toLowerCase().replace(/_/g, '-');
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  if (tag === 'tl' || tag.startsWith('tl-') || tag === 'fil' || tag.startsWith('fil-')) return 'tl';
  if (tag === 'ceb' || tag.startsWith('ceb-')) return 'ceb';
  return null;
}

export function splitSpeechChunks(text, maxLength = MAX_CHUNK_LENGTH) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxLength) return [normalized];

  const chunks = [];
  let remaining = normalized;

  while (remaining.length > maxLength) {
    const slice = remaining.slice(0, maxLength);
    let splitIndex = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('; '),
      slice.lastIndexOf(', '),
    );
    if (splitIndex >= Math.floor(maxLength * 0.4)) {
      splitIndex += 1;
    } else {
      splitIndex = slice.lastIndexOf(' ');
    }
    if (splitIndex <= 0) {
      splitIndex = maxLength;
    }
    chunks.push(remaining.slice(0, splitIndex).trim());
    remaining = remaining.slice(splitIndex).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks.filter(Boolean);
}

async function fetchTtsChunk(chunk, ttsLang, fetchImpl) {
  const endpoints = [
    `https://translate.googleapis.com/translate_tts?${new URLSearchParams({
      ie: 'UTF-8',
      client: 'gtx',
      tl: ttsLang,
      q: chunk,
    }).toString()}`,
    `https://translate.google.com/translate_tts?${new URLSearchParams({
      ie: 'UTF-8',
      client: 'tw-ob',
      tl: ttsLang,
      q: chunk,
    }).toString()}`,
  ];

  let lastError = null;
  for (const url of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Accept: 'audio/mpeg, audio/*;q=0.9, */*;q=0.5',
        },
        signal: controller.signal,
      });
      const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
      if (response.ok && contentType.includes('audio')) {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > 0) return buffer;
      }
      lastError = new Error(`TTS upstream responded with status ${response.status}`);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('Speech synthesis upstream is unavailable.');
}

function prepareBackendSpeechText(text, normalizedLang) {
  const isPhilippine = normalizedLang === 'ceb' || normalizedLang === 'tl';
  const stripped = String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');

  let prepared = stripped
    .split(/\r?\n+/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .map((line, index, arr) => (index < arr.length - 1 && !/[.!?,;:]$/.test(line) ? `${line}.` : line))
    .join(' ');

  prepared = prepared.replace(
    /(?:₱|\bPHP\b|\bPhp\b)\s*(\d[\d,]*(?:\.\d+)?)/g,
    (_, amount) => `${amount} ${!isPhilippine && Number(amount.replace(/,/g, '')) === 1 ? 'peso' : 'pesos'}`,
  );

  prepared = prepared
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*kgs?\b/gi, (_, amount) => (
      isPhilippine ? `${amount} kilo` : `${amount} ${Number(amount.replace(/,/g, '')) === 1 ? 'kilogram' : 'kilograms'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*g\b/gi, (_, amount) => (
      isPhilippine ? `${amount} gramo` : `${amount} ${Number(amount.replace(/,/g, '')) === 1 ? 'gram' : 'grams'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*pcs?\b/gi, (_, amount) => (
      isPhilippine ? `${amount} piraso` : `${amount} ${Number(amount.replace(/,/g, '')) === 1 ? 'piece' : 'pieces'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*ml\b/gi, (_, amount) => (
      isPhilippine ? `${amount} mililitro` : `${amount} ${Number(amount.replace(/,/g, '')) === 1 ? 'milliliter' : 'milliliters'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*l\b/gi, (_, amount) => (
      isPhilippine ? `${amount} litro` : `${amount} ${Number(amount.replace(/,/g, '')) === 1 ? 'liter' : 'liters'}`
    ));

  return prepared.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Synthesizes transient MP3 speech audio in memory without storing any files on disk.
 * Uses Filipino ('tl') Philippine phonetics for Cebuano ('ceb') when no standalone
 * Cebuano voice is provided by the upstream engine, and reports the fallback transparently.
 */
export async function synthesizeSpeechBuffer(text, language, { fetchImpl = globalThis.fetch } = {}) {
  const normalizedLang = normalizeSpeechLanguage(language);
  if (!normalizedLang || !SUPPORTED_LANGUAGES.has(normalizedLang)) {
    throw new ApiError(
      'A voice for this language is currently unavailable on your device. Please select another supported language.',
      400,
      'TTS_LANGUAGE_UNAVAILABLE',
    );
  }

  const cleanText = prepareBackendSpeechText(text, normalizedLang);
  if (!cleanText) {
    throw new ApiError('Enter a message to read aloud.', 400);
  }
  if (cleanText.length > MAX_TTS_TEXT_LENGTH) {
    throw new ApiError('Message is too long to read aloud at once.', 400);
  }

  if (typeof fetchImpl !== 'function') {
    throw new ApiError('Read Aloud audio service is temporarily unavailable.', 503, 'TTS_UNAVAILABLE');
  }

  const effectiveLanguage = normalizedLang === 'ceb' ? 'tl' : normalizedLang;
  const fallbackVoice = normalizedLang === 'ceb' ? 'fil-for-ceb' : null;
  const chunks = splitSpeechChunks(cleanText, MAX_CHUNK_LENGTH);

  try {
    const buffers = [];
    for (const chunk of chunks) {
      buffers.push(await fetchTtsChunk(chunk, effectiveLanguage, fetchImpl));
    }
    const audioBuffer = Buffer.concat(buffers);
    if (!audioBuffer.length) {
      throw new Error('Empty audio payload received.');
    }
    return {
      audioBase64: audioBuffer.toString('base64'),
      mimeType: 'audio/mpeg',
      effectiveLanguage,
      fallbackVoice,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      'A voice for this language is currently unavailable on your device. Please select another supported language.',
      503,
      'TTS_LANGUAGE_UNAVAILABLE',
    );
  }
}
