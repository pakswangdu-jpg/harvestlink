export const TTS_UNAVAILABLE_MESSAGE = 'Read Aloud is not available on this browser or device.';
export const TTS_LANGUAGE_UNAVAILABLE_MESSAGE = 'A voice for this language is currently unavailable on your device. Please select another supported language.';
export const TTS_CEBUANO_FALLBACK_NOTICE = 'Using Filipino voice for Cebuano pronunciation.';

// Comfortable, unhurried pace suitable for farmers aged 40 and above.
export const COMFORTABLE_SPEECH_RATE = 0.92;
export const COMFORTABLE_AUDIO_PLAYBACK_RATE = 0.94;
const MAX_WEB_SPEECH_CHUNK_LENGTH = 180;

export const TTS_LANGUAGES = [
  {
    code: 'en',
    label: 'English',
    bcp47: 'en-PH',
    prefixes: ['en'],
    preferredTags: ['en-ph', 'en-us', 'en-gb', 'en-au', 'en'],
  },
  {
    code: 'tl',
    label: 'Filipino / Tagalog',
    bcp47: 'fil-PH',
    prefixes: ['fil', 'tl'],
    preferredTags: ['fil-ph', 'tl-ph', 'fil', 'tl'],
  },
  {
    code: 'ceb',
    label: 'Cebuano / Bisaya',
    bcp47: 'ceb-PH',
    prefixes: ['ceb'],
    preferredTags: ['ceb-ph', 'ceb'],
  },
];

const LANGUAGE_MAP = new Map(TTS_LANGUAGES.map((entry) => [entry.code, entry]));

const CEBUANO_STRONG_MARKERS = new Set([
  'maayong', 'buntag', 'hapon', 'gabii', 'tagpila', 'pila', 'kay', 'nga', 'unya',
  'karon', 'ugma', 'kaayo', 'kwarta', 'dili', 'wala', 'naa', 'diri', 'didto', 'unsa',
  'kanus-a', 'ngano', 'palihug', 'palihog', 'kada', 'gyud', 'jud', 'pud', 'pod', 'sad',
  'sab', 'daghan', 'gamay', 'hatod', 'baligya', 'palit', 'uy', 'bai', 'dong', 'dai',
  'day', 'ra', 'kini', 'kana', 'ato', 'imo', 'akoa', 'imoha', 'nimo', 'nako', 'niya',
  'nato', 'namo', 'kamo', 'inyo', 'inyong', 'ahos', 'bombay', 'lami', 'barato',
  'siguro', 'basin', 'dako', 'gamit', 'kuha', 'mahimo', 'muadto', 'moadto', 'mopalit',
  'mupalit', 'gikan', 'padulong', 'bitaw',
]);

const TAGALOG_STRONG_MARKERS = new Set([
  'magkano', 'po', 'opo', 'magandang', 'umaga', 'isang', 'ng', 'mga', 'ito', 'iyan',
  'iyon', 'hindi', 'meron', 'mayroon', 'walang', 'saan', 'ano', 'kailan', 'bakit',
  'pakiusap', 'pakisuyo', 'pera', 'bili', 'benta', 'namin', 'natin', 'kayo', 'tayo',
  'gusto', 'kailangan', 'puwede', 'maraming', 'hanggang', 'ngayon', 'bukas', 'kahapon',
  'dito', 'doon', 'bawat', 'kilogramo', 'padala', 'paki', 'naman', 'kasi', 'talaga',
  'din', 'rin', 'daw', 'raw', 'ko', 'mo', 'niyo', 'siya', 'natanggap', 'nabili',
  'bibili', 'pabili', 'magpadala', 'kumusta', 'kamusta',
]);

const PHILIPPINE_SHARED_MARKERS = new Set([
  'ang', 'sa', 'na', 'pa', 'ba', 'lang', 'salamat', 'repolyo', 'kamatis', 'sibuyas',
  'presyo', 'kilo', 'presko', 'pwede', 'sige', 'mahal', 'ako', 'ikaw', 'si', 'ni',
  'kami', 'sila', 'nila', 'ninyo', 'man',
]);

