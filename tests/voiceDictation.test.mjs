import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getSpeechLanguageLabel,
  mapSpeechErrorMessage,
  mergeDictatedText,
  resolveRecognitionLocale,
} from '../src/hooks/useVoiceDictation.js';

test('resolveRecognitionLocale maps HarvestLink chat languages to accurate Philippine locales', () => {
  assert.equal(resolveRecognitionLocale('en'), 'en-PH');
  assert.equal(resolveRecognitionLocale('tl'), 'fil-PH');
  assert.equal(resolveRecognitionLocale('ceb'), 'fil-PH');
  assert.equal(resolveRecognitionLocale('en-US'), 'en-US');
  assert.equal(resolveRecognitionLocale(''), 'en-PH');
});

test('mergeDictatedText appends spoken phrases with clean spacing and no double spaces', () => {
  assert.equal(mergeDictatedText('', '  Hello farmer  '), 'Hello farmer');
  assert.equal(mergeDictatedText('Hello farmer', 'how much is cabbage'), 'Hello farmer how much is cabbage');
  assert.equal(mergeDictatedText('Hello farmer ', 'today?'), 'Hello farmer today?');
  assert.equal(mergeDictatedText('Hello farmer', '   '), 'Hello farmer');
});

test('getSpeechLanguageLabel and mapSpeechErrorMessage return clear labels and errors', () => {
  assert.equal(getSpeechLanguageLabel('en'), 'English');
  assert.equal(getSpeechLanguageLabel('tl'), 'Filipino');
  assert.equal(getSpeechLanguageLabel('ceb'), 'Cebuano / Filipino');
  assert.match(mapSpeechErrorMessage('not-allowed'), /Microphone access was blocked/i);
  assert.match(mapSpeechErrorMessage('audio-capture'), /No microphone was detected/i);
  assert.match(mapSpeechErrorMessage('no-speech'), /No speech detected/i);
});
