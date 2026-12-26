import { useEffect, useRef, useState } from 'react';
import { Mic } from 'lucide-react';
import {
  isVoiceInputSupported,
  startVoiceInput,
  VOICE_UNSUPPORTED_MESSAGE,
} from '../utils/voiceInput';
import type { VoiceInputController } from '../utils/voiceInput';

interface VoiceInputButtonProps {
  onTranscript: (transcript: string) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
  ariaLabel: string;
  title?: string;
  label?: string;
  disabled?: boolean;
  className?: string;
}

export function VoiceInputButton({
  onTranscript,
  onStart,
  onEnd,
  onError,
  ariaLabel,
  title,
  label,
  disabled = false,
  className = '',
}: VoiceInputButtonProps) {
  const [listening, setListening] = useState(false);
  const controllerRef = useRef<VoiceInputController | null>(null);
  const supported = isVoiceInputSupported();

  useEffect(
    () => () => {
      const controller = controllerRef.current;
      controllerRef.current = null;
      controller?.abort();
    },
    []
  );

  const handleClick = () => {
    if (listening) {
      controllerRef.current?.stop();
      return;
    }
    if (!supported) {
      onError?.(VOICE_UNSUPPORTED_MESSAGE);
      return;
    }

    setListening(true);
    onStart?.();

    let controller: VoiceInputController | null = null;
    controller = startVoiceInput({
      onTranscript: transcript => onTranscript(transcript),
      onError: message => onError?.(message),
      onEnd: () => {
        if (controllerRef.current === controller) controllerRef.current = null;
        setListening(false);
        onEnd?.();
      },
    });
    if (!controller) {
      setListening(false);
      return;
    }
    controllerRef.current = controller;
  };

  const baseClasses = label
    ? 'h-9 px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold border transition shrink-0'
    : 'w-8 h-8 rounded-lg flex items-center justify-center border transition shrink-0';
  const stateClasses = listening
    ? 'bg-rose-600 border-rose-600 text-white shadow-md animate-pulse'
    : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-800';

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      aria-label={listening ? 'Stop voice input' : ariaLabel}
      aria-pressed={listening}
      title={
        !supported
          ? VOICE_UNSUPPORTED_MESSAGE
          : listening
            ? 'Tap to stop listening'
            : title
      }
      className={`${baseClasses} ${stateClasses} ${
        disabled ? 'opacity-40 cursor-not-allowed' : ''
      } ${className}`}
    >
      <Mic className={label ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
      {label && <span>{listening ? 'Listening...' : label}</span>}
    </button>
  );
}
