import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voice ordering (bonus). Speech in: the browser's SpeechRecognition (en-IN, which also follows
 * Hinglish). Speech out: speechSynthesis with the clearest voice the device has. Both are built
 * into Chrome, Edge and Safari: free and keyless. Twiggy's server never receives audio; the
 * browser's own speech service does the recognition. Where unsupported, the UI hides voice.
 */

type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

function recognitionClass(): (new () => Recognition) | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const canListen = () => Boolean(recognitionClass());
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

export type ListenState = 'idle' | 'listening' | 'sending';

/** Speech to text. The live words are in `text`; when the user stops, `onFinal` gets the sentence. */
export function useListen(onFinal: (t: string) => void) {
  const [state, setState] = useState<ListenState>('idle');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const rec = useRef<Recognition | null>(null);
  const finalText = useRef('');
  const cancelled = useRef(false);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const start = useCallback(() => {
    const R = recognitionClass();
    if (!R || rec.current) return;
    setError('');
    setText('');
    finalText.current = '';
    cancelled.current = false;
    const r = new R();
    r.lang = 'en-IN';
    r.interimResults = true;
    r.continuous = false; // ends by itself after a pause
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalText.current += res[0].transcript;
        else interim += res[0].transcript;
      }
      setText((finalText.current + interim).trim());
    };
    r.onerror = (e) => {
      if (e.error === 'aborted') return;
      setError(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Microphone access is blocked. Allow it in your browser to talk to Genie.'
          : e.error === 'no-speech'
            ? "I didn't catch that. Tap the mic and try again."
            : e.error === 'network'
              ? 'Voice needs an internet connection. You can type instead.'
              : 'Voice stopped. Tap the mic to try again.',
      );
    };
    r.onend = () => {
      rec.current = null;
      const said = finalText.current.trim();
      if (said && !cancelled.current) {
        setState('sending');
        setText(said);
        setTimeout(() => { setState('idle'); onFinalRef.current(said); }, 350); // a beat to show what was heard
      } else setState('idle');
    };
    rec.current = r;
    setState('listening');
    try { r.start(); } catch { rec.current = null; setState('idle'); }
  }, []);

  /** Finish now and send what was heard. */
  const stop = useCallback(() => rec.current?.stop(), []);
  /** Close without sending. */
  const cancel = useCallback(() => { cancelled.current = true; rec.current?.abort(); setState('idle'); }, []);

  useEffect(() => () => { cancelled.current = true; rec.current?.abort(); }, []);
  return { state, text, error, clearError: () => setError(''), start, stop, cancel, supported: canListen() };
}

// ---------------------------------------------------------------- speaking

/** Ranks the device's voices: natural Indian English first, then any natural English, then any en-IN. */
function rank(v: SpeechSynthesisVoice): number {
  let s = 0;
  if (/^en[-_]IN$/i.test(v.lang)) s += 50;
  else if (/^en[-_](GB|US|AU)$/i.test(v.lang)) s += 20;
  else if (/^en/i.test(v.lang)) s += 10;
  else return -1;
  if (/natural|neural|online/i.test(v.name)) s += 40; // Edge's natural voices (Neerja, Prabhat) sound human
  if (/google/i.test(v.name)) s += 25; // Chrome's network voices are clear
  if (/neerja|prabhat|aarav|ananya|kavya|heera|ravi/i.test(v.name)) s += 10;
  if (v.localService === false) s += 5;
  return s;
}

export function englishVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  return speechSynthesis.getVoices().filter((v) => rank(v) >= 0).sort((a, b) => rank(b) - rank(a));
}