const ENGLISH_MARKERS = new Set([
  'how', 'much', 'is', 'are', 'was', 'were', 'the', 'a', 'an', 'of', 'for', 'to',
  'in', 'on', 'with', 'from', 'this', 'that', 'these', 'those', 'one', 'two', 'three',
  'kilogram', 'kilograms', 'cabbage', 'tomato', 'tomatoes', 'price', 'per', 'what',
  'where', 'when', 'why', 'please', 'thank', 'thanks', 'hello', 'hi', 'good', 'morning',
  'afternoon', 'evening', 'available', 'order', 'delivery', 'pickup', 'today', 'tomorrow',
  'can', 'could', 'would', 'will', 'you', 'your', 'my', 'we', 'our', 'they', 'have',
  'has', 'want', 'need', 'buy', 'fresh', 'stock', 'left', 'total', 'pay', 'paid',
  'ready', 'here', 'there', 'yes', 'no', 'still', 'sending', 'received',
]);

export function normalizeTtsLanguage(value) {
  if (!value || typeof value !== 'string') return null;
  const tag = value.trim().toLowerCase().replace(/_/g, '-');
  if (!tag) return null;
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  if (tag === 'fil' || tag.startsWith('fil-') || tag === 'tl' || tag.startsWith('tl-')) return 'tl';
  if (tag === 'ceb' || tag.startsWith('ceb-')) return 'ceb';
  return null;
}

export function getTtsLanguageConfig(languageCode) {
  const normalized = normalizeTtsLanguage(languageCode);
  return normalized ? LANGUAGE_MAP.get(normalized) || null : null;
}

/**
 * Detects whether a chat message is Cebuano/Bisaya, Filipino/Tagalog, or English.
 * Preserves Philippine language classification for mixed Cebuano/Tagalog/English
 * messages so an English voice is not chosen when Philippine words are present.
 */
export function detectMessageLanguage(text, metadataLanguage = null) {
  const fromMetadata = normalizeTtsLanguage(metadataLanguage);
  const clean = String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .toLowerCase();
  const tokens = clean.match(/[a-zñ]+(?:-[a-zñ]+)*/g) || [];
  if (!tokens.length) return fromMetadata || 'en';

  let cebStrong = 0;
  let tlStrong = 0;
  let sharedPh = 0;
  let enCount = 0;

  for (const token of tokens) {
    if (CEBUANO_STRONG_MARKERS.has(token)) cebStrong += 1;
    if (TAGALOG_STRONG_MARKERS.has(token)) tlStrong += 1;
    if (PHILIPPINE_SHARED_MARKERS.has(token)) sharedPh += 1;
    if (ENGLISH_MARKERS.has(token)) enCount += 1;
  }

  // Strong Cebuano or Tagalog lexical markers take priority so auto-detect metadata
  // (e.g. Google Translate mislabeling short Cebuano phrases as Tagalog) never overrides them.
  if (cebStrong > 0 || tlStrong > 0) {
    if (cebStrong > tlStrong) return 'ceb';
    if (tlStrong > cebStrong) return 'tl';
    return fromMetadata || 'tl';
  }

  if (fromMetadata) return fromMetadata;

  // Shared Philippine grammar words (e.g. "ang", "sa", "pa", "salamat") outweigh English alone.
  if (sharedPh >= 2 || (sharedPh > 0 && enCount === 0)) {
    return 'tl';
  }

  return 'en';
}

function decodeBasicHtmlEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function isSingularNumeric(numText) {
  const numeric = Number(String(numText).replace(/,/g, ''));
  return numeric === 1;
}

/**
 * Prepares the exact message content for accurate speech synthesis without
 * summarizing, paraphrasing, translating, or adding unrelated content.
 * Strips raw HTML tags if present, preserves punctuation pauses, and converts
 * non-verbal currency symbols (₱) and numeric unit abbreviations (kg, g, pcs, L)
 * into their exact literal spoken form so TTS engines do not skip or misread them.
 */
