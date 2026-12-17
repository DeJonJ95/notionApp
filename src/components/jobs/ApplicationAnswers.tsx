'use client';
import { useState } from 'react';
import { ClipboardList, Loader2, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { LIMITS, MAX_LIMIT, MIN_LIMIT, RETRIES, type Answer } from '@/lib/jobs/answers';
import { EditableText } from './EditableText';
import { CopyButton } from './Outreach';
import { TweakFlags } from './TweakList';
import { useAnswers, type Question } from './useAnswers';
import type { Listing } from './types';

const FIELD = 'block w-full px-2 py-1.5 rounded border border-border bg-surface text-sm';
const START: Question = { question: '', note: '', limit: LIMITS[1].max };

const inRange = (limit: number) => Number.isInteger(limit) && limit >= MIN_LIMIT && limit <= MAX_LIMIT;

function LimitPicker({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (limit: number) => void }) {
  const [custom, setCustom] = useState(!LIMITS.some((l) => l.max === value));
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <select
        aria-label="Answer length"
        disabled={disabled}
        value={custom ? 'custom' : value}
        onChange={(e) => { setCustom(e.target.value === 'custom'); if (e.target.value !== 'custom') onChange(Number(e.target.value)); }}
        className="px-2 py-1.5 rounded border border-border bg-bg"
      >
        {LIMITS.map((l) => <option key={l.max} value={l.max}>{l.label} ({l.max} characters)</option>)}
        <option value="custom">The form&apos;s own limit…</option>
      </select>
      {custom && (
        <label className="inline-flex items-center gap-1.5">
          <input type="number" aria-label="Character limit" min={MIN_LIMIT} max={MAX_LIMIT} disabled={disabled} value={value || ''} onChange={(e) => onChange(Number(e.target.value))} className="w-20 px-2 py-1.5 rounded border border-border bg-bg" />
          characters
        </label>
      )}
    </span>
  );
}

function TryAgain({ id, busy, onPick }: { id: string; busy: boolean; onPick: (ask: string) => void }) {
  const [own, setOwn] = useState('');
  return (
    <form id={id} onSubmit={(e) => { e.preventDefault(); onPick(own.trim()); }} className="space-y-2 border-t border-border pt-3">
      <p className="font-semibold">What should change?</p>
      <div className="flex flex-wrap gap-2">
        {RETRIES.map((r) => (
          <button key={r.label} type="button" disabled={busy} onClick={() => onPick(r.ask)} className="px-2.5 py-1.5 rounded border border-border hover:border-accent hover:text-accent disabled:opacity-50">{r.label}</button>
        ))}
      </div>
      <div className="flex gap-2">
        <input aria-label="Say what to change" value={own} onChange={(e) => setOwn(e.target.value)} maxLength={500} disabled={busy} placeholder="Or say it yourself: mention the inventory app I built" className={FIELD} />
        <button type="submit" disabled={busy || !own.trim()} className="px-3 py-1.5 rounded bg-accent text-white disabled:opacity-50">Go</button>
      </div>
    </form>
  );
}

type ItemProps = { item: Answer; busy: boolean; onEdit: (answer: string) => void; onRewrite: (limit: number, ask?: string) => Promise<boolean>; onRemove: () => void };

function AnswerItem({ item, busy, onEdit, onRewrite, onRemove }: ItemProps) {
  const [limit, setLimit] = useState(item.limit);
  const [retrying, setRetrying] = useState(false);
  const blocked = busy || !inRange(limit);
  const retry = async (ask: string) => {
    if (await onRewrite(limit, ask)) setRetrying(false);
  };
  return (
    <div className="border border-border rounded p-3 bg-bg space-y-2 text-sm">
      <div className="flex items-start justify-between gap-3">
        <h4 className="font-semibold">{item.question}</h4>
        <CopyButton text={item.answer} />
      </div>
      <EditableText key={item.answer} value={item.answer} label={`Answer to: ${item.question}`} limit={item.limit} disabled={busy} onSave={onEdit} />
      <TweakFlags tweak={item} source="neither your resume, the posting nor the page says" />
      <div className="flex flex-wrap items-center gap-3">
        <LimitPicker value={limit} disabled={busy} onChange={setLimit} />
        <button onClick={() => onRewrite(limit)} disabled={blocked} className="inline-flex items-center gap-1.5 hover:text-accent disabled:opacity-50"><RefreshCw size={13} /> Rewrite</button>
        <button onClick={() => setRetrying(!retrying)} aria-expanded={retrying} aria-controls={`retry-${item.id}`} disabled={busy} className="inline-flex items-center gap-1.5 hover:text-accent disabled:opacity-50"><RotateCcw size={13} /> Try again</button>
        <button onClick={onRemove} disabled={busy} className="inline-flex items-center gap-1.5 hover:text-red-600 disabled:opacity-50"><Trash2 size={13} /> Remove</button>
      </div>
      {retrying && <TryAgain id={`retry-${item.id}`} busy={blocked} onPick={retry} />}
    </div>
  );
}

export function ApplicationAnswers({ listing, onChanged }: { listing: Listing; onChanged: () => void }) {
  const { about: savedAbout, items, busy, err, write, edit, remove } = useAnswers(listing, onChanged);
  const [draft, setDraft] = useState(START);
  const [about, setAbout] = useState(savedAbout);
  const set = (change: Partial<Question>) => setDraft((prev) => ({ ...prev, ...change }));
  const ready = draft.question.trim().length >= 3 && inRange(draft.limit);
  const submit = async () => {
    if (await write(draft, about)) setDraft({ ...START, limit: draft.limit });
  };
  return (
    <section className="rounded border border-border p-3 space-y-3">
      <h3 className="text-base font-semibold flex items-center gap-1.5"><ClipboardList size={16} /> Application questions</h3>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3 text-sm">
        <label className="block space-y-1">
          <span>Question from the application</span>
          <textarea value={draft.question} onChange={(e) => set({ question: e.target.value })} maxLength={1000} rows={1} placeholder="Why do you want to work here?" className={FIELD} />
        </label>
        <label className="block space-y-1">
          <span>About the company: a link to their about page, or text pasted from it</span>
          <textarea value={about} onChange={(e) => setAbout(e.target.value)} maxLength={60_000} rows={2} placeholder={`https://${listing.company.toLowerCase().replace(/[^a-z0-9]/g, '') || 'company'}.com/about`} className={`${FIELD} max-h-40`} />
        </label>
        <label className="block space-y-1">
          <span>Your own reason, if you have one (optional, makes it sound most like you)</span>
          <textarea value={draft.note} onChange={(e) => set({ note: e.target.value })} maxLength={1000} rows={1} placeholder="I used their app at my last job and liked how simple the checkout was" className={FIELD} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <LimitPicker value={draft.limit} disabled={!!busy} onChange={(limit) => set({ limit })} />
          <button type="submit" disabled={!!busy || !ready} className="px-3 py-1.5 rounded bg-accent text-white disabled:opacity-50">Write answer</button>
        </div>
      </form>
      {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={14} className="animate-spin" /> {busy}</p>}
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      {items.map((item) => (
        <AnswerItem
          key={item.id}
          item={item}
          busy={!!busy}
          onEdit={(answer) => edit(item.id, answer)}
          onRewrite={(limit, ask) => write({ ...item, limit, ask }, savedAbout)}
          onRemove={() => remove(item.id)}
        />
      ))}
    </section>
  );
}
