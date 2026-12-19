import React, { useState, useRef, useEffect } from 'react';
import {
  Mic,
  Square,
  Volume2,
  VolumeX,
  Send,
  FileUp,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Loader2,
  FileText,
  Sparkles,
  Plus,
} from 'lucide-react';
import {
  ClinicalSummary,
  DigitizedDocument,
  ExtractedMedication,
  IntakeMessage,
  IntakeMode,
  PatientProfile,
  VitalEntry,
} from '../types';
import { NATIVE_LANGUAGES, SPECIALTY_CATEGORIES } from '../data/vadodara';

interface CaseIntakeViewProps {
  profile: PatientProfile;
  onUpdateProfile: (profile: PatientProfile) => void;
  mode: IntakeMode;
  onChangeMode: (mode: IntakeMode) => void;
  messages: IntakeMessage[];
  onChangeMessages: React.Dispatch<React.SetStateAction<IntakeMessage[]>>;
  digitizedDocs: DigitizedDocument[];
  onChangeDigitizedDocs: React.Dispatch<React.SetStateAction<DigitizedDocument[]>>;
  summary: ClinicalSummary | null;
  onChangeSummary: (summary: ClinicalSummary | null) => void;
  vitals: VitalEntry[];
  onProceedToBooking: () => void;
  onAddMedicationsToReminders: (meds: ExtractedMedication[]) => void;
}

