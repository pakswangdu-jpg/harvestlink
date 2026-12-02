import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  classifyVoiceGender,
  COMFORTABLE_AUDIO_PLAYBACK_RATE,
  COMFORTABLE_SPEECH_RATE,
  createMessageSpeechController,
  detectMessageLanguage,
  findCompatibleVoice,
  getVoiceAvailabilityByLanguage,
  isFemaleAiVoice,
  isSpeechSynthesisSupported,
  normalizeTtsLanguage,
  prepareTextForSpeech,
  resolveDefaultSpeechLanguage,
  splitSpeechText,
  supportsPauseResume,
  TTS_CEBUANO_FALLBACK_NOTICE,
  TTS_LANGUAGE_UNAVAILABLE_MESSAGE,
  TTS_LANGUAGES,
  TTS_UNAVAILABLE_MESSAGE,
} from '../src/utils/messageSpeech.js';
import {
  normalizeSpeechLanguage,
  splitSpeechChunks,
  synthesizeSpeechBuffer,
} from '../backend/src/lib/messageTts.js';
import {
  parseDictChromeResponse,
  parseGoogleSingleResponse,
  parseMyMemoryResponse,
  translateChatMessage,
} from '../backend/src/lib/messageTranslate.js';
import { translateText } from '../src/services/translateService.js';

class FakeUtterance {
  constructor(text) {
    this.text = text;
    this.lang = '';
    this.voice = null;
    this.rate = 1;
    this.pitch = 1;
    this.onstart = null;
    this.onpause = null;
    this.onresume = null;
    this.onend = null;
    this.onerror = null;
  }
}

class FakeAudio {
  constructor() {
    this.src = '';
    this.preload = '';
    this.currentTime = 0;
    this.paused = true;
    this.ended = false;
    this.playCount = 0;
    this.pauseCount = 0;
    this.loadCount = 0;
    this.onplay = null;
    this.onpause = null;
    this.onended = null;
    this.onerror = null;
    FakeAudio.instances.push(this);
  }

  load() {
    this.loadCount += 1;
  }

  play() {
    this.playCount += 1;
    this.paused = false;
    this.ended = false;
    this.onplay?.();
    return Promise.resolve();
  }

  pause() {
    this.pauseCount += 1;
    this.paused = true;
    this.onpause?.();
  }

  finish() {
    this.ended = true;
    this.paused = true;
    this.onended?.();
  }
}
FakeAudio.instances = [];

function createFakeSpeechApi(voices = []) {
  const api = {
    speaking: false,
    pending: false,
    paused: false,
    spoken: [],
    cancelCount: 0,
    pauseCount: 0,
    resumeCount: 0,
    getVoices: () => voices,
    speak(utterance) {
      api.speaking = true;
      api.paused = false;
      api.spoken.push(utterance);
      utterance.onstart?.();
    },
    cancel() {
      api.cancelCount += 1;
      const previous = api.spoken.at(-1);
      api.speaking = false;
      api.pending = false;
      api.paused = false;
      if (previous?.onerror) previous.onerror({ error: 'canceled' });
    },
    pause() {
      api.pauseCount += 1;
      api.paused = true;
      api.spoken.at(-1)?.onpause?.();
    },
    resume() {
      api.resumeCount += 1;
      api.paused = false;
      api.spoken.at(-1)?.onresume?.();
    },
  };
  return api;
}

