'use client';
import { useState, type KeyboardEvent } from 'react';
import { Send } from 'lucide-react';

type Props = {
  label: string;
  placeholder: string;
  locked: boolean;
  /** Resolves false when sending failed, so the text stays. */
  onSend: (text: string) => Promise<boolean>;
};

export function ChatBox({ label, placeholder, locked, onSend }: Props) {
  const [text, setText] = useState('');
  const send = async () => {
    if (text.trim() && !locked && (await onSend(text.trim()))) setText('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2">
      <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} maxLength={2000} rows={2} aria-label={label} placeholder={placeholder} className="flex-1 min-w-0 px-2 py-1.5 rounded border border-border bg-surface text-sm" />
      <button type="submit" disabled={locked || !text.trim()} aria-label="Send" className="p-2 rounded bg-accent text-white disabled:opacity-50"><Send size={14} /></button>
    </form>
  );
}
