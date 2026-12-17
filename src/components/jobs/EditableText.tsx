'use client';
import { useState } from 'react';

type Props = { value: string; label: string; disabled?: boolean; /** Shows a live count against this many characters. */ limit?: number; onSave: (text: string) => void };

/** Resume wording the user can type over. Saves on blur or Enter; clearing it puts the old text back. */
export function EditableText({ value, label, disabled, limit, onSave }: Props) {
  const [text, setText] = useState(value);
  const commit = () => {
    const next = text.trim();
    if (!next) setText(value);
    else if (next !== value) onSave(next);
  };
  const over = limit !== undefined && text.trim().length > limit;
  return (
    <>
    <textarea
      value={text}
      aria-label={label}
      disabled={disabled}
      maxLength={2000}
      rows={Math.max(1, Math.ceil(text.length / 80))}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
      className="block w-full px-2 py-1 rounded border border-border bg-surface font-medium resize-y [field-sizing:content] focus:border-accent outline-none"
    />
    {limit !== undefined && <p className={`text-xs ${over ? 'text-red-600' : ''}`}>{text.trim().length} of {limit} characters{over && ', too long for the form'}</p>}
    </>
  );
}