test('browser capability detection handles unsupported browsers and mobile pause/resume support', () => {
  const speechApi = createFakeSpeechApi();
  assert.equal(isSpeechSynthesisSupported(null, FakeUtterance), false);
  assert.equal(isSpeechSynthesisSupported(speechApi, null), false);
  assert.equal(isSpeechSynthesisSupported(speechApi, FakeUtterance), true);

  assert.equal(
    supportsPauseResume(speechApi, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0'),
    true,
  );
  assert.equal(
    supportsPauseResume(speechApi, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'),
    true,
  );
  assert.equal(
    supportsPauseResume(speechApi, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36'),
    false,
  );
  assert.equal(
    supportsPauseResume({ speak: () => {}, cancel: () => {} }, 'Mozilla/5.0'),
    false,
  );
});

test('voice selection prefers local compatible voices and accurately reports native voice availability', () => {
  assert.equal(normalizeTtsLanguage('en-US'), 'en');
  assert.equal(normalizeTtsLanguage('fil-PH'), 'tl');
  assert.equal(normalizeTtsLanguage('tl'), 'tl');
  assert.equal(normalizeTtsLanguage('ceb-PH'), 'ceb');
  assert.equal(normalizeTtsLanguage('fr-FR'), null);

  const voicesWithoutCebuano = [
    { name: 'Remote Rosa English', lang: 'en-US', localService: false, default: false },
    { name: 'Microsoft Rosa Local', lang: 'en-PH', localService: true, default: false },
    { name: 'Remote Filipino Voice', lang: 'fil-PH', localService: false, default: false },
    { name: 'Local Tagalog', lang: 'tl-PH', localService: true, default: false },
  ];

  assert.equal(findCompatibleVoice(voicesWithoutCebuano, 'en')?.name, 'Microsoft Rosa Local');
  assert.equal(findCompatibleVoice(voicesWithoutCebuano, 'tl')?.name, 'Local Tagalog');
  assert.equal(findCompatibleVoice(voicesWithoutCebuano, 'ceb'), null);

  const availability = getVoiceAvailabilityByLanguage(voicesWithoutCebuano);
  assert.deepEqual(availability, { en: true, tl: true, ceb: false });

  const voicesWithCebuano = [
    ...voicesWithoutCebuano,
    { name: 'Local Cebuano', lang: 'ceb-PH', localService: true, default: false },
  ];
  assert.equal(findCompatibleVoice(voicesWithCebuano, 'ceb')?.name, 'Local Cebuano');
  assert.equal(getVoiceAvailabilityByLanguage(voicesWithCebuano).ceb, true);
});

test('playback supports original and translated text, Play/Pause/Resume/Stop/Replay, and prevents simultaneous playback', () => {
  const voices = [
    { name: 'English Local', lang: 'en-PH', localService: true, default: true },
    { name: 'Filipino Local', lang: 'fil-PH', localService: true, default: false },
  ];
  const speechApi = createFakeSpeechApi(voices);
  const controller = createMessageSpeechController({
    speechApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: null,
  });

  // Never plays automatically until user invokes play().
  assert.equal(speechApi.spoken.length, 0);
  assert.equal(controller.getState().status, 'idle');

  // Play original message in Filipino / Tagalog.
  controller.play({
    messageId: 'msg-1',
    text: 'Magandang umaga po, available pa ang kamatis?',
    language: 'tl',
    sourceMode: 'original',
  });
  assert.equal(speechApi.spoken.length, 1);
  assert.equal(speechApi.spoken[0].text, 'Magandang umaga po, available pa ang kamatis?');
  assert.equal(speechApi.spoken[0].voice.lang, 'fil-PH');
  assert.equal(controller.getState().status, 'playing');
  assert.equal(controller.getState().speakingMessageId, 'msg-1');

  // Pause and resume.
  controller.pause();
  assert.equal(speechApi.pauseCount, 1);
  assert.equal(controller.getState().status, 'paused');

  controller.resume();
  assert.equal(speechApi.resumeCount, 1);
  assert.equal(controller.getState().status, 'playing');

  // Starting another message immediately stops the previous message (no simultaneous playback).
  const firstUtterance = speechApi.spoken[0];
  controller.play({
    messageId: 'msg-2',
    text: 'Good morning, tomatoes are still available.',
    language: 'en',
    sourceMode: 'translated',
  });
  assert.equal(speechApi.cancelCount, 1);
  assert.equal(speechApi.spoken.length, 2);
  assert.equal(speechApi.spoken[1].voice.lang, 'en-PH');
  assert.equal(controller.getState().speakingMessageId, 'msg-2');
  assert.equal(controller.getState().speakingSourceMode, 'translated');
  assert.equal(controller.getState().status, 'playing');

  // Stale onend from the canceled first utterance must NOT affect msg-2.
  firstUtterance.onend?.();
  assert.equal(controller.getState().speakingMessageId, 'msg-2');
  assert.equal(controller.getState().status, 'playing');

  // Natural completion transitions to ended so Replay is available.
  speechApi.spoken[1].onend?.();
  assert.equal(controller.getState().status, 'ended');

  // Cebuano uses local Filipino voice with transparent notice when device has Filipino voice.
  controller.play({
    messageId: 'msg-3',
    text: 'boss 1k ako kwarta',
    language: 'ceb',
    sourceMode: 'original',
  });
  assert.equal(speechApi.spoken[2].voice.lang, 'fil-PH');
  assert.equal(controller.getState().voiceNotice, TTS_CEBUANO_FALLBACK_NOTICE);
  assert.equal(controller.getState().status, 'playing');

  // Stop cancels active speech and returns to idle.
  controller.stop();
  assert.equal(controller.getState().status, 'idle');
  assert.equal(controller.getState().speakingMessageId, null);
});

test('Cebuano and Filipino fall back cleanly to backend audio playback on devices with only English voices', async () => {
  FakeAudio.instances = [];
  const englishOnlyApi = createFakeSpeechApi([
    { name: 'Google US English', lang: 'en-US', localService: false, default: true },
  ]);
  const fetchCalls = [];
  const controller = createMessageSpeechController({
    speechApi: englishOnlyApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: FakeAudio,
    fetchSpeechAudio: async (text, language) => {
      fetchCalls.push({ text, language });
      return {
        audioBase64: Buffer.from('fake-mp3-audio').toString('base64'),
        mimeType: 'audio/mpeg',
        effectiveLanguage: 'tl',
        fallbackVoice: language === 'ceb' ? 'fil-for-ceb' : null,
      };
    },
  });

  // Playing Cebuano on English-only Windows Chrome uses backend audio with Filipino phonetic notice.
  controller.play({
    messageId: 'msg-ceb',
    text: 'boss 1k ako kwarta',
    language: 'ceb',
    sourceMode: 'original',
  });
  assert.equal(controller.getState().status, 'loading');
  assert.equal(englishOnlyApi.spoken.length, 0);

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(fetchCalls[0], { text: 'boss 1k ako kwarta', language: 'ceb' });
  assert.equal(controller.getState().status, 'playing');
  assert.equal(controller.getState().engine, 'audio');
  assert.equal(controller.getState().voiceNotice, TTS_CEBUANO_FALLBACK_NOTICE);

  // Pause, Resume, End, and cached Replay work on audio fallback.
  controller.pause();
  assert.equal(controller.getState().status, 'paused');
  controller.resume();
  assert.equal(controller.getState().status, 'playing');
  FakeAudio.instances[0].finish();
  assert.equal(controller.getState().status, 'ended');

  // Replaying same message & language reuses cached audio without re-fetching.
  controller.play({
    messageId: 'msg-ceb',
    text: 'boss 1k ako kwarta',
    language: 'ceb',
    sourceMode: 'original',
  });
  assert.equal(fetchCalls.length, 1);
  assert.equal(controller.getState().status, 'playing');

  // Playing an English message immediately stops the audio element and uses native local English speech.
  controller.play({
    messageId: 'msg-en',
    text: 'Boss, my money is 1k',
    language: 'en',
    sourceMode: 'translated',
  });
  assert.equal(FakeAudio.instances[0].paused, true);
  assert.equal(englishOnlyApi.spoken.length, 1);
  assert.equal(controller.getState().engine, 'speech');
  assert.equal(controller.getState().speakingMessageId, 'msg-en');
});

test('backend TTS helper chunks long messages and synthesizes en, tl, and ceb cleanly in memory', async () => {
  assert.equal(normalizeSpeechLanguage('en-PH'), 'en');
  assert.equal(normalizeSpeechLanguage('fil-PH'), 'tl');
  assert.equal(normalizeSpeechLanguage('ceb'), 'ceb');

  const longText = `${'Maayong buntag, naa pa ba kamatis nga presko karon? '.repeat(6)}Salamat kaayo!`;
  const chunks = splitSpeechChunks(longText, 120);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((chunk) => chunk.length <= 120));

  const requestedUrls = [];
  const fakeFetch = async (url) => {
    requestedUrls.push(url);
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'audio/mpeg']]),
      arrayBuffer: async () => Buffer.from('MP3DATA'),
    };
  };

  const cebResult = await synthesizeSpeechBuffer('boss 1k ako kwarta', 'ceb', { fetchImpl: fakeFetch });
  assert.equal(cebResult.mimeType, 'audio/mpeg');
  assert.equal(cebResult.effectiveLanguage, 'tl');
  assert.equal(cebResult.fallbackVoice, 'fil-for-ceb');
  assert.equal(Buffer.from(cebResult.audioBase64, 'base64').toString(), 'MP3DATA');
  assert.match(requestedUrls[0], /tl=tl/);

  const enResult = await synthesizeSpeechBuffer('Fresh okra ready today', 'en', { fetchImpl: fakeFetch });
  assert.equal(enResult.effectiveLanguage, 'en');
  assert.equal(enResult.fallbackVoice, null);
});

