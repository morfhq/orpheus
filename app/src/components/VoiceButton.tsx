import { useT } from "../i18n/useT";
import { Mic, MicOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function speechCtor(): SpeechCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Dictation toggle using the browser's SpeechRecognition API when available.
 */
export function VoiceButton({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const copy = useT().providerChoices;
  const ctor = speechCtor();
  const [listening, setListening] = useState(false);
  const rec = useRef<SpeechRecognitionLike | null>(null);
  const latest = useRef(onText);
  latest.current = onText;

  useEffect(() => () => rec.current?.stop(), []);

  if (!ctor) return null;

  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      setListening(false);
      return;
    }
    const instance = new ctor();
    instance.continuous = true;
    instance.interimResults = false;
    instance.lang = document.documentElement.lang || "en-US";
    instance.onresult = (e) => {
      const parts: string[] = [];
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal !== false && res[0]?.transcript) parts.push(res[0].transcript);
      }
      const spoken = parts.join(" ").trim();
      if (spoken) latest.current(spoken);
    };
    instance.onerror = () => setListening(false);
    instance.onend = () => setListening(false);
    rec.current = instance;
    setListening(true);
    instance.start();
  };

  return (
    <button
      type="button"
      className={`btn sm ghost ${listening ? "turn" : ""}`}
      style={{ padding: "0 6px" }}
      disabled={disabled}
      aria-pressed={listening}
      aria-label={listening ? copy.stop : copy.voice}
      title={listening ? copy.stop : copy.dictate}
      onClick={toggle}
    >
      {listening ? <MicOff size={15} /> : <Mic size={15} />}
    </button>
  );
}
