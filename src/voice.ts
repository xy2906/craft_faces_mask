import { useCallback, useEffect, useRef, useState } from "react";

// Lightweight wrapper around the Web Speech API. Voice is a bonus: it only works in
// Chrome/Edge and needs mic permission. Everything degrades gracefully if absent.
const KEYWORDS = /(cheese|take a photo|take photo|photo|capture|smile|snap)/i;

export function useVoice(onTrigger: () => void) {
  const recRef = useRef<any>(null);
  const onRef = useRef(onTrigger);
  onRef.current = onTrigger;

  const [supported] = useState(
    () =>
      typeof window !== "undefined" &&
      ("webkitSpeechRecognition" in window || "SpeechRecognition" in window)
  );

  const start = useCallback(() => {
    if (!supported || recRef.current) return;
    const SR =
      (window as any).webkitSpeechRecognition ||
      (window as any).SpeechRecognition;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript as string;
        if (KEYWORDS.test(t)) onRef.current();
      }
    };
    rec.onend = () => {
      // Auto-restart while we still want to listen.
      if (recRef.current) {
        try {
          rec.start();
        } catch {
          /* ignore */
        }
      }
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      /* ignore */
    }
  }, [supported]);

  const stop = useCallback(() => {
    const r = recRef.current;
    recRef.current = null;
    if (r) {
      try {
        r.stop();
      } catch {
        /* ignore */
      }
    }
  }, []);

  useEffect(() => () => stop(), [stop]);

  return { supported, start, stop };
}