test('validation messages match exact user-friendly copy when browser or voice synthesis is unavailable', () => {
  const unsupportedController = createMessageSpeechController({
    speechApi: null,
    UtteranceCtor: null,
    AudioCtor: null,
    fetchSpeechAudio: null,
  });
  const unsupportedState = unsupportedController.play({
    messageId: 'msg-1',
    text: 'Hello',
    language: 'en',
  });
  assert.equal(unsupportedState.status, 'idle');
  assert.equal(unsupportedState.errorMessage, TTS_UNAVAILABLE_MESSAGE);
  assert.equal(
    TTS_UNAVAILABLE_MESSAGE,
    'Read Aloud is not available on this browser or device.',
  );

  const englishOnlyApi = createFakeSpeechApi([
    { name: 'English Local', lang: 'en-US', localService: true, default: true },
  ]);
  const offlineController = createMessageSpeechController({
    speechApi: englishOnlyApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: null,
    fetchSpeechAudio: null,
  });
  const unavailableLangState = offlineController.play({
    messageId: 'msg-1',
    text: 'Maayong buntag',
    language: 'ceb',
  });
  assert.equal(englishOnlyApi.spoken.length, 0);
  assert.equal(unavailableLangState.status, 'idle');
  assert.equal(unavailableLangState.errorMessage, TTS_LANGUAGE_UNAVAILABLE_MESSAGE);
  assert.equal(
    TTS_LANGUAGE_UNAVAILABLE_MESSAGE,
    'A voice for this language is currently unavailable on your device. Please select another supported language.',
  );

  assert.deepEqual(TTS_LANGUAGES.map((item) => item.code), ['en', 'tl', 'ceb']);
  assert.equal(resolveDefaultSpeechLanguage({
    sourceMode: 'translated',
    translation: { lang: 'tl', detectedSourceLang: 'ceb' },
  }), 'tl');
  assert.equal(resolveDefaultSpeechLanguage({
    sourceMode: 'original',
    translation: { lang: 'en', detectedSourceLang: 'ceb' },
  }), 'ceb');
});