export const CaseIntakeView: React.FC<CaseIntakeViewProps> = ({
  profile,
  onUpdateProfile,
  mode,
  onChangeMode,
  messages,
  onChangeMessages,
  digitizedDocs,
  onChangeDigitizedDocs,
  summary,
  onChangeSummary,
  vitals,
  onProceedToBooking,
  onAddMedicationsToReminders,
}) => {
  const [inputText, setInputText] = useState('');
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [isDigitizing, setIsDigitizing] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [audioStatus, setAudioStatus] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [stageLabel, setStageLabel] = useState<string>('Ready to begin');
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [redFlagReason, setRedFlagReason] = useState<string>('');
  const [isReadyToSummarize, setIsReadyToSummarize] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCooldown, setRetryCooldown] = useState<number>(0);
  const [lastFailedIntakeHistory, setLastFailedIntakeHistory] = useState<IntakeMessage[] | null>(null);
  const [medsAddedFeedback, setMedsAddedFeedback] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [consentHighlight, setConsentHighlight] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<{ stop: () => void; abort?: () => void } | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioBlobUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsCacheRef = useRef<Map<string, { audioBase64: string; mimeType: string }>>(new Map());
  const ttsQuotaResetAtRef = useRef<number>(0);
  const ttsQuotaMsgRef = useRef<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const consentCheckboxRef = useRef<HTMLInputElement | null>(null);
  const interviewSectionRef = useRef<HTMLElement | null>(null);
  const messagesRef = useRef<IntakeMessage[]>(messages);
  const isAiThinkingRef = useRef<boolean>(isAiThinking);
  const retryCooldownRef = useRef<number>(retryCooldown);

  messagesRef.current = messages;
  isAiThinkingRef.current = isAiThinking;
  retryCooldownRef.current = retryCooldown;

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    // Warm up async voice list so browser fallback voices are ready when needed
    window.speechSynthesis.getVoices();
    const handleVoicesChanged = () => {
      window.speechSynthesis.getVoices();
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', handleVoicesChanged);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', handleVoicesChanged);
    };
  }, []);

  useEffect(() => {
    if (retryCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setRetryCooldown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [retryCooldown]);

  const stopAudioPlayback = () => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.onended = null;
        activeSourceRef.current.stop();
        activeSourceRef.current.disconnect();
      } catch {
        // Ignore if already stopped
      }
      activeSourceRef.current = null;
    }
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.onended = null;
        currentAudioRef.current.onerror = null;
        currentAudioRef.current.pause();
        currentAudioRef.current.currentTime = 0;
      } catch {
        // Ignore cleanup errors
      }
      currentAudioRef.current = null;
    }
    if (audioBlobUrlRef.current) {
      URL.revokeObjectURL(audioBlobUrlRef.current);
      audioBlobUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }
    setSpeakingMessageId(null);
    setAudioStatus('idle');
  };

  const stopMicTracksAndTimer = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setRecordingSeconds(0);
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopAudioPlayback();
      if (speechRecRef.current) {
        try {
          speechRecRef.current.abort?.();
        } catch {
          // Ignore abort errors
        }
        speechRecRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore stop errors
        }
      }
      stopMicTracksAndTimer();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const ensureAudioUnlocked = () => {
    if (typeof window === 'undefined') return null;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  };

  const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
    const clean = base64.replace(/\s+/g, '');
    const binary = window.atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  };

  const selectedLanguage =
    NATIVE_LANGUAGES.find((l) => l.id === profile.preferredLanguage) ||
    NATIVE_LANGUAGES[0];
  const selectedLanguageRef = useRef(selectedLanguage);
  selectedLanguageRef.current = selectedLanguage;

  const speakWithBrowserFallback = (text: string, messageId: string, langCode: string): boolean => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return false;
    }
    const voices = window.speechSynthesis.getVoices();
    const baseLang = langCode.split('-')[0].toLowerCase();
    const matchingVoice = voices.find(
      (v) =>
        v.lang.toLowerCase() === langCode.toLowerCase() ||
        v.lang.toLowerCase().startsWith(`${baseLang}-`) ||
        v.lang.toLowerCase() === baseLang
    );
    // Allow browser fallback when a matching voice exists (or for English where browsers ship a default)
    if (!matchingVoice && baseLang !== 'en') {
      return false;
    }

    try {
      window.speechSynthesis.cancel();
      setSpeakingMessageId(messageId);
      setAudioStatus('playing');
      window.setTimeout(() => {
        try {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = matchingVoice?.lang || langCode;
          if (matchingVoice) {
            utterance.voice = matchingVoice;
          }
          utterance.rate = 0.95;
          utterance.onend = () => {
            setSpeakingMessageId(null);
            setAudioStatus('idle');
          };
          utterance.onerror = () => {
            setSpeakingMessageId(null);
            setAudioStatus('idle');
          };
          window.speechSynthesis.speak(utterance);
        } catch {
          setSpeakingMessageId(null);
          setAudioStatus('idle');
        }
      }, 60);
      return true;
    } catch {
      return false;
    }
  };

  const playAudioPayload = async (
    payload: { audioBase64: string; mimeType: string },
    messageId: string
  ) => {
    const buffer = base64ToArrayBuffer(payload.audioBase64);
    const ctx = ensureAudioUnlocked();

    // Primary: Web Audio API (reliable across desktop, mobile Safari, and sandboxed iframes after async fetch)
    if (ctx) {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        if (ctx.state === 'running') {
          const decoded = await ctx.decodeAudioData(buffer.slice(0));
          const source = ctx.createBufferSource();
          source.buffer = decoded;
          source.connect(ctx.destination);
          activeSourceRef.current = source;
          source.onended = () => {
            if (activeSourceRef.current === source) {
              activeSourceRef.current = null;
              setSpeakingMessageId(null);
              setAudioStatus('idle');
            }
          };
          setSpeakingMessageId(messageId);
          setAudioStatus('playing');
          source.start(0);
          return;
        }
      } catch {
        // Fall through to HTMLAudioElement Blob playback
      }
    }

    // Secondary: Blob URL HTMLAudioElement (avoids data-URI length limits)
    const blob = new Blob([buffer], { type: payload.mimeType || 'audio/wav' });
    const url = URL.createObjectURL(blob);
    audioBlobUrlRef.current = url;
    const audio = new Audio(url);
    currentAudioRef.current = audio;
    audio.onended = () => {
      if (currentAudioRef.current === audio) {
        stopAudioPlayback();
      }
    };
    audio.onerror = () => {
      if (currentAudioRef.current === audio) {
        stopAudioPlayback();
      }
    };
    setSpeakingMessageId(messageId);
    setAudioStatus('playing');
    await audio.play();
  };

  const playAudioText = async (text: string, messageId: string, isManualTrigger = false) => {
    // Clicking the active speaker button stops/cancels playback cleanly
    if (speakingMessageId === messageId && audioStatus !== 'idle') {
      stopAudioPlayback();
      return;
    }

    stopAudioPlayback();
    ensureAudioUnlocked();
    setErrorMsg(null);

    const cacheKey = `${selectedLanguage.ttsCode}::${text.trim()}`;
    const cached = ttsCacheRef.current.get(cacheKey);
    if (cached) {
      try {
        await playAudioPayload(cached, messageId);
        return;
      } catch {
        // Fall through to re-fetch or browser fallback if cached playback fails
      }
    }

    if (!isManualTrigger && ttsQuotaResetAtRef.current > Date.now()) {
      const usedFallback = speakWithBrowserFallback(text, messageId, selectedLanguage.ttsCode);
      if (!usedFallback) {
        setErrorMsg(
          ttsQuotaMsgRef.current ||
            `Cloud voice daily quota reached. Upgrade to a billing-enabled API key in Settings > Secrets, or enable a ${selectedLanguage.name} voice in your device settings.`
        );
      }
      return;
    }

    const controller = new AbortController();
    ttsAbortRef.current = controller;
    setSpeakingMessageId(messageId);
    setAudioStatus('loading');

    try {
      const res = await fetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          languageCode: selectedLanguage.ttsCode,
        }),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;

      if (!res.ok) {
        const isDaily =
          data.code === 'DAILY_QUOTA_EXCEEDED' ||
          Number(data.retryAfterSeconds || 0) > 300;
        if (isDaily) {
          const waitSec = Number(data.retryAfterSeconds || 3600);
          ttsQuotaResetAtRef.current = Date.now() + waitSec * 1000;
          ttsQuotaMsgRef.current =
            data.error ||
            `Cloud voice daily free-tier limit reached. Upgrade in Settings > Secrets for higher limits.`;
        }
        const usedFallback = speakWithBrowserFallback(text, messageId, selectedLanguage.ttsCode);
        if (!usedFallback) {
          stopAudioPlayback();
          setErrorMsg(
            data.error || `Unable to play audio in ${selectedLanguage.name}. Please try again.`
          );
        }
        return;
      }

      if (!data.audioBase64) {
        throw new Error('No audio returned by speech service.');
      }

      const payload = {
        audioBase64: String(data.audioBase64),
        mimeType: String(data.mimeType || 'audio/wav'),
      };
      ttsCacheRef.current.set(cacheKey, payload);
      await playAudioPayload(payload, messageId);
    } catch (err) {
      if (controller.signal.aborted) return;
      const usedFallback = speakWithBrowserFallback(text, messageId, selectedLanguage.ttsCode);
      if (!usedFallback) {
        stopAudioPlayback();
        setErrorMsg(
          err instanceof Error
            ? err.message
            : `Unable to play voice audio in ${selectedLanguage.name}. Please tap Listen again.`
        );
      }
    } finally {
      if (ttsAbortRef.current === controller) {
        ttsAbortRef.current = null;
      }
    }
  };

  const requestNextAiTurn = async (history: IntakeMessage[]) => {
    setIsAiThinking(true);
    setErrorMsg(null);
    setLastFailedIntakeHistory(null);
    try {
      const res = await fetch('/api/ai/intake-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: selectedLanguage.name,
          nativeScriptHint: selectedLanguage.scriptHint,
          mode,
          conversationHistory: history.map((m) => ({
            role: m.role,
            text: m.text,
          })),
          patientProfile: {
            name: profile.name,
            age: profile.age,
            gender: profile.gender,
          },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 429 &&
          data.code !== 'DAILY_QUOTA_EXCEEDED' &&
          Number(data.retryAfterSeconds || 0) > 0 &&
          Number(data.retryAfterSeconds || 0) <= 60
        ) {
          setRetryCooldown(Number(data.retryAfterSeconds));
        }
        setLastFailedIntakeHistory(history);
        throw new Error(data.error || 'Failed to get AI question.');
      }

      if (!data || typeof data.assistantMessage !== 'string' || !data.assistantMessage.trim()) {
        setLastFailedIntakeHistory(history);
        throw new Error('The AI assistant returned an empty response. Please try again.');
      }

      const aiMsg: IntakeMessage = {
        id: `msg-${Date.now()}`,
        role: 'assistant',
        text: data.assistantMessage,
        englishTranslation: data.englishTranslation,
        quickOptions: data.quickOptions || [],
        timestamp: new Date().toISOString(),
      };

      onChangeMessages((prev) => [...prev, aiMsg]);
      setProgressPercent(Math.min(100, Math.max(10, Number(data.progressPercent) || 25)));
      setStageLabel(String(data.currentStage || 'chief_complaint').replace(/_/g, ' '));
      if (data.redFlagDetected) {
        setRedFlagReason(data.redFlagReason || 'Urgent symptoms reported. Seek immediate medical triage.');
      }
      if (data.isReadyToSummarize) {
        setIsReadyToSummarize(true);
      }

      if (history.length === 0) {
        window.requestAnimationFrame(() => {
          interviewSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }

      if (autoSpeak) {
        void playAudioText(aiMsg.text, aiMsg.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach clinical AI assistant.');
    } finally {
      setIsAiThinking(false);
    }
  };

  const handleStartIntake = () => {
    if (isAiThinking || retryCooldown > 0) return;
    if (!profile.consentGranted) {
      setConsentHighlight(true);
      setErrorMsg('Please tick the patient consent checkbox in Step 01 before starting the interview.');
      consentCheckboxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      consentCheckboxRef.current?.focus();
      return;
    }
    setConsentHighlight(false);
    ensureAudioUnlocked();
    setRedFlagReason('');
    setIsReadyToSummarize(false);
    setProgressPercent(15);
    void requestNextAiTurn([]);
  };

  const handleSendPatientResponse = (textToSend: string, recordedAudioUrl?: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isAiThinking || retryCooldown > 0) return;

    ensureAudioUnlocked();
    const patientMsg: IntakeMessage = {
      id: `msg-${Date.now()}`,
      role: 'patient',
      text: trimmed,
      audioUrl: recordedAudioUrl,
      timestamp: new Date().toISOString(),
    };

    const updatedHistory = [...messages, patientMsg];
    onChangeMessages(updatedHistory);
    setInputText('');
    void requestNextAiTurn(updatedHistory);
  };

  const sendTranscriptFromVoice = (transcript: string, audioUrl?: string) => {
    const trimmed = transcript.trim();
    if (!trimmed) {
      setErrorMsg('No speech detected in recording. Please speak clearly or type your answer.');
      return;
    }
    if (isAiThinkingRef.current || retryCooldownRef.current > 0) {
      setInputText(trimmed);
      setErrorMsg('Your voice answer was transcribed into the message box. Press Send once ready.');
      return;
    }

    ensureAudioUnlocked();
    const patientMsg: IntakeMessage = {
      id: `msg-${Date.now()}`,
      role: 'patient',
      text: trimmed,
      audioUrl,
      timestamp: new Date().toISOString(),
    };

    const updatedHistory = [...messagesRef.current, patientMsg];
    onChangeMessages(updatedHistory);
    setInputText('');
    void requestNextAiTurn(updatedHistory);
  };

  const startSpeechRecognitionFallback = (): boolean => {
    if (typeof window === 'undefined') return false;
    const SpeechRecCtor = (
      window as unknown as {
        SpeechRecognition?: new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
          onerror: ((ev: { error: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort: () => void;
        };
        webkitSpeechRecognition?: new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
          onerror: ((ev: { error: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort: () => void;
        };
      }
    ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => {
            lang: string;
            continuous: boolean;
            interimResults: boolean;
            onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
            onerror: ((ev: { error: string }) => void) | null;
            onend: (() => void) | null;
            start: () => void;
            stop: () => void;
            abort: () => void;
          };
        }
      ).webkitSpeechRecognition;

    if (!SpeechRecCtor) return false;

    try {
      const rec = new SpeechRecCtor();
      rec.lang = selectedLanguageRef.current.ttsCode;
      rec.continuous = false;
      rec.interimResults = false;
      let captured = '';

      rec.onresult = (ev) => {
        const parts: string[] = [];
        for (let i = 0; i < ev.results.length; i += 1) {
          parts.push(ev.results[i][0].transcript);
        }
        captured = parts.join(' ').trim();
      };

      rec.onerror = (ev) => {
        speechRecRef.current = null;
        stopMicTracksAndTimer();
        setIsRecording(false);
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setErrorMsg(
            'Microphone access is blocked. Please allow microphone permission in your browser settings or type below.'
          );
        } else if (ev.error !== 'aborted') {
          setErrorMsg('Could not capture voice input. Please try again or type your answer below.');
        }
      };

      rec.onend = () => {
        speechRecRef.current = null;
        stopMicTracksAndTimer();
        setIsRecording(false);
        if (captured) {
          sendTranscriptFromVoice(captured);
        }
      };

      speechRecRef.current = rec;
      rec.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
      return true;
    } catch {
      return false;
    }
  };

  const getMicErrorMessage = (err: unknown): string => {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone access was denied. Allow microphone permission in your browser (or open this app in a full browser tab if blocked by the preview frame).';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was found on this device. Please connect a microphone or type your response below.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is currently in use by another app or tab. Close it and try again.';
    }
    if (name === 'SecurityError') {
      return 'Microphone recording is blocked by browser security settings. Please open the app over HTTPS or allow microphone access.';
    }
    if (name === 'NotSupportedError') {
      return 'Audio recording is not supported in this browser. Please type your response below.';
    }
    return 'Could not start microphone recording. Please check microphone permissions or type your response below.';
  };

  const startVoiceRecording = async () => {
    setErrorMsg(null);
    stopAudioPlayback();
    ensureAudioUnlocked();

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      if (!startSpeechRecognitionFallback()) {
        setErrorMsg('Voice recording is not supported in this browser. Please type your response below.');
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const candidateTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const chosenMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateTypes.find((t) => {
              try {
                return MediaRecorder.isTypeSupported(t);
              } catch {
                return false;
              }
            })
          : undefined;

      let recorder: MediaRecorder;
      try {
        recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      const activeMime = (recorder.mimeType || chosenMime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        stopMicTracksAndTimer();
        setIsRecording(false);
        setErrorMsg('Recording interrupted by the browser. Please try speaking again or type below.');
      };

      recorder.onstop = async () => {
        stopMicTracksAndTimer();
        mediaRecorderRef.current = null;
        const audioBlob = new Blob(audioChunksRef.current, { type: activeMime });
        audioChunksRef.current = [];

        if (audioBlob.size < 200) {
          setErrorMsg('Recording was too short or empty. Tap Speak, talk for a second or two, then tap Stop & Transcribe.');
          return;
        }

        const audioUrl = URL.createObjectURL(audioBlob);
        setIsTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const result = String(reader.result || '');
              resolve(result.split(',')[1] || '');
            };
            reader.onerror = () => reject(new Error('Failed to read recorded audio'));
            reader.readAsDataURL(audioBlob);
          });

          if (!base64) {
            throw new Error('Recorded audio could not be encoded.');
          }

          const res = await fetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: activeMime,
              languageName: selectedLanguageRef.current.name,
            }),
          });

          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            URL.revokeObjectURL(audioUrl);
            if (
              res.status === 429 &&
              data.code !== 'DAILY_QUOTA_EXCEEDED' &&
              Number(data.retryAfterSeconds || 0) > 0 &&
              Number(data.retryAfterSeconds || 0) <= 30
            ) {
              setRetryCooldown(Number(data.retryAfterSeconds));
            }
            throw new Error(
              data.error || 'Voice transcription is currently unavailable. Please type your response below.'
            );
          }

          if (data.transcript) {
            sendTranscriptFromVoice(String(data.transcript), audioUrl);
          } else {
            URL.revokeObjectURL(audioUrl);
            setErrorMsg('No speech detected in recording. Please speak clearly or type your answer.');
          }
        } catch (err) {
          URL.revokeObjectURL(audioUrl);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Could not transcribe recording. Please type your response.'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopMicTracksAndTimer();
      setIsRecording(false);
      setErrorMsg(getMicErrorMessage(err));
    }
  };

  const stopVoiceRecording = () => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        stopMicTracksAndTimer();
        setIsRecording(false);
      }
      return;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        stopMicTracksAndTimer();
        mediaRecorderRef.current = null;
      }
      setIsRecording(false);
    } else if (isRecording) {
      stopMicTracksAndTimer();
      setIsRecording(false);
    }
  };

  const handleDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsDigitizing(true);
    setErrorMsg(null);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = String(reader.result || '');
          resolve(result.split(',')[1] || '');
        };
        reader.onerror = () => reject(new Error('Failed to read document'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/ai/digitize-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType: file.type || 'image/jpeg',
          fileName: file.name,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 429 &&
          data.code !== 'DAILY_QUOTA_EXCEEDED' &&
          Number(data.retryAfterSeconds || 0) > 0 &&
          Number(data.retryAfterSeconds || 0) <= 60
        ) {
          setRetryCooldown(Number(data.retryAfterSeconds));
        }
        throw new Error(data.error || 'Document digitization failed');
      }

      const newDoc: DigitizedDocument = {
        id: `doc-${Date.now()}`,
        fileName: file.name,
        uploadedAt: new Date().toISOString(),
        documentType: data.documentType || 'Medical Record',
        documentDate: data.documentDate || 'Unspecified',
        summary: data.summary || '',
        diagnoses: data.diagnoses || [],
        medications: data.medications || [],
        labValues: data.labValues || [],
      };

      onChangeDigitizedDocs((prev) => [newDoc, ...prev]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process uploaded document.');
    } finally {
      setIsDigitizing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleGenerateSummary = async () => {
    if (messages.length === 0 && digitizedDocs.length === 0) {
      setErrorMsg('Please complete at least one question or upload a document first.');
      return;
    }
    setIsSummarizing(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: selectedLanguage.name,
          mode,
          conversationHistory: messages.map((m) => ({
            role: m.role,
            text: m.text,
          })),
          digitizedDocs,
          vitals,
          patientProfile: profile,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 429 &&
          data.code !== 'DAILY_QUOTA_EXCEEDED' &&
          Number(data.retryAfterSeconds || 0) > 0 &&
          Number(data.retryAfterSeconds || 0) <= 60
        ) {
          setRetryCooldown(Number(data.retryAfterSeconds));
        }
        throw new Error(data.error || 'Summary generation failed.');
      }

      const structured: ClinicalSummary = {
        id: `sum-${Date.now()}`,
        createdAt: new Date().toISOString(),
        language: selectedLanguage.name,
        mode,
        chiefComplaint: data.chiefComplaint,
        hpi: data.hpi,
        pastMedicalSurgicalHistory: data.pastMedicalSurgicalHistory,
        drugAndAllergyHistory: data.drugAndAllergyHistory,
        familyAndPersonalHistory: data.familyAndPersonalHistory,
        reviewOfSystems: data.reviewOfSystems,
        ayushAssessment: data.ayushAssessment,
        priorInvestigationsSummary: data.priorInvestigationsSummary,
        redFlagAlert: data.redFlagAlert || { flagged: false, reason: '' },
        recommendedSpecialty: data.recommendedSpecialty || 'General Physician',
        urgencyLevel: data.urgencyLevel || 'Routine',
        nativeLanguageSummary: data.nativeLanguageSummary || '',
        extractedMedications: data.extractedMedications || [],
      };

      onChangeSummary(structured);
      setProgressPercent(100);
      setStageLabel('Summary ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate structured summary.');
    } finally {
      setIsSummarizing(false);
    }
  };

  const latestAssistantMsg = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant');

  const hasPatientReplies = messages.some((m) => m.role === 'patient');

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Page Header & Regional Context */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-teal-800">
            Vadodara OPD & Clinic Pre-Visit Case Intake · ABDM Ready
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
            Multilingual Patient Case-Taking
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Speak or tap answers in your native language. Your voice is recorded, transcribed, and structured into a physician-ready summary sent directly to your Vadodara specialist before you arrive.
          </p>
        </div>

        {/* Intake Mode Segmented Switch */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start lg:self-auto">
          <button
            type="button"
            onClick={() => onChangeMode('allopathic')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'allopathic'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Allopathic Clinical
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('ayush')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'ayush'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            AYUSH / Pariksha Mode
          </button>
        </div>
      </div>

      {/* Red-Flag Emergency Alert */}
      {redFlagReason && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-xl p-4 flex items-start gap-3 text-red-900"
        >
          <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold">
              Priority Triage Warning — Possible Urgent Symptoms Detected
            </p>
            <p className="text-sm text-red-800 mt-0.5">{redFlagReason}</p>
          </div>
        </div>
      )}

      {/* Error Notice */}
      {errorMsg && (
        <div
          role="alert"
          className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-4"
        >
          <span>
            {errorMsg}
            {retryCooldown > 0 ? ` (${retryCooldown}s remaining)` : ''}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            {lastFailedIntakeHistory && (
              <button
                type="button"
                disabled={retryCooldown > 0 || isAiThinking}
                onClick={() => void requestNextAiTurn(lastFailedIntakeHistory)}
                className="px-3 py-1 text-xs font-semibold bg-amber-900 text-white rounded-md hover:bg-amber-950 disabled:opacity-50"
              >
                {retryCooldown > 0 ? `Retry in ${retryCooldown}s` : 'Retry Turn'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setLastFailedIntakeHistory(null);
              }}
              className="text-xs font-semibold text-amber-950 underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main 12-Column Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Columns: Patient Registration + Conversational Voice/Touch Intake */}
        <div className="lg:col-span-7 space-y-6">
          {/* Step 1: Patient Profile, Native Language & Consent */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">
                01. Patient Identification & Native Language
              </h2>
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSpeak}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoSpeak(next);
                      if (next) ensureAudioUnlocked();
                      else stopAudioPlayback();
                    }}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                  />
                  <span>Auto-read AI questions aloud</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Patient Name
                </label>
                <input
                  type="text"
                  value={profile.name}
                  onChange={(e) =>
                    onUpdateProfile({ ...profile, name: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  placeholder="Full name"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Age & Gender
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={profile.age}
                    onChange={(e) =>
                      onUpdateProfile({ ...profile, age: e.target.value })
                    }
                    className="w-16 px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                    placeholder="Age"
                  />
                  <select
                    value={profile.gender}
                    onChange={(e) =>
                      onUpdateProfile({
                        ...profile,
                        gender: e.target.value as PatientProfile['gender'],
                      })
                    }
                    className="flex-1 px-2 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Native Language
                </label>
                <select
                  value={profile.preferredLanguage}
                  onChange={(e) =>
                    onUpdateProfile({
                      ...profile,
                      preferredLanguage: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                >
                  {NATIVE_LANGUAGES.map((lang) => (
                    <option key={lang.id} value={lang.id}>
                      {lang.nativeLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  ABHA ID (Optional)
                </label>
                <input
                  type="text"
                  value={profile.abhaId}
                  onChange={(e) =>
                    onUpdateProfile({ ...profile, abhaId: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  placeholder="91-xxxx-xxxx-xxxx"
                />
              </div>
            </div>

            {/* Consent Row */}
            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label
                className={`flex items-start gap-2.5 text-xs cursor-pointer rounded-lg transition-colors ${
                  consentHighlight && !profile.consentGranted
                    ? 'bg-amber-50 border border-amber-300 text-amber-950 p-2.5 ring-2 ring-amber-200'
                    : 'text-slate-700'
                }`}
              >
                <input
                  ref={consentCheckboxRef}
                  type="checkbox"
                  checked={profile.consentGranted}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    onUpdateProfile({
                      ...profile,
                      consentGranted: checked,
                    });
                    if (checked) {
                      setConsentHighlight(false);
                      setErrorMsg((prev) =>
                        prev && prev.toLowerCase().includes('consent') ? null : prev
                      );
                    }
                  }}
                  className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                />
                <span>
                  I consent to record my health symptoms in {selectedLanguage.name} and share the structured case summary with my selected Vadodara specialist (DPDP 2023 / ABDM aligned).
                  {consentHighlight && !profile.consentGranted && (
                    <span className="block mt-1 font-semibold text-amber-800">
                      Required: Please tick this consent box first, then click &ldquo;Start Interview&rdquo;.
                    </span>
                  )}
                </span>
              </label>

              {messages.length === 0 && (
                <button
                  type="button"
                  onClick={handleStartIntake}
                  disabled={isAiThinking || retryCooldown > 0}
                  className="px-4 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2"
                >
                  {isAiThinking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>
                    {isAiThinking
                      ? 'Starting Interview...'
                      : retryCooldown > 0
                      ? `Wait ${retryCooldown}s...`
                      : `Start Interview in ${selectedLanguage.name}`}
                  </span>
                </button>
              )}
            </div>
          </section>

          {/* Step 2: Conversational Interview & Voice Recording */}
          <section
            ref={interviewSectionRef}
            className="bg-white border border-slate-200 rounded-xl flex flex-col min-h-[460px]"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  02. Voice & Touch Case Interview
                </h2>
                <p className="text-xs text-slate-500 capitalize">
                  Language: {selectedLanguage.name} · Stage: {stageLabel}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const next = !autoSpeak;
                    setAutoSpeak(next);
                    if (next) {
                      ensureAudioUnlocked();
                      if (latestAssistantMsg) {
                        void playAudioText(latestAssistantMsg.text, latestAssistantMsg.id);
                      }
                    } else {
                      stopAudioPlayback();
                    }
                  }}
                  title={autoSpeak ? 'Mute auto-read speaker' : 'Enable speaker to read questions aloud'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    autoSpeak
                      ? 'bg-teal-50 border-teal-300 text-teal-800 hover:bg-teal-100'
                      : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {autoSpeak ? (
                    <Volume2 className="w-3.5 h-3.5 text-teal-700" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {autoSpeak ? 'Speaker On' : 'Speaker Off'}
                  </span>
                </button>
                <div className="w-20 sm:w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-700 transition-all duration-300"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <span className="font-mono text-xs text-slate-600 tabular-nums">
                  {progressPercent}%
                </span>
              </div>
            </div>

            {/* Transcript Feed */}
            <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[440px]">
              {messages.length === 0 ? (
                <div className="h-64 flex flex-col items-center justify-center text-center px-6 rounded-xl bg-teal-50/50 border border-teal-200 border-l-4 border-l-teal-700">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 mb-2">
                    <Sparkles className="w-4 h-4 text-teal-700" />
                    <span>AI Clinical Interview Assistant</span>
                  </div>
                  <p className="text-sm font-medium text-slate-900">
                    No active case interview yet
                  </p>
                  <p className="text-xs text-slate-600 mt-1 max-w-md">
                    Accept consent above and press &ldquo;Start Interview&rdquo;. The AI will ask structured questions in {selectedLanguage.nativeLabel} and record your spoken or tapped answers.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === 'patient' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                        msg.role === 'patient'
                          ? 'bg-teal-700 text-white'
                          : 'bg-teal-50/75 border border-teal-300 border-l-4 border-l-teal-700 text-slate-900 shadow-xs'
                      }`}
                    >
                      {msg.role === 'assistant' && (
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-800 mb-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                          <span>AI Clinical Assistant · {selectedLanguage.name}</span>
                        </div>
                      )}
                      <p className="whitespace-pre-wrap">{msg.text}</p>

                      {msg.englishTranslation &&
                        selectedLanguage.id !== 'english' && (
                          <p className="mt-2 pt-2 border-t border-teal-200/80 text-xs text-slate-600">
                            English: {msg.englishTranslation}
                          </p>
                        )}

                      {msg.audioUrl && (
                        <div className="mt-2 pt-2 border-t border-teal-600/40">
                          <audio
                            controls
                            src={msg.audioUrl}
                            className="h-8 max-w-full"
                          />
                        </div>
                      )}

                      {msg.role === 'assistant' && (
                        <div className="mt-2 flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => void playAudioText(msg.text, msg.id, true)}
                            className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                              speakingMessageId === msg.id && audioStatus !== 'idle'
                                ? 'text-teal-950 font-semibold'
                                : 'text-teal-800 hover:text-teal-950'
                            }`}
                          >
                            {speakingMessageId === msg.id && audioStatus === 'loading' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : speakingMessageId === msg.id && audioStatus === 'playing' ? (
                              <Square className="w-3 h-3 fill-current" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {speakingMessageId === msg.id && audioStatus === 'loading'
                                ? 'Loading audio... (tap to cancel)'
                                : speakingMessageId === msg.id && audioStatus === 'playing'
                                ? 'Stop audio'
                                : `Listen in ${selectedLanguage.name}`}
                            </span>
                          </button>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {new Date(msg.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {isAiThinking && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                  <span>Preparing next clinical question in {selectedLanguage.name}...</span>
                </div>
              )}
            </div>

            {/* Quick Tap Options for Low-Literacy / Fast Touch Input */}
            {latestAssistantMsg?.quickOptions &&
              latestAssistantMsg.quickOptions.length > 0 &&
              messages[messages.length - 1]?.role === 'assistant' &&
              !isAiThinking && (
                <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/70">
                  <p className="text-xs font-medium text-slate-500 mb-2">
                    Tap an answer in {selectedLanguage.name} or speak/type below:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {latestAssistantMsg.quickOptions.map((opt, idx) => (
                      <button
                        key={`${idx}-${opt}`}
                        type="button"
                        onClick={() => handleSendPatientResponse(opt)}
                        className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 hover:border-teal-700 hover:text-teal-800 transition-colors text-left"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            {/* Voice Record + Text Input Bar */}
            {messages.length > 0 && (
              <div className="p-4 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                {!isRecording ? (
                  <button
                    type="button"
                    onClick={() => void startVoiceRecording()}
                    disabled={isAiThinking || isTranscribing}
                    className="px-4 py-2.5 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    {isTranscribing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                    <span>
                      {isTranscribing
                        ? 'Transcribing...'
                        : `Speak (${selectedLanguage.name})`}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopVoiceRecording}
                    className="px-4 py-2.5 text-sm font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <Square className="w-4 h-4" />
                    <span>
                      Stop &amp; Transcribe ({Math.floor(recordingSeconds / 60)}:
                      {String(recordingSeconds % 60).padStart(2, '0')})
                    </span>
                  </button>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendPatientResponse(inputText);
                  }}
                  className="flex-1 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    disabled={isAiThinking || isRecording || isTranscribing}
                    placeholder={`Type answer in ${selectedLanguage.name} or English...`}
                    className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                  <button
                    type="submit"
                    disabled={!inputText.trim() || isAiThinking}
                    className="px-4 py-2.5 text-sm font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send</span>
                  </button>
                </form>
              </div>
            )}
          </section>
        </div>

        {/* Right 5 Columns: Medical Document OCR + Structured Clinical Summary */}
        <div className="lg:col-span-5 space-y-6">
          {/* Document Scanner / Digitization */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  03. Prior Reports & Prescriptions (OCR)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload handwritten prescriptions or lab reports to extract diagnoses, medicines, and abnormal lab flags.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                onChange={(e) => void handleDocumentUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isDigitizing}
                className="px-3.5 py-2 text-xs font-medium border border-slate-200 bg-white text-slate-800 rounded-lg hover:border-teal-700 hover:text-teal-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isDigitizing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileUp className="w-3.5 h-3.5" />
                )}
                <span>{isDigitizing ? 'Scanning...' : 'Upload Record'}</span>
              </button>
            </div>

            {digitizedDocs.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No prior documents attached. You can proceed with voice/touch intake alone or upload reports anytime.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {digitizedDocs.map((doc) => (
                  <div key={doc.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900 inline-flex items-center gap-1.5 truncate">
                        <FileText className="w-4 h-4 text-teal-700 shrink-0" />
                        <span className="truncate">{doc.fileName}</span>
                      </span>
                      <span className="text-xs text-slate-500 shrink-0">
                        {doc.documentType} · {doc.documentDate}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{doc.summary}</p>
                    {doc.labValues.some((lv) => lv.isAbnormal) && (
                      <div className="pt-1 space-y-1">
                        {doc.labValues
                          .filter((lv) => lv.isAbnormal)
                          .map((lv, i) => (
                            <p
                              key={i}
                              className="text-xs font-medium text-red-700 font-mono"
                            >
                              Abnormal: {lv.testName} {lv.value} {lv.unit} (Ref: {lv.referenceRange})
                            </p>
                          ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Structured Clinical History Summary Generator */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  04. Physician-Ready Clinical Summary
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Attached directly to your Vadodara doctor appointment before the visit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleGenerateSummary()}
                disabled={
                  isSummarizing ||
                  (!hasPatientReplies && digitizedDocs.length === 0)
                }
                className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50 ${
                  isReadyToSummarize && !summary
                    ? 'bg-teal-700 text-white hover:bg-teal-800'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {isSummarizing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {summary ? 'Refresh Summary' : 'Generate Summary'}
                </span>
              </button>
            </div>

            {!summary ? (
              <div className="py-6 border-t border-slate-100 text-center space-y-2">
                <p className="text-sm text-slate-600">
                  {hasPatientReplies
                    ? 'Ready to synthesize your conversation into a structured physician summary.'
                    : 'Answer at least one question in the interview to generate your summary.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-500 mb-1">
                      Recommended Specialist
                    </label>
                    <select
                      value={summary.recommendedSpecialty}
                      onChange={(e) =>
                        onChangeSummary({
                          ...summary,
                          recommendedSpecialty: e.target.value as ClinicalSummary['recommendedSpecialty'],
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-semibold text-teal-800 border border-slate-200 rounded-lg bg-white"
                    >
                      {SPECIALTY_CATEGORIES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <span className="block text-slate-500 mb-1">
                      Triage Urgency
                    </span>
                    <p
                      className={`py-1.5 font-semibold ${
                        summary.urgencyLevel === 'Urgent'
                          ? 'text-red-700'
                          : summary.urgencyLevel === 'Priority'
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {summary.urgencyLevel}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Chief Complaint
                    </label>
                    <input
                      type="text"
                      value={summary.chiefComplaint}
                      onChange={(e) =>
                        onChangeSummary({
                          ...summary,
                          chiefComplaint: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      History of Present Illness (HPI)
                    </label>
                    <textarea
                      rows={3}
                      value={summary.hpi}
                      onChange={(e) =>
                        onChangeSummary({ ...summary, hpi: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-900"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <span className="block font-semibold text-slate-700">
                        Past Medical / Surgical
                      </span>
                      <p className="text-slate-600 mt-0.5">
                        {summary.pastMedicalSurgicalHistory}
                      </p>
                    </div>
                    <div>
                      <span className="block font-semibold text-slate-700">
                        Drugs & Allergies
                      </span>
                      <p className="text-slate-600 mt-0.5">
                        {summary.drugAndAllergyHistory}
                      </p>
                    </div>
                  </div>
                  {mode === 'ayush' && (
                    <div>
                      <span className="block font-semibold text-slate-700">
                        AYUSH / Dashavidha Pariksha
                      </span>
                      <p className="text-slate-600 mt-0.5">
                        {summary.ayushAssessment}
                      </p>
                    </div>
                  )}
                  <div className="pt-2 border-t border-slate-100">
                    <span className="block font-semibold text-slate-700">
                      Patient Confirmation ({summary.language})
                    </span>
                    <p className="text-slate-700 mt-0.5">
                      {summary.nativeLanguageSummary}
                    </p>
                  </div>
                </div>

                {summary.extractedMedications.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Extracted Medications ({summary.extractedMedications.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onAddMedicationsToReminders(summary.extractedMedications);
                          setMedsAddedFeedback(true);
                          setTimeout(() => setMedsAddedFeedback(false), 3000);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 hover:text-teal-950"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {medsAddedFeedback
                            ? 'Added to Reminders'
                            : 'Add to Medication Reminders'}
                        </span>
                      </button>
                    </div>
                    <ul className="text-xs text-slate-600 space-y-1">
                      {summary.extractedMedications.map((m, i) => (
                        <li key={i}>
                          {m.name} {m.dosage} · {m.frequency} ({m.timingNote})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <button
                  type="button"
                  onClick={onProceedToBooking}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <span>Book {summary.recommendedSpecialty} in Vadodara</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
