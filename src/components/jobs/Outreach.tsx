'use client';
import { Copy, Check, Mail } from 'lucide-react';
import { useCopy } from './api';

export function CopyButton({ text }: { text: string }) {
  const [copied, copy] = useCopy();
  return (
    <button onClick={() => copy(text)} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
      {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export function RecruiterMessage({ text }: { text: string }) {
  return (
    <div className="border border-border rounded p-3 bg-bg space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold flex items-center gap-1.5"><Mail size={14} /> Recruiter message</h4>
        <CopyButton text={text} />
      </div>
      <p className="text-sm whitespace-pre-wrap">{text}</p>
    </div>
  );
}
