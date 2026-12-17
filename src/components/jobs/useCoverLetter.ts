'use client';
import { useRef, useState } from 'react';
import type { Exchange } from '@/lib/jobs/points';
import type { Revision } from '@/lib/jobs/coverLetter';
import { postJson, errorText } from './api';

/** `before` and `after` are set when the message changed the letter. */
export type LetterTurn = Exchange & { unverified: string[]; before?: string; after?: string };
type Args = { listingId: string; resumeId: string; savedUrl: string | null; onChanged: () => void };

const HISTORY = 8;

export function useCoverLetter({ listingId, resumeId, savedUrl, onChanged }: Args) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [letter, setLetter] = useState<string | null>(null);
  const [url, setUrl] = useState(savedUrl);
  const [turns, setTurns] = useState<LetterTurn[]>([]);
  const saving = useRef(Promise.resolve());
  const post = <T,>(body: unknown) => postJson<T & { url: string }>(`/api/jobs/${listingId}/coverletter`, body)
    .then((d) => { setUrl(d.url); onChanged(); return d; });

  const run = async (label: string, work: () => Promise<void>, fallback: string) => {
    setErr(''); setBusy(label);
    try { await saving.current; await work(); return true; } catch (e) { setErr(errorText(e, fallback)); return false; } finally { setBusy(''); }
  };

  const generate = () => {
    if (url && !confirm('Regenerating writes a new letter and replaces this one, including any changes you made. Continue?')) return;
    run('Writing your cover letter…', async () => {
      const d = await post<{ letter: string }>({ resumeId });
      setLetter(d.letter); setTurns([]);
    }, 'Cover letter generation failed');
  };

  const open = () => run('Opening…', async () => {
    const r = url ? await fetch(url) : null;
    if (!r?.ok) throw new Error('Could not load the saved letter');
    setLetter(await r.text());
  }, 'Could not load the saved letter');

  const save = (text: string) => {
    setLetter(text);
    saving.current = saving.current
      .then(() => post({ letter: text }))
      .then(() => setErr(''), (e) => setErr(errorText(e, 'Could not save your letter')));
  };

  const revise = (message: string) => run('Updating your letter…', async () => {
    const before = letter ?? '';
    const history = turns.slice(-HISTORY).map(({ ask, reply }) => ({ ask, reply: reply.slice(0, 2000) }));
    const d = await post<Revision>({ letter: before, message, history });
    const turn = { ask: message, reply: d.reply, unverified: d.unverified };
    setTurns((prev) => [...prev, d.letter ? { ...turn, before, after: d.letter } : turn]);
    if (d.letter) setLetter(d.letter);
  }, 'Could not apply that feedback');

  return { busy, err, letter, url, turns, generate, open, save, revise };
}