test('Messages module integrates Read Aloud menu option, compact player, translation toggle, and backend TTS route', async () => {
  const [bubble, readAloudBar, hook, messagesPage, routes, backendRoutes] = await Promise.all([
    readFile(new URL('../src/components/messages/MessageBubble.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/messages/MessageReadAloudBar.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/hooks/useMessageSpeech.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/messages/MessagesPage.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/app/routes.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../backend/src/routes/messages.routes.js', import.meta.url), 'utf8'),
  ]);

  assert.match(bubble, /Reply[\s\S]*Translate[\s\S]*Copy[\s\S]*Forward[\s\S]*Volume2[\s\S]*Read Aloud/);
  assert.match(bubble, /const canReadAloud = Boolean\(!isSystem && !message\.deleted && message\.messageType === 'text' && message\.text\?\.trim\(\) && onReadAloud\)/);
  assert.match(bubble, /<MessageReadAloudBar/);

  assert.match(readAloudBar, /Play/);
  assert.match(readAloudBar, /Pause/);
  assert.match(readAloudBar, /Resume/);
  assert.match(readAloudBar, /Stop/);
  assert.match(readAloudBar, /Replay/);
  assert.match(readAloudBar, /Close Read Aloud/);
  assert.match(readAloudBar, /Original/);
  assert.match(readAloudBar, /Translated/);
  assert.match(readAloudBar, /aria-label="Read aloud language"/);
  assert.doesNotMatch(readAloudBar, /waveform|duration|0:00/i);

  assert.match(hook, /fetchSpeechAudio: synthesizeMessageSpeech/);
  assert.match(hook, /window\.addEventListener\('pagehide'/);
  assert.match(messagesPage, /useMessageSpeech\(activeKey\)/);
  assert.match(messagesPage, /detectedSourceLang: result\.detectedSourceLang \|\| null/);
  assert.match(messagesPage, /onReadAloud=\{messageSpeech\.openForMessage\}/);

  assert.match(routes, /allowedRoles=\{\['farmer', 'buyer', 'stakeholder'\]\}[\s\S]*?path="\/messages"/);
  assert.match(backendRoutes, /router\.post\('\/speech', requireAuth,[\s\S]*?synthesizeMessageSpeech\)/);
});

test('automatic language detection and accurate speech preparation handle all five accuracy benchmark messages', () => {
  const cases = [
    {
      label: 'Cebuano',
      text: 'Maayong buntag, tagpila ang repolyo kada kilo?',
      expectedLang: 'ceb',
      expectedSpoken: 'Maayong buntag, tagpila ang repolyo kada kilo?',
    },
    {
      label: 'Tagalog',
      text: 'Magkano po ang isang kilo ng repolyo?',
      expectedLang: 'tl',
      expectedSpoken: 'Magkano po ang isang kilo ng repolyo?',
    },
    {
      label: 'English',
      text: 'How much is one kilogram of cabbage?',
      expectedLang: 'en',
      expectedSpoken: 'How much is one kilogram of cabbage?',
    },
    {
      label: 'Mixed language',
      text: 'Boss, available pa ang 50 kg nga cabbage?',
      expectedLang: 'ceb',
      expectedSpoken: 'Boss, available pa ang 50 kilo nga cabbage?',
    },
    {
      label: 'Numbers and currency',
      text: 'Ang presyo kay ₱45 kada kilo, unya 100 kg ang available.',
      expectedLang: 'ceb',
      expectedSpoken: 'Ang presyo kay 45 pesos kada kilo, unya 100 kilo ang available.',
    },
  ];

  for (const sample of cases) {
    const detected = detectMessageLanguage(sample.text);
    assert.equal(detected, sample.expectedLang, `${sample.label} language detection`);
    const spoken = prepareTextForSpeech(sample.text, detected);
    assert.equal(spoken, sample.expectedSpoken, `${sample.label} spoken preparation`);
  }

  // English currency and unit formatting preserve singular/plural accuracy without adding commentary.
  assert.equal(
    prepareTextForSpeech('Total is ₱1,250 for 1 kg tomato and 25 kg cabbage.', 'en'),
    'Total is 1,250 pesos for 1 kilogram tomato and 25 kilograms cabbage.',
  );

  // Strips raw HTML tags while preserving punctuation and exact message meaning.
  assert.equal(
    prepareTextForSpeech('<b>Maayong buntag</b>, naa pa?<br/>50 kg available.', 'ceb'),
    'Maayong buntag, naa pa? 50 kilo available.',
  );
});

test('long messages are read completely in sequential chunks at a comfortable 40+ pace without skipping words', () => {
  const voices = [
    { name: 'English Local', lang: 'en-PH', localService: true, default: true },
  ];
  const speechApi = createFakeSpeechApi(voices);
  const controller = createMessageSpeechController({
    speechApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: null,
  });

  const longMessage = 'Good morning, fresh cabbage is ready for harvest today. We have 50 kg of Grade A cabbage at ₱45 per kg, plus 30 kg of tomatoes and 20 kg of carrots ready for morning delivery to Mandaue City. Please confirm your quantity soon.';
  const prepared = prepareTextForSpeech(longMessage, 'en');
  const expectedChunks = splitSpeechText(prepared, 180);
  assert.ok(expectedChunks.length >= 2);

  controller.play({
    messageId: 'msg-long',
    text: longMessage,
    language: 'en',
    sourceMode: 'original',
  });

  assert.equal(speechApi.spoken.length, 1);
  assert.equal(speechApi.spoken[0].rate, COMFORTABLE_SPEECH_RATE);
  assert.equal(COMFORTABLE_SPEECH_RATE, 0.92);
  assert.equal(COMFORTABLE_AUDIO_PLAYBACK_RATE, 0.94);

  // Advance through every chunk; status stays playing until final chunk finishes.
  for (let i = 0; i < expectedChunks.length - 1; i += 1) {
    speechApi.spoken[i].onend?.();
    assert.equal(controller.getState().status, 'playing');
    assert.equal(speechApi.spoken.length, i + 2);
  }
  speechApi.spoken.at(-1).onend?.();
  assert.equal(controller.getState().status, 'ended');
  assert.equal(speechApi.spoken.map((u) => u.text).join(' '), prepared);
});

test('voice selection always prioritizes female AI voices and avoids male/robotic voices when female AI fallback is available', async () => {
  assert.equal(classifyVoiceGender({ name: 'Microsoft David - English (United States)' }), 'male');
  assert.equal(classifyVoiceGender({ name: 'Microsoft Angelo Online (Natural) - Filipino (Philippines)' }), 'male');
  assert.equal(classifyVoiceGender({ name: 'Microsoft Zira - English (United States)' }), 'female');
  assert.equal(classifyVoiceGender({ name: 'Microsoft Blessica Online (Natural) - Filipino (Philippines)' }), 'female');
  assert.equal(classifyVoiceGender({ name: 'Google US English' }), 'female');
  assert.equal(isFemaleAiVoice({ name: 'Google US English' }), true);
  assert.equal(isFemaleAiVoice({ name: 'Microsoft Blessica Online (Natural) - Filipino (Philippines)' }), true);
  assert.equal(isFemaleAiVoice({ name: 'Microsoft Rosa Online (Natural) - English (Philippines)' }), true);
  assert.equal(isFemaleAiVoice({ name: 'Microsoft Zira - English (United States)' }), false);
  assert.equal(isFemaleAiVoice({ name: 'Microsoft David - English (United States)' }), false);

  const windowsVoices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, default: true },
    { name: 'Microsoft Mark - English (United States)', lang: 'en-US', localService: true, default: false },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, default: false },
    { name: 'Google US English', lang: 'en-US', localService: false, default: false },
    { name: 'Microsoft Angelo Online (Natural) - Filipino (Philippines)', lang: 'fil-PH', localService: false, default: false },
    { name: 'Microsoft Blessica Online (Natural) - Filipino (Philippines)', lang: 'fil-PH', localService: false, default: false },
  ];
  assert.equal(findCompatibleVoice(windowsVoices, 'en')?.name, 'Google US English');
  assert.equal(findCompatibleVoice(windowsVoices, 'tl')?.name, 'Microsoft Blessica Online (Natural) - Filipino (Philippines)');

  // When a device only exposes male or legacy SAPI voices, controller uses the female AI audio stream instead.
  FakeAudio.instances = [];
  const legacySapiApi = createFakeSpeechApi([
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, default: true },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, default: false },
  ]);
  const fallbackCalls = [];
  const controller = createMessageSpeechController({
    speechApi: legacySapiApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: FakeAudio,
    fetchSpeechAudio: async (text, language) => {
      fallbackCalls.push({ text, language });
      return {
        audioBase64: Buffer.from('female-ai-mp3').toString('base64'),
        mimeType: 'audio/mpeg',
        effectiveLanguage: language,
        fallbackVoice: null,
      };
    },
  });

  controller.play({
    messageId: 'msg-en-female',
    text: 'How much is one kilogram of cabbage?',
    language: 'en',
    sourceMode: 'translated',
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(legacySapiApi.spoken.length, 0);
  assert.equal(fallbackCalls.length, 1);
  assert.equal(controller.getState().engine, 'audio');
  assert.equal(controller.getState().status, 'playing');

  // If backend audio fails offline, gracefully fall back to local female Web Speech voice (Microsoft Zira, not David).
  const offlineController = createMessageSpeechController({
    speechApi: legacySapiApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: FakeAudio,
    fetchSpeechAudio: async () => {
      throw new Error('offline');
    },
  });
  offlineController.play({
    messageId: 'msg-en-offline',
    text: 'Fresh garlic available today.',
    language: 'en',
    sourceMode: 'translated',
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(legacySapiApi.spoken.length, 1);
  assert.equal(legacySapiApi.spoken[0].voice.name, 'Microsoft Zira - English (United States)');
  assert.equal(offlineController.getState().engine, 'speech');
  assert.equal(offlineController.getState().status, 'playing');

  assert.equal(detectMessageLanguage('tagpila inyong presyo sa ahos, sibuyas, bombay?'), 'ceb');
  // Strong Cebuano lexical markers must not be overridden when Google auto-detect mislabels Cebuano as Tagalog.
  assert.equal(detectMessageLanguage('boss 1k ako kwarta', 'tl'), 'ceb');
  assert.equal(detectMessageLanguage('tagpila inyong presyo sa ahos, sibuyas, bombay?', 'tl'), 'ceb');

  // If a remote Web Speech female AI voice fails, controller falls back seamlessly to the female AI audio stream.
  const failingRemoteApi = createFakeSpeechApi([
    { name: 'Google US English', lang: 'en-US', localService: false, default: false },
  ]);
  const errorFallbackCalls = [];
  const resilientController = createMessageSpeechController({
    speechApi: failingRemoteApi,
    UtteranceCtor: FakeUtterance,
    AudioCtor: FakeAudio,
    fetchSpeechAudio: async (text, language) => {
      errorFallbackCalls.push({ text, language });
      return {
        audioBase64: Buffer.from('female-ai-fallback').toString('base64'),
        mimeType: 'audio/mpeg',
        effectiveLanguage: language,
        fallbackVoice: null,
      };
    },
  });
  resilientController.play({
    messageId: 'msg-remote-err',
    text: 'How much is garlic per kilo?',
    language: 'en',
    sourceMode: 'translated',
  });
  failingRemoteApi.spoken[0].onerror?.({ error: 'network' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(errorFallbackCalls.length, 1);
  assert.equal(resilientController.getState().engine, 'audio');
  assert.equal(resilientController.getState().status, 'playing');

  const [bubble, readAloudBar, messagesPage, translateService, messagesRoute] = await Promise.all([
    readFile(new URL('../src/components/messages/MessageBubble.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/messages/MessageReadAloudBar.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/messages/MessagesPage.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/services/translateService.js', import.meta.url), 'utf8'),
    readFile(new URL('../backend/src/routes/messages.routes.js', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(bubble, /const canTranslate = !isMine/);
  assert.match(bubble, /Retry/);
  assert.match(readAloudBar, /onTranslateToLanguage\(message, nextLanguage, detectedOriginalLang\)/);
  assert.match(readAloudBar, /selectionMatchesCurrentTranslation/);
  assert.match(readAloudBar, /Retry/);
  assert.match(messagesPage, /translationRequestTokensRef/);
  assert.match(translateService, /harvestlink_translate_v2_/);
  assert.match(translateService, /sl: effectiveSource/);
  assert.match(messagesRoute, /router\.post\('\/translate'/);
});

test('translation service falls back across backend proxy, dict-chrome-ex, and MyMemory when gtx is rate-limited', async () => {
  assert.deepEqual(
    parseGoogleSingleResponse([[['Magkano po?', 'Tagpila?']], null, 'ceb'], 'auto'),
    { translated: 'Magkano po?', detectedSourceLang: 'ceb' },
  );
  assert.deepEqual(
    parseDictChromeResponse([['How much is garlic?', 'ceb']], 'auto'),
    { translated: 'How much is garlic?', detectedSourceLang: 'ceb' },
  );
  assert.deepEqual(
    parseDictChromeResponse(['Magkano ang bawang?'], 'ceb'),
    { translated: 'Magkano ang bawang?', detectedSourceLang: 'ceb' },
  );
  assert.deepEqual(
    parseMyMemoryResponse({ responseStatus: 200, quotaFinished: false, responseData: { translatedText: 'How much?' } }, 'ceb'),
    { translated: 'How much?', detectedSourceLang: 'ceb' },
  );
  assert.equal(
    parseMyMemoryResponse({ responseStatus: 200, quotaFinished: false, responseData: { translatedText: 'MYMEMORY WARNING: limit' } }, 'ceb'),
    null,
  );

  // 1. Direct gtx fails (429) -> backend proxy succeeds.
  let backendCalls = 0;
  const viaBackend = await translateText('tagpila ang ahos?', 'tl', {
    sourceLang: 'ceb',
    skipCache: true,
    fetchImpl: async () => ({ ok: false, status: 429 }),
    translateViaBackend: async (text, targetLang, sourceLang) => {
      backendCalls += 1;
      assert.equal(text, 'tagpila ang ahos?');
      assert.equal(targetLang, 'tl');
      assert.equal(sourceLang, 'ceb');
      return { translated: 'magkano ang bawang?', detectedSourceLang: 'ceb' };
    },
  });
  assert.equal(backendCalls, 1);
  assert.deepEqual(viaBackend, { translated: 'magkano ang bawang?', detectedSourceLang: 'ceb' });

  // 2. Direct gtx + backend fail -> dict-chrome-ex succeeds.
  const viaDict = await translateText('naa kay kamatis?', 'en', {
    sourceLang: 'ceb',
    skipCache: true,
    translateViaBackend: async () => null,
    fetchImpl: async (url) => {
      if (url.includes('clients5.google.com')) {
        return { ok: true, status: 200, json: async () => ['do you have tomatoes?'] };
      }
      return { ok: false, status: 429 };
    },
  });
  assert.deepEqual(viaDict, { translated: 'do you have tomatoes?', detectedSourceLang: 'ceb' });

  // 3. All Google endpoints fail -> MyMemory succeeds.
  const viaMyMemory = await translateText('maayong buntag sir', 'en', {
    sourceLang: 'ceb',
    skipCache: true,
    translateViaBackend: async () => null,
    fetchImpl: async (url) => {
      if (url.includes('mymemory.translated.net')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            responseStatus: 200,
            quotaFinished: false,
            responseData: { translatedText: 'Good morning sir' },
          }),
        };
      }
      return { ok: false, status: 429 };
    },
  });
  assert.deepEqual(viaMyMemory, { translated: 'Good morning sir', detectedSourceLang: 'ceb' });

  // 4. Backend helper cascades through gtx -> tw-ob -> dict -> MyMemory and caches result.
  const backendUrls = [];
  const backendRes = await translateChatMessage('tagpila ang sibuyas?', 'tl', {
    sourceLang: 'ceb',
    fetchImpl: async (url) => {
      backendUrls.push(url);
      if (url.includes('client=tw-ob')) {
        return { ok: true, status: 200, json: async () => [[['magkano ang sibuyas?', 'tagpila ang sibuyas?']], null, 'ceb'] };
      }
      return { ok: false, status: 429 };
    },
  });
  assert.deepEqual(backendRes, { translated: 'magkano ang sibuyas?', detectedSourceLang: 'ceb' });
  assert.equal(backendUrls.length, 2);
});