export function prepareTextForSpeech(text, language = 'en') {
  const normalizedLang = normalizeTtsLanguage(language) || 'en';
  const isPhilippine = normalizedLang === 'ceb' || normalizedLang === 'tl';

  const stripped = decodeBasicHtmlEntities(String(text || '').replace(/<[^>]*>/g, ' '));
  const lines = stripped
    .split(/\r?\n+/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  if (!lines.length) return '';

  let prepared = lines
    .map((line, index) => (index < lines.length - 1 && !/[.!?,;:]$/.test(line) ? `${line}.` : line))
    .join(' ');

  // Convert currency prefix symbols into exact spoken currency values (e.g. "₱45" -> "45 pesos").
  prepared = prepared.replace(
    /(?:₱|\bPHP\b|\bPhp\b)\s*(\d[\d,]*(?:\.\d+)?)/g,
    (_, amount) => `${amount} ${!isPhilippine && isSingularNumeric(amount) ? 'peso' : 'pesos'}`,
  );

  // Convert numeric measurement abbreviations into exact spoken units without touching plain words.
  prepared = prepared
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*kgs?\b/gi, (_, amount) => (
      isPhilippine ? `${amount} kilo` : `${amount} ${isSingularNumeric(amount) ? 'kilogram' : 'kilograms'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*g\b/gi, (_, amount) => (
      isPhilippine ? `${amount} gramo` : `${amount} ${isSingularNumeric(amount) ? 'gram' : 'grams'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*pcs?\b/gi, (_, amount) => (
      isPhilippine ? `${amount} piraso` : `${amount} ${isSingularNumeric(amount) ? 'piece' : 'pieces'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*ml\b/gi, (_, amount) => (
      isPhilippine ? `${amount} mililitro` : `${amount} ${isSingularNumeric(amount) ? 'milliliter' : 'milliliters'}`
    ))
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*l\b/gi, (_, amount) => (
      isPhilippine ? `${amount} litro` : `${amount} ${isSingularNumeric(amount) ? 'liter' : 'liters'}`
    ));

  return prepared.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Splits long speech text at sentence/clause boundaries so browsers do not
 * truncate long messages and natural pauses at punctuation are preserved.
 */
export function splitSpeechText(text, maxLength = MAX_WEB_SPEECH_CHUNK_LENGTH) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLength) return [clean];

  const chunks = [];
  let remaining = clean;

  while (remaining.length > maxLength) {
    const slice = remaining.slice(0, maxLength);
    let splitIndex = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('; '),
      slice.lastIndexOf(', '),
    );
    if (splitIndex >= Math.floor(maxLength * 0.35)) {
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

export function isSpeechSynthesisSupported(
  speechApi = typeof window !== 'undefined' ? window.speechSynthesis : null,
  UtteranceCtor = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null,
) {
  return Boolean(
    speechApi
    && typeof speechApi.speak === 'function'
    && typeof speechApi.cancel === 'function'
    && typeof UtteranceCtor === 'function',
  );
}

export function isAudioPlaybackSupported(
  AudioCtor = typeof window !== 'undefined' ? window.Audio : null,
) {
  return typeof AudioCtor === 'function';
}

export function supportsPauseResume(
  speechApi = typeof window !== 'undefined' ? window.speechSynthesis : null,
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
) {
  if (!speechApi) return false;
  if (typeof speechApi.pause !== 'function' || typeof speechApi.resume !== 'function') return false;
  // Android Chrome exposes pause()/resume() on SpeechSynthesis but does not reliably pause playback.
  if (/Android/i.test(userAgent) && /Chrome\//i.test(userAgent) && !/Firefox/i.test(userAgent)) {
    return false;
  }
  return true;
}

const FEMALE_VOICE_PATTERN = /\b(female|woman|girl|zira|aria|jenny|rosa|blessica|samantha|victoria|karen|moira|tessa|hazel|susan|heera|veena|allison|ava|emma|sonia|libby|natasha|clara|emily|michelle|sara|ana|mia|sophia|chloe|grace|lily|olivia|maya|nina|catherine|fiona|serena|kathy|shelley|sandy|flo|cortana|eva|cora|elizabeth|claire|linda|heather|monica|amelie|audrey|paulina|sabina|helena|laura|maria|google us english|google uk english female)\b/i;
const MALE_VOICE_PATTERN = /\b(male|man|boy|david|mark|angelo|james|george|richard|daniel|alex|fred|guy|ryan|christopher|eric|steffan|andrew|brian|roger|thomas|william|liam|connor|aaron|arthur|oliver|martin|albert|bruce|ralph|reed|rocko|eddy|grandpa|sean|rishi|ravi|prabhat|mitchell|google uk english male)\b/i;
const AI_NEURAL_VOICE_PATTERN = /\b(natural|neural|google|wavenet|siri|enhanced|premium)\b/i;

export function classifyVoiceGender(voice) {
  const name = String(voice?.name || '').trim();
  if (!name) return 'unknown';
  if (FEMALE_VOICE_PATTERN.test(name)) return 'female';
  if (MALE_VOICE_PATTERN.test(name)) return 'male';
  return 'unknown';
}

export function isFemaleAiVoice(voice) {
  return classifyVoiceGender(voice) === 'female' && AI_NEURAL_VOICE_PATTERN.test(String(voice?.name || ''));
}

function normalizeVoiceTag(voice) {
  return String(voice?.lang || '').trim().toLowerCase().replace(/_/g, '-');
}

function voiceMatchesLanguage(voice, config) {
  const tag = normalizeVoiceTag(voice);
  if (!tag) return false;
  return config.prefixes.some((prefix) => tag === prefix || tag.startsWith(`${prefix}-`));
}

function scoreVoice(voice, config) {
  const tag = normalizeVoiceTag(voice);
  const gender = classifyVoiceGender(voice);
  const isAiVoice = AI_NEURAL_VOICE_PATTERN.test(String(voice?.name || ''));
  let score = 0;

  // Strongly prefer female voices (especially AI / Natural female voices) across all languages.
  if (gender === 'female') {
    score += 400;
    if (isAiVoice) score += 120;
  } else if (gender === 'male') {
    score -= 400;
  } else if (isAiVoice) {
    score += 20;
  }

  // Prefer locally available voices among equal gender/quality tiers.
  if (voice.localService) score += 60;

  const preferredIndex = config.preferredTags.indexOf(tag);
  if (preferredIndex !== -1) {
    score += 40 - preferredIndex * 5;
  } else if (config.prefixes.some((prefix) => tag.startsWith(`${prefix}-`))) {
    score += 15;
  }
  if (voice.default) score += 5;
  return score;
}

/**
 * Selects an exact compatible SpeechSynthesisVoice for the requested language.
 * Returns null when the device has no exact compatible voice.
 */
export function findCompatibleVoice(voices, languageCode) {
  const config = getTtsLanguageConfig(languageCode);
  if (!config || !Array.isArray(voices) || !voices.length) return null;

  const matches = voices.filter((voice) => voiceMatchesLanguage(voice, config));
  if (!matches.length) return null;

  matches.sort((a, b) => scoreVoice(b, config) - scoreVoice(a, config));
  return matches[0];
}

export function getVoiceAvailabilityByLanguage(voices) {
  const availability = {};
  for (const lang of TTS_LANGUAGES) {
    availability[lang.code] = Boolean(findCompatibleVoice(voices, lang.code));
  }
  return availability;
}

export function resolveDefaultSpeechLanguage({ sourceMode, translation, text = '' }) {
  if (sourceMode === 'translated') {
    return normalizeTtsLanguage(translation?.lang) || detectMessageLanguage(translation?.text || text);
  }
  return detectMessageLanguage(text, translation?.detectedSourceLang);
}

function base64ToAudioSrc(audioBase64, mimeType = 'audio/mpeg') {
  const safeMime = mimeType || 'audio/mpeg';
  if (typeof globalThis.atob === 'function' && typeof Blob === 'function' && typeof URL?.createObjectURL === 'function') {
    const binary = globalThis.atob(audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: safeMime });
    return { src: URL.createObjectURL(blob), isObjectUrl: true };
  }
  return { src: `data:${safeMime};base64,${audioBase64}`, isObjectUrl: false };
}

export function createMessageSpeechController({
  speechApi = typeof window !== 'undefined' ? window.speechSynthesis : null,
  UtteranceCtor = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null,
  AudioCtor = typeof window !== 'undefined' ? window.Audio : null,
  fetchSpeechAudio = null,
  onStateChange = () => {},
} = {}) {
  let state = {
    status: 'idle', // 'idle' | 'loading' | 'playing' | 'paused' | 'ended'
    engine: null, // 'speech' | 'audio' | null
    speakingMessageId: null,
    speakingSourceMode: null,
    speakingLanguage: null,
    voiceNotice: '',
    errorMessage: '',
  };
  let playbackToken = 0;
  let activeUtterance = null;
  let audioElement = null;
  let cachedAudio = null; // { cacheKey, src, isObjectUrl, voiceNotice }

  const emit = (patch) => {
    state = { ...state, ...patch };
    onStateChange(state);
    return state;
  };

  const getVoices = () => {
    if (!speechApi || typeof speechApi.getVoices !== 'function') return [];
    try {
      const list = speechApi.getVoices();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  const revokeCachedAudio = () => {
    if (cachedAudio?.isObjectUrl && typeof URL?.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(cachedAudio.src);
      } catch {
        // Ignore revoke errors.
      }
    }
    cachedAudio = null;
  };

  const cancelWebSpeech = () => {
    if (!speechApi || typeof speechApi.cancel !== 'function') return;
    if (activeUtterance || speechApi.speaking || speechApi.pending || speechApi.paused) {
      try {
        speechApi.cancel();
      } catch {
        // Ignore browser cancel errors on teardown.
      }
    }
    activeUtterance = null;
  };

  const cancelAudioElement = () => {
    if (!audioElement) return;
    try {
      audioElement.onplay = null;
      audioElement.onpause = null;
      audioElement.onended = null;
      audioElement.onerror = null;
      audioElement.pause?.();
      if (typeof audioElement.currentTime === 'number') {
        audioElement.currentTime = 0;
      }
    } catch {
      // Ignore audio teardown errors.
    }
  };

  const stop = ({ clearError = true, clearCache = false } = {}) => {
    playbackToken += 1;
    cancelWebSpeech();
    cancelAudioElement();
    if (clearCache) revokeCachedAudio();
    return emit({
      status: 'idle',
      engine: null,
      speakingMessageId: null,
      speakingSourceMode: null,
      speakingLanguage: null,
      voiceNotice: '',
      ...(clearError ? { errorMessage: '' } : {}),
    });
  };

  const playWithWebSpeech = ({
    currentToken, messageId, spokenText, config, voice, sourceMode, voiceNotice, onErrorFallback = null,
  }) => {
    const chunks = splitSpeechText(spokenText, MAX_WEB_SPEECH_CHUNK_LENGTH);
    if (!chunks.length) return stop();

    const speakChunkAt = (chunkIndex) => {
      if (currentToken !== playbackToken) return;
      const chunkText = chunks[chunkIndex];
      const utterance = new UtteranceCtor(chunkText);
      utterance.voice = voice;
      utterance.lang = voice.lang || config.bcp47;
      utterance.rate = COMFORTABLE_SPEECH_RATE;
      utterance.pitch = 1;

      utterance.onstart = () => {
        if (currentToken !== playbackToken) return;
        emit({
          status: 'playing',
          engine: 'speech',
          speakingMessageId: messageId,
          speakingSourceMode: sourceMode,
          speakingLanguage: config.code,
          voiceNotice,
          errorMessage: '',
        });
      };

      utterance.onpause = () => {
        if (currentToken !== playbackToken) return;
        emit({ status: 'paused' });
      };

      utterance.onresume = () => {
        if (currentToken !== playbackToken) return;
        emit({ status: 'playing' });
      };

      utterance.onend = () => {
        if (currentToken !== playbackToken) return;
        if (chunkIndex + 1 < chunks.length) {
          speakChunkAt(chunkIndex + 1);
          return;
        }
        activeUtterance = null;
        emit({
          status: 'ended',
          engine: 'speech',
          speakingMessageId: messageId,
          speakingSourceMode: sourceMode,
          speakingLanguage: config.code,
          voiceNotice,
          errorMessage: '',
        });
      };

      utterance.onerror = (event) => {
        if (currentToken !== playbackToken) return;
        activeUtterance = null;
        const code = String(event?.error || '').toLowerCase();
        if (code === 'canceled' || code === 'interrupted') {
          emit({
            status: 'idle',
            engine: null,
            speakingMessageId: null,
            speakingSourceMode: null,
            speakingLanguage: null,
            voiceNotice: '',
          });
          return;
        }
        if (typeof onErrorFallback === 'function') {
          onErrorFallback();
          return;
        }
        const errorMessage = code === 'language-unavailable' || code === 'voice-unavailable'
          ? TTS_LANGUAGE_UNAVAILABLE_MESSAGE
          : TTS_UNAVAILABLE_MESSAGE;
        emit({
          status: 'idle',
          engine: null,
          speakingMessageId: null,
          speakingSourceMode: null,
          speakingLanguage: null,
          voiceNotice: '',
          errorMessage,
        });
      };

      activeUtterance = utterance;
      if (chunkIndex === 0) {
        emit({
          status: 'playing',
          engine: 'speech',
          speakingMessageId: messageId,
          speakingSourceMode: sourceMode,
          speakingLanguage: config.code,
          voiceNotice,
          errorMessage: '',
        });
      }

      try {
        speechApi.speak(utterance);
      } catch {
        activeUtterance = null;
        if (typeof onErrorFallback === 'function') {
          onErrorFallback();
          return;
        }
        emit({
          status: 'idle',
          engine: null,
          speakingMessageId: null,
          speakingSourceMode: null,
          speakingLanguage: null,
          voiceNotice: '',
          errorMessage: TTS_UNAVAILABLE_MESSAGE,
        });
      }
    };

    speakChunkAt(0);
    return state;
  };

  const startAudioPlayback = ({ currentToken, messageId, config, sourceMode, src, voiceNotice }) => {
    if (currentToken !== playbackToken) return state;
    if (!audioElement) {
      audioElement = new AudioCtor();
    }
    audioElement.preload = 'auto';
    audioElement.src = src;
    audioElement.playbackRate = COMFORTABLE_AUDIO_PLAYBACK_RATE;
    if (typeof audioElement.currentTime === 'number') {
      audioElement.currentTime = 0;
    }

    audioElement.onplay = () => {
      if (currentToken !== playbackToken) return;
      emit({
        status: 'playing',
        engine: 'audio',
        speakingMessageId: messageId,
        speakingSourceMode: sourceMode,
        speakingLanguage: config.code,
        voiceNotice,
        errorMessage: '',
      });
    };

    audioElement.onpause = () => {
      if (currentToken !== playbackToken) return;
      if (audioElement?.ended) return;
      emit({ status: 'paused' });
    };

    audioElement.onended = () => {
      if (currentToken !== playbackToken) return;
      emit({
        status: 'ended',
        engine: 'audio',
        speakingMessageId: messageId,
        speakingSourceMode: sourceMode,
        speakingLanguage: config.code,
        voiceNotice,
        errorMessage: '',
      });
    };

    audioElement.onerror = () => {
      if (currentToken !== playbackToken) return;
      emit({
        status: 'idle',
        engine: null,
        speakingMessageId: null,
        speakingSourceMode: null,
        speakingLanguage: null,
        voiceNotice: '',
        errorMessage: TTS_LANGUAGE_UNAVAILABLE_MESSAGE,
      });
    };

    const playResult = audioElement.play?.();
    if (playResult && typeof playResult.then === 'function') {
      playResult.catch(() => {
        if (currentToken !== playbackToken) return;
        emit({
          status: 'idle',
          engine: null,
          speakingMessageId: null,
          speakingSourceMode: null,
          speakingLanguage: null,
          voiceNotice: '',
          errorMessage: TTS_UNAVAILABLE_MESSAGE,
        });
      });
    } else {
      emit({
        status: 'playing',
        engine: 'audio',
        speakingMessageId: messageId,
        speakingSourceMode: sourceMode,
        speakingLanguage: config.code,
        voiceNotice,
        errorMessage: '',
      });
    }

    return state;
  };

  const play = ({ messageId, text, language, sourceMode = 'original' }) => {
    const config = getTtsLanguageConfig(language);
    const spokenText = prepareTextForSpeech(text, config?.code || 'en');
    if (!spokenText) {
      return stop();
    }

    const webSpeechSupported = isSpeechSynthesisSupported(speechApi, UtteranceCtor);
    const audioFallbackSupported = Boolean(typeof fetchSpeechAudio === 'function' && isAudioPlaybackSupported(AudioCtor));

    if (!webSpeechSupported && !audioFallbackSupported) {
      playbackToken += 1;
      return emit({
        status: 'idle',
        engine: null,
        speakingMessageId: null,
        speakingSourceMode: null,
        speakingLanguage: null,
        voiceNotice: '',
        errorMessage: TTS_UNAVAILABLE_MESSAGE,
      });
    }

    if (!config) {
      playbackToken += 1;
      cancelWebSpeech();
      cancelAudioElement();
      return emit({
        status: 'idle',
        engine: null,
        speakingMessageId: null,
        speakingSourceMode: null,
        speakingLanguage: null,
        voiceNotice: '',
        errorMessage: TTS_LANGUAGE_UNAVAILABLE_MESSAGE,
      });
    }

    // Stop any previous message playback synchronously inside the user's Play gesture.
    playbackToken += 1;
    const currentToken = playbackToken;
    cancelWebSpeech();
    cancelAudioElement();

    let offlineFallbackVoice = null;
    let offlineFallbackNotice = '';

    const playWithAudioFallback = ({ allowOfflineWebSpeechFallback = true } = {}) => {
      if (!audioFallbackSupported) {
        return emit({
          status: 'idle',
          engine: null,
          speakingMessageId: null,
          speakingSourceMode: null,
          speakingLanguage: null,
          voiceNotice: '',
          errorMessage: TTS_LANGUAGE_UNAVAILABLE_MESSAGE,
        });
      }

      // Reuse cached in-memory audio blob for instant Replay of the exact message, language, & version.
      const cacheKey = `${messageId}:${sourceMode}:${config.code}:${spokenText}`;
      if (cachedAudio?.cacheKey === cacheKey) {
        return startAudioPlayback({
          currentToken,
          messageId,
          config,
          sourceMode,
          src: cachedAudio.src,
          voiceNotice: cachedAudio.voiceNotice,
        });
      }

      // Create/prime the Audio element synchronously during the user click gesture (mobile Safari compatibility).
      if (!audioElement) {
        audioElement = new AudioCtor();
      }
      try {
        audioElement.load?.();
      } catch {
        // Ignore preload errors.
      }

      emit({
        status: 'loading',
        engine: 'audio',
        speakingMessageId: messageId,
        speakingSourceMode: sourceMode,
        speakingLanguage: config.code,
        voiceNotice: config.code === 'ceb' ? TTS_CEBUANO_FALLBACK_NOTICE : '',
        errorMessage: '',
      });

      Promise.resolve()
        .then(() => fetchSpeechAudio(spokenText, config.code))
        .then((payload) => {
          if (currentToken !== playbackToken) return;
          if (!payload?.audioBase64) {
            throw new Error('Missing audio payload.');
          }
          revokeCachedAudio();
          const { src, isObjectUrl } = base64ToAudioSrc(payload.audioBase64, payload.mimeType);
          const voiceNotice = payload.fallbackVoice === 'fil-for-ceb' ? TTS_CEBUANO_FALLBACK_NOTICE : '';
          cachedAudio = { cacheKey, src, isObjectUrl, voiceNotice };
          startAudioPlayback({
            currentToken,
            messageId,
            config,
            sourceMode,
            src,
            voiceNotice,
          });
        })
        .catch(() => {
          if (currentToken !== playbackToken) return;
          if (allowOfflineWebSpeechFallback && offlineFallbackVoice) {
            playWithWebSpeech({
              currentToken,
              messageId,
              spokenText,
              config,
              voice: offlineFallbackVoice,
              sourceMode,
              voiceNotice: offlineFallbackNotice,
            });
            return;
          }
          emit({
            status: 'idle',
            engine: null,
            speakingMessageId: null,
            speakingSourceMode: null,
            speakingLanguage: null,
            voiceNotice: '',
            errorMessage: TTS_LANGUAGE_UNAVAILABLE_MESSAGE,
          });
        });

      return state;
    };

    if (webSpeechSupported) {
      const voices = getVoices();
      const exactVoice = findCompatibleVoice(voices, config.code);
      const exactGender = exactVoice ? classifyVoiceGender(exactVoice) : null;
      const filipinoVoice = config.code === 'ceb' ? findCompatibleVoice(voices, 'tl') : null;
      const filipinoGender = filipinoVoice ? classifyVoiceGender(filipinoVoice) : null;

      if (exactVoice && exactGender !== 'male') {
        offlineFallbackVoice = exactVoice;
      } else if (filipinoVoice && filipinoGender !== 'male') {
        offlineFallbackVoice = filipinoVoice;
        offlineFallbackNotice = TTS_CEBUANO_FALLBACK_NOTICE;
      }

      // Prefer native female AI/neural voices (e.g. Google US English, Microsoft Rosa/Blessica Online Natural).
      // When the device only has male, unknown, or legacy robotic voices and backend female AI audio is available,
      // route to the consistent female AI audio stream (and fall back to local female Web Speech if offline).
      const useExactWebSpeech = Boolean(
        exactVoice && (audioFallbackSupported ? isFemaleAiVoice(exactVoice) : true),
      );

      if (useExactWebSpeech) {
        return playWithWebSpeech({
          currentToken,
          messageId,
          spokenText,
          config,
          voice: exactVoice,
          sourceMode,
          voiceNotice: '',
          onErrorFallback: audioFallbackSupported
            ? () => playWithAudioFallback({ allowOfflineWebSpeechFallback: false })
            : null,
        });
      }

      // For Cebuano without a native device voice, use a native female AI Filipino voice if installed (e.g. Edge Blessica).
      if (config.code === 'ceb') {
        const useFilipinoWebSpeech = Boolean(
          filipinoVoice && (audioFallbackSupported ? isFemaleAiVoice(filipinoVoice) : true),
        );
        if (useFilipinoWebSpeech) {
          return playWithWebSpeech({
            currentToken,
            messageId,
            spokenText,
            config,
            voice: filipinoVoice,
            sourceMode,
            voiceNotice: TTS_CEBUANO_FALLBACK_NOTICE,
            onErrorFallback: audioFallbackSupported
              ? () => playWithAudioFallback({ allowOfflineWebSpeechFallback: false })
              : null,
          });
        }
      }
    }

    return playWithAudioFallback({ allowOfflineWebSpeechFallback: true });
  };

  const pause = () => {
    if (state.status !== 'playing') return state;
    if (state.engine === 'audio' && audioElement) {
      try {
        audioElement.pause?.();
        return emit({ status: 'paused' });
      } catch {
        return state;
      }
    }
    if (state.engine === 'speech' && supportsPauseResume(speechApi)) {
      try {
        speechApi.pause();
        return emit({ status: 'paused' });
      } catch {
        return state;
      }
    }
    return state;
  };

  const resume = () => {
    if (state.status !== 'paused') return state;
    if (state.engine === 'audio' && audioElement) {
      try {
        const result = audioElement.play?.();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
        return emit({ status: 'playing' });
      } catch {
        return state;
      }
    }
    if (state.engine === 'speech' && supportsPauseResume(speechApi)) {
      try {
        speechApi.resume();
        return emit({ status: 'playing' });
      } catch {
        return state;
      }
    }
    return state;
  };

  return {
    getState: () => state,
    getVoices,
    play,
    pause,
    resume,
    stop,
  };
}