/** Text to speech with a remembered on/off switch and voice choice. */
export function useSpeak() {
  const [on, setOnState] = useState(() => localStorage.getItem('twiggy.speak') === '1');
  const [voiceName, setVoiceNameState] = useState(() => localStorage.getItem('twiggy.voice') ?? '');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(englishVoices);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!canSpeak()) return undefined;
    const load = () => setVoices(englishVoices());
    load();
    speechSynthesis.addEventListener('voiceschanged', load);
    return () => speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);

  const setOn = useCallback((v: boolean) => {
    setOnState(v);
    localStorage.setItem('twiggy.speak', v ? '1' : '0');
    if (!v && canSpeak()) { speechSynthesis.cancel(); setSpeaking(false); }
  }, []);
  const setVoiceName = useCallback((n: string) => { setVoiceNameState(n); localStorage.setItem('twiggy.voice', n); }, []);

  // How many sentences are still to be spoken. Speech is a queue: a new message waits its turn
  // instead of cutting the one being read (an order update must not interrupt a reply).
  const pending = useRef(0);
  // Chrome can drop the end event of an utterance nobody holds on to: keep them until they finish.
  const live = useRef(new Set<SpeechSynthesisUtterance>());
  const stop = useCallback(() => { pending.current = 0; live.current.clear(); if (canSpeak()) speechSynthesis.cancel(); setSpeaking(false); }, []);

  /** `useVoice` reads in that voice right away (the picker's preview), before the choice is saved. */
  const say = useCallback((text: string, useVoice?: string) => {
    if (!canSpeak() || !text.trim()) return;
    const voice = voices.find((v) => v.name === (useVoice ?? voiceName)) ?? voices[0];
    // One utterance per sentence: speech starts at once, pauses fall where a person would pause,
    // and Chrome never cuts a long utterance short.
    for (const sentence of sentencesOf(text)) {
      const u = new SpeechSynthesisUtterance(sentence);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? 'en-IN';
      u.rate = 0.98;
      u.pitch = 1;
      const finished = () => { if (!live.current.delete(u)) return; pending.current = Math.max(0, pending.current - 1); if (pending.current === 0) setSpeaking(false); };
      live.current.add(u);
      u.onend = finished;
      u.onerror = finished;
      pending.current++;
      speechSynthesis.speak(u);
    }
    setSpeaking(true);
  }, [voices, voiceName]);

  // Chrome can stall a long queue of speech; a gentle resume keeps it talking to the end.
  useEffect(() => {
    if (!speaking || !canSpeak()) return undefined;
    const t = setInterval(() => { if (speechSynthesis.speaking && !speechSynthesis.paused) speechSynthesis.resume(); }, 8000);
    return () => clearInterval(t);
  }, [speaking]);

  useEffect(() => () => { if (canSpeak()) speechSynthesis.cancel(); }, []);
  return { on, setOn, say, stop, speaking, voices, voiceName: voices.find((v) => v.name === voiceName)?.name ?? voices[0]?.name ?? '', setVoiceName, supported: canSpeak() };
}

// ---------------------------------------------------------------- what to say

const HINGLISH = /\b(?:hai|hain|kya|aap|aapka|aapke|kar|karo|doon|karun|karoon|chahiye|kaunsa|konsa|mein|ke|ka|ki|se|nahi|ho gaya|lijiye|dijiye)\b/gi;

/**
 * Splits text into sentences at real sentence ends only: not at the dot in "4.5" or "Rs. 300",
 * and not inside a name like "Dosa Co. 25".
 */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let buf = '';
  const parts = text.split(/(?<=[.!?])\s+/);
  for (const part of parts) {
    buf = buf ? `${buf} ${part}` : part;
    const endsSentence = /[.!?]["”')\]]*$/.test(buf) && !/\b(?:Rs|No|Co|St|Dr|Mr|Mrs|Ms|approx|min|vs)\.$/i.test(buf);
    if (endsSentence) { out.push(buf.trim()); buf = ''; }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter((x) => /[\p{L}\p{N}]/u.test(x)); // any script: Hindi in Devanagari is read too
}

/** For the ear: no markdown, no emoji; prices, times and lists said the way a person would say them. */
export function forSpeech(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    // bullets written inline (" * **Dish** … * **Dish**") become line breaks first
    .replace(/\s+[*•]\s+(?=\S)/g, '\n- ')
    // each list item becomes its own sentence
    .replace(/^\s*(?:\d+[.)]|[-•*])\s+(.*?)[.;,]?\s*$/gm, '$1.')
    .replace(/(\d+)\s*[×x]\s+(?=[A-Za-z])/g, '$1 ') // "2 × Dosa" is "2 Dosa", not "2 times"
    .replace(/₹\s?(\d[\d,]*\d|\d)/g, (_m, n: string) => `${n.replace(/,/g, '')} rupees`)
    .replace(/~\s?(\d+)/g, 'about $1')
    .replace(/\b(\d+)\s?mins?\b/gi, '$1 minutes')
    .replace(/\b1 minutes\b/g, '1 minute')
    .replace(/\bETA\b/g, 'arrival')
    .replace(/(\d)\/5\b/g, '$1 out of 5')
    // brackets are read as a short aside: "Biryani (Regular)" → "Biryani Regular"; "(286 rupees, 36 minutes)" → ", 286 rupees, 36 minutes"
    .replace(/\s*\(([A-Za-z][^()\d]{0,20})\)/g, ' $1')
    .replace(/\s*\(([^()]*)\)/g, ', $1')
    .replace(/\s*[·•|]\s*/g, ', ')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\s*:\s*\n+/g, '. ')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/,\s*([.?!])/g, '$1')
    .replace(/([.?!])\s*\./g, '$1')
    .replace(/\s+([,.?!])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * What Genie says aloud: the whole reply, cleaned for the ear, so nothing is skipped. Only a very
 * long reply is shortened, and then at a sentence end with its closing question kept.
 */
export function spokenReply(reply: string): string {
  const sentences = sentencesOf(forSpeech(reply));
  const MAX = 900;
  let out = '';
  for (const s of sentences) {
    if (out && (out + ' ' + s).length > MAX) break;
    out = out ? `${out} ${s}` : s;
  }
  const last = sentences.at(-1);
  if (last && last.endsWith('?') && !out.endsWith(last)) out = `${out} ${last}`;
  return out;
}
