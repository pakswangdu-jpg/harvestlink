import { useCallback, useEffect, useRef, useState } from 'react';

export function getSpeechRecognitionConstructor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function resolveRecognitionLocale(language = 'en') {
  const normalized = String(language || 'en').trim().toLowerCase();
  if (normalized === 'tl' || normalized === 'fil' || normalized === 'ceb') {
    return 'fil-PH';
  }
  if (normalized === 'en') {
    return 'en-PH';
  }
  if (/^[a-z]{2,3}-[a-z]{2}$/i.test(normalized)) {
    return language;
  }
  return 'en-PH';
}

export function getSpeechLanguageLabel(language = 'en') {
  const normalized = String(language || 'en').trim().toLowerCase();
  if (normalized === 'tl' || normalized === 'fil') return 'Filipino';
  if (normalized === 'ceb') return 'Cebuano / Filipino';
  return 'English';
}

export function mergeDictatedText(existingText, addition) {
  const cleanAddition = String(addition || '').trim();
  if (!cleanAddition) return String(existingText || '');
  const base = String(existingText || '');
  if (!base.trim()) return cleanAddition;
  return /\s$/.test(base) ? `${base}${cleanAddition}` : `${base} ${cleanAddition}`;
}

export function mapSpeechErrorMessage(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow microphone permission in your browser and try again.';
    case 'audio-capture':
      return 'No microphone was detected. Connect a microphone and try again.';
    case 'no-speech':
      return 'No speech detected. Speak clearly near your microphone and try again.';
    case 'network':
      return 'Voice typing needs an active internet connection in this browser.';
    case 'language-not-supported':
      return 'The selected voice language is not supported by this browser.';
    default:
      return 'Voice typing stopped unexpectedly. Please try again.';
  }
}

export function useVoiceDictation({ language = 'en', onFinalTranscript, onError } = {}) {
  const supported = Boolean(getSpeechRecognitionConstructor());
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef(null);
  const interimRef = useRef('');
  const fallbackAttemptedRef = useRef(false);
  const onFinalTranscriptRef = useRef(onFinalTranscript);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onFinalTranscriptRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const flushInterim = useCallback(() => {
    const pending = interimRef.current.trim();
    interimRef.current = '';
    setInterimTranscript('');
    if (pending) {
      onFinalTranscriptRef.current?.(pending);
    }
    return pending;
  }, []);

  const stop = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      setIsListening(false);
      return flushInterim();
    }
    try {
      recognition.stop();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      return flushInterim();
    }
    return interimRef.current.trim();
  }, [flushInterim]);

  const abort = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    interimRef.current = '';
    setInterimTranscript('');
    setIsListening(false);
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors on already-stopped instances.
      }
    }
  }, []);

  const startWithLocale = useCallback((initialLocale) => {
    const launch = (locale) => {
      const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
      if (!SpeechRecognitionCtor) {
        onErrorRef.current?.('Voice typing is not supported in this browser. Try Chrome or Edge.');
        return false;
      }

      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors.
        }
        recognitionRef.current = null;
      }

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = locale;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        const startIndex = Number.isInteger(event.resultIndex) ? event.resultIndex : 0;

        for (let i = startIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = String(result?.[0]?.transcript || '');
          if (!transcript) continue;
          if (result.isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }

        const cleanedFinal = finalChunk.trim();
        const cleanedInterim = interimChunk.trim();

        if (cleanedFinal) {
          interimRef.current = cleanedInterim;
          setInterimTranscript(cleanedInterim);
          onFinalTranscriptRef.current?.(cleanedFinal);
        } else {
          interimRef.current = cleanedInterim;
          setInterimTranscript(cleanedInterim);
        }
      };

      recognition.onerror = (event) => {
        const code = event?.error;
        if (code === 'aborted') return;
        if (code === 'language-not-supported' && !fallbackAttemptedRef.current && locale !== 'en-US') {
          fallbackAttemptedRef.current = true;
          recognitionRef.current = null;
          launch('en-US');
          return;
        }
        onErrorRef.current?.(mapSpeechErrorMessage(code));
      };

      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
          flushInterim();
          setIsListening(false);
        }
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
        return true;
      } catch {
        recognitionRef.current = null;
        setIsListening(false);
        onErrorRef.current?.('Unable to start microphone. Please try again.');
        return false;
      }
    };

    return launch(initialLocale);
  }, [flushInterim]);

  const start = useCallback(() => {
    fallbackAttemptedRef.current = false;
    interimRef.current = '';
    setInterimTranscript('');
    return startWithLocale(resolveRecognitionLocale(language));
  }, [language, startWithLocale]);

  const toggle = useCallback(() => {
    if (isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, start, stop]);

  useEffect(() => () => {
    abort();
  }, [abort]);

  return {
    supported,
    isListening,
    interimTranscript,
    start,
    stop,
    abort,
    toggle,
  };
}
