import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Pause, Play, RotateCcw, Square, Volume2, X } from 'lucide-react';
import {
  detectMessageLanguage,
  normalizeTtsLanguage,
  resolveDefaultSpeechLanguage,
  TTS_CEBUANO_FALLBACK_NOTICE,
  TTS_LANGUAGES,
  TTS_UNAVAILABLE_MESSAGE,
} from '../../utils/messageSpeech';

export default function MessageReadAloudBar({
  message,
  isMine,
  translation,
  speech,
  onTranslateToLanguage = null,
}) {
  const isTranslating = Boolean(translation?.visible && translation?.loading);
  const hasTranslation = Boolean(
    translation?.visible
    && !translation?.loading
    && !translation?.error
    && translation?.text?.trim(),
  );
  const translationError = Boolean(translation?.visible && !translation?.loading && translation?.error);
  const translationKey = hasTranslation ? `${translation.lang}:${translation.text}` : '';
  const detectedOriginalLang = detectMessageLanguage(message.text, translation?.detectedSourceLang);

  // Stores the user's explicit Read Aloud selection scoped to the active translation state,
  // so fresh translations auto-sync cleanly while manual switches never snap back.
  const [selection, setSelection] = useState(null);

  const selectionMatchesCurrentTranslation = Boolean(
    selection && selection.translationKey === translationKey,
  );
  const isPendingSelection = Boolean(
    selection && selection.translationKey.startsWith('pending:'),
  );

  const effectiveSourceMode = hasTranslation
    ? (selectionMatchesCurrentTranslation ? selection.mode : 'translated')
    : 'original';

  const defaultLanguage = resolveDefaultSpeechLanguage({
    sourceMode: effectiveSourceMode,
    translation,
    text: message.text,
  });

  const selectedLanguage = isTranslating && translation?.lang
    ? normalizeTtsLanguage(translation.lang) || defaultLanguage
    : selectionMatchesCurrentTranslation
      ? selection.language
      : (!hasTranslation && translationError && isPendingSelection)
        ? selection.language
        : defaultLanguage;

  const textToSpeak = effectiveSourceMode === 'translated' ? translation.text : message.text;

  const isCurrentMessage = speech.playback.speakingMessageId === message.id;
  const status = isCurrentMessage ? speech.playback.status : 'idle';
  const isLoading = status === 'loading';
  const isPlaying = status === 'playing';
  const isPaused = status === 'paused';
  const isEnded = status === 'ended';

  const validationMessage = !speech.supported
    ? TTS_UNAVAILABLE_MESSAGE
    : speech.playback.errorMessage || '';

  const voiceNotice = !validationMessage && translationError
    ? 'Translation is currently unavailable. Playing the original message.'
    : !validationMessage && isCurrentMessage && speech.playback.voiceNotice
      ? speech.playback.voiceNotice
      : !validationMessage && selectedLanguage === 'ceb' && speech.voicesReady && !speech.voiceAvailability.ceb
        ? TTS_CEBUANO_FALLBACK_NOTICE
        : '';

  const handleSelectSourceMode = (nextMode) => {
    if (nextMode === effectiveSourceMode) return;
    speech.stop({ clearCache: true });
    const nextLanguage = nextMode === 'original'
      ? detectedOriginalLang
      : normalizeTtsLanguage(translation?.lang) || defaultLanguage;
    setSelection({ mode: nextMode, language: nextLanguage, translationKey });
  };

  const handleSelectLanguage = (event) => {
    const nextLanguage = normalizeTtsLanguage(event.target.value) || event.target.value;
    speech.stop({ clearCache: true });

    if (!onTranslateToLanguage) {
      setSelection({ mode: effectiveSourceMode, language: nextLanguage, translationKey });
      return;
    }

    // Selecting the message's original language switches cleanly to the exact Original text.
    if (nextLanguage === detectedOriginalLang) {
      setSelection({ mode: 'original', language: nextLanguage, translationKey });
      return;
    }

    // If a translation for the chosen language is already visible, switch directly to it.
    if (hasTranslation && normalizeTtsLanguage(translation?.lang) === nextLanguage) {
      setSelection({ mode: 'translated', language: nextLanguage, translationKey });
      return;
    }

    // Otherwise, translate the message to the newly selected language so Read Aloud speaks
    // the translated text in that language's female AI voice.
    setSelection({ mode: 'translated', language: nextLanguage, translationKey: `pending:${nextLanguage}` });
    onTranslateToLanguage(message, nextLanguage, detectedOriginalLang);
  };

  const handlePlay = () => {
    speech.play({
      messageId: message.id,
      text: textToSpeak,
      language: selectedLanguage,
      sourceMode: effectiveSourceMode,
    });
  };

  const statusText = isTranslating
    ? 'Translating'
    : isLoading
      ? 'Loading'
      : isPlaying
        ? 'Playing'
        : isPaused
          ? 'Paused'
          : isEnded
            ? 'Finished'
            : '';

  const barRef = useRef(null);

  useEffect(() => {
    barRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, []);

  return (
    <div
      ref={barRef}
      role="region"
      aria-label="Read aloud controls"
      className={`messages-tts-bar mt-1.5 w-full max-w-[360px] rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 py-2.5 text-[var(--text)] shadow-sm ${isMine ? 'ml-auto' : 'mr-auto'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
          <Volume2 size={14} className="shrink-0 text-[var(--green-700)]" aria-hidden="true" />
          <span>Read Aloud</span>
          {statusText ? (
            <span className="rounded-full bg-[var(--soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]" role="status">
              {statusText}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={speech.close}
          aria-label="Close Read Aloud"
          title="Close Read Aloud"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--text)]"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {speech.supported ? (
        <>
          {hasTranslation ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Choose text to read aloud">
              <button
                type="button"
                aria-pressed={effectiveSourceMode === 'original'}
                onClick={() => handleSelectSourceMode('original')}
                className={`min-h-8 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
                  effectiveSourceMode === 'original'
                    ? 'border-[var(--green-700)] bg-[var(--green-100)] text-[var(--green-800)]'
                    : 'border-[var(--line)] bg-[var(--soft)] text-[var(--text-secondary)] hover:text-[var(--text)]'
                }`}
              >
                Original
              </button>
              <button
                type="button"
                aria-pressed={effectiveSourceMode === 'translated'}
                onClick={() => handleSelectSourceMode('translated')}
                className={`min-h-8 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
                  effectiveSourceMode === 'translated'
                    ? 'border-[var(--green-700)] bg-[var(--green-100)] text-[var(--green-800)]'
                    : 'border-[var(--line)] bg-[var(--soft)] text-[var(--text-secondary)] hover:text-[var(--text)]'
                }`}
              >
                Translated
              </button>
            </div>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {isLoading || isTranslating ? (
              <>
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border-0 bg-[var(--green-700)] px-3 text-[13px] font-semibold text-white opacity-80"
                >
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  <span>{isTranslating ? 'Translating…' : 'Loading…'}</span>
                </button>
                {isLoading ? (
                  <button
                    type="button"
                    onClick={speech.stop}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--soft)] px-3 text-[13px] font-semibold text-[var(--text)] hover:bg-[var(--panel-subtle)]"
                  >
                    <Square size={13} aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : null}
              </>
            ) : isPlaying ? (
              <>
                {speech.canPauseResume ? (
                  <button
                    type="button"
                    onClick={speech.pause}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border-0 bg-[var(--green-700)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--green-800)]"
                  >
                    <Pause size={15} aria-hidden="true" />
                    <span>Pause</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={speech.stop}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--soft)] px-3 text-[13px] font-semibold text-[var(--text)] hover:bg-[var(--panel-subtle)]"
                >
                  <Square size={13} aria-hidden="true" />
                  <span>Stop</span>
                </button>
              </>
            ) : isPaused ? (
              <>
                <button
                  type="button"
                  onClick={speech.resume}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border-0 bg-[var(--green-700)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--green-800)]"
                >
                  <Play size={15} aria-hidden="true" />
                  <span>Resume</span>
                </button>
                <button
                  type="button"
                  onClick={speech.stop}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--soft)] px-3 text-[13px] font-semibold text-[var(--text)] hover:bg-[var(--panel-subtle)]"
                >
                  <Square size={13} aria-hidden="true" />
                  <span>Stop</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handlePlay}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border-0 bg-[var(--green-700)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--green-800)]"
              >
                {isEnded ? <RotateCcw size={14} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                <span>{isEnded ? 'Replay' : 'Play'}</span>
              </button>
            )}

            <select
              aria-label="Read aloud language"
              value={selectedLanguage}
              onChange={handleSelectLanguage}
              className="min-h-9 min-w-[140px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--soft)] px-2.5 text-[12.5px] font-medium text-[var(--text)] focus:border-[var(--green-700)] focus:outline-none"
            >
              {TTS_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
        </>
      ) : null}

      {voiceNotice ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] leading-snug text-[var(--muted)]">
          <p className="m-0">{voiceNotice}</p>
          {translationError && onTranslateToLanguage ? (
            <button
              type="button"
              onClick={() => onTranslateToLanguage(message, selectedLanguage, detectedOriginalLang)}
              className="border-0 bg-transparent p-0 text-[12px] font-semibold text-[var(--green-700)] hover:underline"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {validationMessage ? (
        <p
          role="alert"
          className="mt-2 flex items-start gap-2 rounded-lg border border-[var(--line)] bg-[var(--soft)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--text-secondary)]"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0 text-[var(--amber-700)]" aria-hidden="true" />
          <span>{validationMessage}</span>
        </p>
      ) : null}
    </div>
  );
}
