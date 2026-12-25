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
    if (canSpeak()) speechSynthesis.cancel(); // talking over Genie stops Genie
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

  const stop = useCallback(() => { if (canSpeak()) speechSynthesis.cancel(); setSpeaking(false); }, []);

  const say = useCallback((text: string) => {
    if (!canSpeak() || !text.trim()) return;
    speechSynthesis.cancel();
    const voice = voices.find((v) => v.name === voiceName) ?? voices[0];
    // One utterance per sentence: speech starts at once and Chrome never cuts a long one short.
    const sentences = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
    sentences.forEach((s, i) => {
      const u = new SpeechSynthesisUtterance(s);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? 'en-IN';
      u.rate = 1;
      u.pitch = 1;
      if (i === 0) u.onstart = () => setSpeaking(true);
      if (i === sentences.length - 1) { u.onend = () => setSpeaking(false); u.onerror = () => setSpeaking(false); }
      speechSynthesis.speak(u);
    });
  }, [voices, voiceName]);

  useEffect(() => () => { if (canSpeak()) speechSynthesis.cancel(); }, []);
  return { on, setOn, say, stop, speaking, voices, voiceName: voices.find((v) => v.name === voiceName)?.name ?? voices[0]?.name ?? '', setVoiceName, supported: canSpeak() };
}

// ---------------------------------------------------------------- what to say

const HINGLISH = /\b(?:hai|hain|kya|aap|aapka|aapke|kar|karo|doon|karun|karoon|chahiye|kaunsa|konsa|mein|ke|ka|ki|se|nahi|ho gaya|lijiye|dijiye)\b/gi;

/** For the ear: no markdown, no emoji, rupees and minutes said in words. */
export function forSpeech(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/^\s*(?:\d+[.)]|[-•*])\s+/gm, '')
    .replace(/(\d+)\s*[×x]\s+(?=[A-Za-z])/g, '$1 ') // "2 × Dosa" is "2 Dosa", not "2 times"
    .replace(/₹\s?(\d[\d,]*\d|\d)/g, (_m, n: string) => `${n.replace(/,/g, '')} rupees`)
    .replace(/\s*\(([A-Za-z][^()]{0,20})\)/g, ' $1') // "Biryani (Regular)" is said "Biryani Regular"
    .replace(/~\s?(\d+)/g, 'about $1')
    .replace(/\b(\d+)\s?mins?\b/gi, '$1 minutes')
    .replace(/\bETA\b/g, 'arrival')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * The spoken version of a reply: one or two short sentences, not the whole message. With dish
 * cards it names up to three with prices and asks which; otherwise the first sentences, plus the
 * closing question if there is one.
 */
export function spokenSummary(reply: string, dishes: Array<{ name: string; price: number }> = []): string {
  const clean = forSpeech(reply);
  const hinglish = (reply.match(HINGLISH)?.length ?? 0) >= 2;
  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  // The closing question alone, without list details that ran into it ("… 49 minutes) Kaunsa chahiye?").
  const tail = /([^.!?()\d:;]+\?)\s*$/.exec(clean.replace(/\([^()]*\)/g, ''))?.[1]?.trim();
  // A real question has a few words and isn't the end of a list ("… 272 rupees?").
  const asked = tail?.replace(/^.*\b(?:rupees|minutes)\b[\s,.-]*/i, '').trim();
  const question = asked && asked.split(/\s+/).length >= 3 && !/^(?:and|or|aur|ya)\b/i.test(asked) ? asked : undefined;
  if (dishes.length) {
    // Same dish at two places is said once.
    const top = [...new Set(dishes.map((d) => `${d.name.replace(/\s*\(.*?\)\s*/g, ' ').trim()}, ${d.price} rupees`))].slice(0, 3);
    const list = top.length > 1 ? `${top.slice(0, -1).join('; ')}; ${hinglish ? 'aur' : 'and'} ${top.at(-1)}` : top[0]!;
    const intro = hinglish ? `${top.length} options mile: ` : `I found ${top.length === 1 ? 'this' : top.length + ' options'}: `;
    return `${intro}${list}. ${question ?? (hinglish ? 'Kaunsa chahiye?' : 'Which one would you like?')}`;
  }
  let out = '';
  for (const s of sentences) {
    if ((out + ' ' + s).length > 190 && out) break;
    out = `${out} ${s}`.trim();
  }
  if (question && !out.includes(question)) out = `${out} ${question}`.trim();
  return out;
}
