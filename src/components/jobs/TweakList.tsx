'use client';
import { AlertTriangle } from 'lucide-react';
import { pointParts, type Point } from '@/lib/jobs/points';
import { EditableText } from './EditableText';
import type { Tweak } from './types';

type Props = {
  points: Point[];
  error: string;
  locked: boolean;
  isOn: (p: Point) => boolean;
  onToggle: (p: Point, on: boolean) => void;
  onEdit: (i: number, text: string) => void;
};

/** The line a change touches, and its new wording to type over. */
export function EditableChange({ tweak, locked, onEdit }: { tweak: Tweak; locked: boolean; onEdit: (text: string) => void }) {
  const { isNew, text } = pointParts(tweak);
  return (
    <>
      <div className={isNew ? '' : 'line-through decoration-red-400/70'}>{isNew && 'Added below: '}{tweak.original}</div>
      {text ? <EditableText key={text} value={text} label={`Wording for: ${tweak.original}`} disabled={locked} onSave={onEdit} /> : <div className="font-medium">Removed</div>}
    </>
  );
}

export function TweakList({ points, error, locked, isOn, onToggle, onEdit }: Props) {
  if (!points.length) return null;
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">Suggested points</h4>
      <p className="text-sm">Edit the wording however you like, and tick the ones that are true for you. Ticked points go into your resume when you tailor.</p>
      {points.map((p, i) => (
        <div key={i} className="flex gap-2 text-sm border border-border rounded p-2">
          <input type="checkbox" aria-label={`Use the point for: ${p.original}`} checked={isOn(p)} disabled={locked} onChange={(e) => onToggle(p, e.target.checked)} className="mt-1 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <EditableChange tweak={p} locked={locked} onEdit={(text) => onEdit(i, text)} />
            {p.reason && <div className="text-xs">{p.reason}</div>}
            <TweakFlags tweak={p} source={p.ask ? 'neither your resume nor your message says' : 'your original line does not say'} />
          </div>
        </div>
      ))}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </section>
  );
}

export function TweakFlags({ tweak, source }: { tweak: Pick<Tweak, 'adds' | 'unverified'>; source: string }) {
  const adds = tweak.adds ?? [];
  const claims = tweak.unverified ?? [];
  if (!adds.length && !claims.length) return null;
  return (
    <div className="flex flex-wrap gap-1 pt-0.5">
      {adds.map((k) => (
        <span key={k} className="text-xs px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">+ {k}</span>
      ))}
      {claims.length > 0 && (
        <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 inline-flex items-center gap-1">
          <AlertTriangle size={11} /> Adds {claims.map((c) => `"${c}"`).join(', ')}, which {source}. Keep it only if it is true.
        </span>
      )}
    </div>
  );
}
