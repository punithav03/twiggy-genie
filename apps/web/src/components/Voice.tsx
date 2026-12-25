import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ListenState } from '../lib/voice';
import { Icon } from './Icon';

/** The listening screen: what you say appears live; Done sends, Cancel closes. */
export function VoiceSheet({ state, text, onDone, onCancel }: { state: ListenState; text: string; onDone: () => void; onCancel: () => void }) {
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (state === 'idle') return undefined;
    done.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [state, onCancel]);
  if (state === 'idle') return null;
  const sending = state === 'sending';
  return createPortal(
    <div className="vsheet-wrap" role="dialog" aria-modal="true" aria-label="Speak your order" onClick={onCancel}>
      <div className={`vsheet${sending ? ' sending' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="vs-orb" aria-hidden="true"><span /><span /><i><Icon name={sending ? 'check' : 'mic'} /></i></div>
        <p className="vs-status" role="status">{sending ? 'Got it' : text ? 'Listening…' : 'Listening… say what you’re craving'}</p>
        <p className={`vs-text${text ? '' : ' hint'}`} aria-live="polite">
          {text || '“Something spicy under ₹300” · “Kuch meetha 200 tak” · “My usual”'}
        </p>
        <div className="vs-actions">
          <button className="btn ghost" type="button" onClick={onCancel} disabled={sending}>Cancel</button>
          <button ref={done} className="btn primary" type="button" onClick={onDone} disabled={sending || !text}><Icon name="send" />Send</button>
        </div>
        <p className="vs-foot">English or Hinglish · Genie stops talking when you speak</p>
      </div>
    </div>,
    document.body,
  );
}

/** Voice replies switch, labelled, with the voice picker one tap away. */
export function VoiceReplies({ on, setOn, voices, voiceName, setVoiceName, onPreview, compact }: {
  on: boolean;
  setOn: (v: boolean) => void;
  voices: SpeechSynthesisVoice[];
  voiceName: string;
  setVoiceName: (n: string) => void;
  onPreview: (text: string, useVoice?: string) => void;
  compact?: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menu]);
  const label = (v: SpeechSynthesisVoice) => v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+Online \(Natural\)/, ' (natural)').replace(/\s+-\s+English.*$/, '');
  return (
    <div className="vreplies" ref={wrap}>
      <button className={`vr-switch${on ? ' on' : ''}`} type="button" role="switch" aria-checked={on} onClick={() => { setOn(!on); if (!on) onPreview('Voice replies are on.'); }}>
        <Icon name={on ? 'speaker' : 'speakerOff'} />
        <span>{compact ? 'Voice' : 'Voice replies'}</span>
        <b className="vr-track" aria-hidden="true"><i /></b>
      </button>
      {on && voices.length > 1 && (
        <button className="vr-more" type="button" aria-label="Choose Genie’s voice" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="chevronDown" /></button>
      )}
      {menu && (
        <div className="vr-menu" role="listbox" aria-label="Genie’s voice">
          <p>Genie’s voice</p>
          {voices.slice(0, 8).map((v) => (
            <button key={v.name} type="button" role="option" aria-selected={v.name === voiceName} className={v.name === voiceName ? 'sel' : ''}
              onClick={() => { setVoiceName(v.name); setMenu(false); onPreview('Hi! This is how I sound.', v.name); }}>
              <span>{label(v)}</span><small>{v.lang}</small>{v.name === voiceName && <Icon name="check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Shown while Genie talks, so it can be stopped at once. */
export function SpeakingPill({ onStop }: { onStop: () => void }) {
  return (
    <button className="speaking-pill" type="button" onClick={onStop} aria-label="Stop Genie speaking">
      <span className="sp-bars" aria-hidden="true"><i /><i /><i /><i /></span>Genie is speaking<b>Stop</b>
    </button>
  );
}
