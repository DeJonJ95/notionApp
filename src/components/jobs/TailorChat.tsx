'use client';
import { useState } from 'react';
import { Loader2, Undo2 } from 'lucide-react';
import { lastEdited } from '@/lib/jobs/tailorChat';
import { postJson, errorText } from './api';
import { ChatBox } from './ChatBox';
import { EditableChange, TweakFlags } from './TweakList';
import type { AtsReport, ChatTurn } from './types';

export type TailoredFiles = { report: AtsReport; downloadUrl: string | null; atsUrl: string | null };
type ChatResponse = { turns: ChatTurn[]; files: TailoredFiles | null };
export type ChatUpdate = (d: ChatResponse) => void;

type TurnProps = { turn: ChatTurn; locked: boolean; onEdit: (edit: number, text: string) => void; onUndo?: () => void };

function Turn({ turn, locked, onEdit, onUndo }: TurnProps) {
  return (
    <div className="space-y-2 text-sm">
      <p className="ml-8 rounded-lg bg-accent/10 px-3 py-2 whitespace-pre-wrap">{turn.ask}</p>
      <p className="whitespace-pre-wrap">{turn.reply}</p>
      {turn.edits.length > 0 && (
        <ul className="space-y-2">
          {turn.edits.map((e, i) => (
            <li key={i} className="border border-border rounded p-2 space-y-1">
              <EditableChange tweak={e} locked={locked} onEdit={(text) => onEdit(i, text)} />
              <TweakFlags tweak={e} source="neither your resume nor your feedback says" />
            </li>
          ))}
        </ul>
      )}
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

type Props = { listingId: string; turns: ChatTurn[]; disabled: boolean; onUpdate: ChatUpdate };
type Body = { message: string } | { undo: true } | { turn: number; edit: number; text: string };

export function TailorChat({ listingId, turns, disabled, onUpdate }: Props) {
  const [pending, setPending] = useState('');
  const [err, setErr] = useState('');
  const undoable = lastEdited(turns);
  const locked = disabled || !!pending;
  const post = async (body: Body, label: string) => {
    setErr(''); setPending(label);
    try {
      onUpdate(await postJson<ChatResponse>(`/api/jobs/${listingId}/tailor/chat`, body));
      return true;
    } catch (e) { setErr(errorText(e, 'Could not apply that feedback')); return false; } finally { setPending(''); }
  };
  return (
    <section className="border border-border rounded p-3 bg-bg space-y-3">
      <h4 className="text-sm font-semibold">Give feedback on this resume</h4>
      {turns.length === 0 && <p className="text-sm">Say what to change, remove or add, in your own words. Your files and the ATS check update with each message, and you can edit the wording after.</p>}
      {turns.map((t, i) => (
        <Turn key={i} turn={t} locked={locked} onEdit={(edit, text) => post({ turn: i, edit, text }, 'Saving your wording…')} onUndo={i === undoable && !locked ? () => post({ undo: true }, 'Undoing…') : undefined} />
      ))}
      {pending && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={14} className="animate-spin" /> {pending}</p>}
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <ChatBox label="Feedback on the tailored resume" placeholder="Drop the second bullet under my last job, and say I ran the migration myself" locked={locked} onSend={(message) => post({ message }, 'Updating your resume…')} />
    </section>
  );
}
