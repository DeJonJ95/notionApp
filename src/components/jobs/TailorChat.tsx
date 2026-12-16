'use client';
import { useState, type KeyboardEvent } from 'react';
import { Loader2, Send, Undo2 } from 'lucide-react';
import { lastEdited } from '@/lib/jobs/tailorChat';
import { postJson, errorText } from './api';
import { TweakFlags } from './TweakList';
import type { AtsReport, ChatTurn } from './types';

export type TailoredFiles = { report: AtsReport; downloadUrl: string | null; atsUrl: string | null };
type ChatResponse = { turns: ChatTurn[]; files: TailoredFiles | null };
export type ChatUpdate = (d: ChatResponse) => void;

const bare = (line: string) => line.trim().replace(/[.;,]$/, '');

function Edit({ edit }: { edit: ChatTurn['edits'][number] }) {
  const [first, ...added] = edit.rewrite.split('\n');
  const kept = added.length > 0 && bare(first) === bare(edit.original);
  return (
    <li className="border border-border rounded p-2 space-y-1">
      <div className={kept ? '' : 'line-through decoration-red-400/70'}>{kept && 'Added below: '}{edit.original}</div>
      <div className="font-medium whitespace-pre-wrap">{kept ? added.join('\n') : edit.rewrite || 'Removed'}</div>
      <TweakFlags tweak={edit} source="neither your resume nor your feedback says" />
    </li>
  );
}

function Turn({ turn, onUndo }: { turn: ChatTurn; onUndo?: () => void }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="ml-8 rounded-lg bg-accent/10 px-3 py-2 whitespace-pre-wrap">{turn.ask}</p>
      <p className="whitespace-pre-wrap">{turn.reply}</p>
      {turn.edits.length > 0 && <ul className="space-y-2">{turn.edits.map((e, i) => <Edit key={i} edit={e} />)}</ul>}
      {turn.skipped > 0 && (
        <p className="text-amber-700 dark:text-amber-400">
          {turn.skipped} more change{turn.skipped === 1 ? '' : 's'} could not be applied. Quote the line you mean and try again.
        </p>
      )}
      {onUndo && (
        <button onClick={onUndo} className="inline-flex items-center gap-1.5 hover:text-accent"><Undo2 size={13} /> Undo</button>
      )}
    </div>
  );
}

type Props = {
  listingId: string;
  /** Null while there is no tailored resume yet: the first message tailors one. */
  turns: ChatTurn[] | null;
  disabled: boolean;
  onUpdate: ChatUpdate;
  /** Resolves false when tailoring failed. */
  tailor: () => Promise<boolean>;
};

export function TailorChat({ listingId, turns: saved, disabled, onUpdate, tailor }: Props) {
  const turns = saved ?? [];
  const [text, setText] = useState('');
  const [pending, setPending] = useState('');
  const [err, setErr] = useState('');
  const undoable = lastEdited(turns);
  const locked = disabled || !!pending;
  const post = async (body: { message: string } | { undo: true }, label: string) => {
    setErr('');
    try {
      if (!saved) {
        setPending('Tailoring your resume first…');
        if (!(await tailor())) return;
      }
      setPending(label);
      onUpdate(await postJson<ChatResponse>(`/api/jobs/${listingId}/tailor/chat`, body));
      if ('message' in body) setText('');
    } catch (e) { setErr(errorText(e, 'Could not apply that feedback')); } finally { setPending(''); }
  };
  const send = () => { if (text.trim() && !locked) post({ message: text.trim() }, 'Updating your resume…'); };
  const undo = () => post({ undo: true }, 'Undoing…');
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };
  return (
    <section className="border border-border rounded p-3 bg-bg space-y-3">
      <h4 className="text-sm font-semibold">Give feedback on this resume</h4>
      {turns.length === 0 && <p className="text-sm">Say what to change, remove or add. {!saved ? 'Your first message tailors the resume with the ticked rewrites, then applies your feedback.' : 'Your files and the ATS check update with each message.'}</p>}
      {turns.map((t, i) => <Turn key={i} turn={t} onUndo={i === undoable && !locked ? undo : undefined} />)}
      {pending && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={14} className="animate-spin" /> {pending}</p>}
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} maxLength={2000} rows={2} aria-label="Feedback on the tailored resume" placeholder="Drop the second bullet under my last job, and say I ran the migration myself" className="flex-1 min-w-0 px-2 py-1.5 rounded border border-border bg-surface text-sm" />
        <button type="submit" disabled={locked || !text.trim()} aria-label="Send feedback" className="p-2 rounded bg-accent text-white disabled:opacity-50"><Send size={14} /></button>
      </form>
    </section>
  );
}
