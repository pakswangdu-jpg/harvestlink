import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { synthesizeMessageSpeech } from '../services/messageService';
import {
  createMessageSpeechController,
  getVoiceAvailabilityByLanguage,
  isAudioPlaybackSupported,
  isSpeechSynthesisSupported,
  supportsPauseResume,
} from '../utils/messageSpeech';

const INITIAL_PLAYBACK_STATE = {
  status: 'idle',
  engine: null,
  speakingMessageId: null,
  speakingSourceMode: null,
  speakingLanguage: null,
  voiceNotice: '',
  errorMessage: '',
};

export function useMessageSpeech(conversationKey) {
  const webSpeechSupported = isSpeechSynthesisSupported();
  const audioFallbackSupported = isAudioPlaybackSupported();
  const supported = webSpeechSupported || audioFallbackSupported;
  const webSpeechPauseSupported = supportsPauseResume();
  const [openTarget, setOpenTarget] = useState(null);
  const [playback, setPlayback] = useState(INITIAL_PLAYBACK_STATE);
  const [voices, setVoices] = useState(() => {
    if (!webSpeechSupported) return [];
    try {
      return window.speechSynthesis.getVoices() || [];
    } catch {
      return [];
    }
  });
  const [voicesReady, setVoicesReady] = useState(() => voices.length > 0);
  const controllerRef = useRef(null);

  const getController = useCallback(() => {
    if (!controllerRef.current) {
      controllerRef.current = createMessageSpeechController({
        fetchSpeechAudio: synthesizeMessageSpeech,
        onStateChange: (nextState) => setPlayback(nextState),
      });
    }
    return controllerRef.current;
  }, []);

  useEffect(() => {
    if (!webSpeechSupported || typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    const synth = window.speechSynthesis;
    const syncVoices = () => {
      try {
        const nextVoices = synth.getVoices() || [];
        setVoices(nextVoices);
        if (nextVoices.length > 0) setVoicesReady(true);
      } catch {
        setVoices([]);
      }
    };

    const fallbackTimer = window.setTimeout(() => {
      syncVoices();
      setVoicesReady(true);
    }, 600);

    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', syncVoices);
      return () => {
        window.clearTimeout(fallbackTimer);
        synth.removeEventListener('voiceschanged', syncVoices);
      };
    }

    const previousHandler = synth.onvoiceschanged;
    synth.onvoiceschanged = syncVoices;
    return () => {
      window.clearTimeout(fallbackTimer);
      if (synth.onvoiceschanged === syncVoices) {
        synth.onvoiceschanged = previousHandler || null;
      }
    };
  }, [webSpeechSupported]);

  const stop = useCallback((options) => {
    controllerRef.current?.stop(options);
  }, []);

  const openForMessage = useCallback((messageId) => {
    if (!messageId) return;
    controllerRef.current?.stop({ clearCache: true });
    setOpenTarget({ conversationKey, messageId });
  }, [conversationKey]);

  const close = useCallback(() => {
    controllerRef.current?.stop({ clearCache: true });
    setOpenTarget(null);
  }, []);

  const play = useCallback(({ messageId, text, language, sourceMode }) => {
    if (webSpeechSupported && typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        const latestVoices = window.speechSynthesis.getVoices() || [];
        if (latestVoices.length) {
          setVoices(latestVoices);
          setVoicesReady(true);
        }
      } catch {
        // Ignore voice refresh errors.
      }
    }
    return getController().play({ messageId, text, language, sourceMode });
  }, [webSpeechSupported, getController]);

  const pause = useCallback(() => {
    controllerRef.current?.pause();
  }, []);

  const resume = useCallback(() => {
    controllerRef.current?.resume();
  }, []);

  // Stop speech whenever switching conversations or leaving the Messages page.
  useEffect(() => {
    controllerRef.current?.stop({ clearCache: true });
  }, [conversationKey]);

  useEffect(() => {
    const handleLeavePage = () => {
      controllerRef.current?.stop({ clearCache: true });
    };
    window.addEventListener('pagehide', handleLeavePage);
    window.addEventListener('beforeunload', handleLeavePage);
    return () => {
      window.removeEventListener('pagehide', handleLeavePage);
      window.removeEventListener('beforeunload', handleLeavePage);
      controllerRef.current?.stop({ clearCache: true });
    };
  }, []);

  const openMessageId = openTarget?.conversationKey === conversationKey ? openTarget.messageId : null;
  const voiceAvailability = useMemo(
    () => getVoiceAvailabilityByLanguage(voices),
    [voices],
  );
  const canPauseResume = playback.engine === 'audio' ? true : webSpeechPauseSupported;

  return {
    supported,
    canPauseResume,
    voicesReady,
    voiceAvailability,
    openMessageId,
    playback,
    openForMessage,
    close,
    play,
    pause,
    resume,
    stop,
  };
}
