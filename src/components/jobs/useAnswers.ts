'use client';
import { useRef, useState } from 'react';
import { asAnswers, asLink, type Answers } from '@/lib/jobs/answers';
import { postJson, errorText } from './api';
import type { Listing } from './types';

export type Question = { question: string; note: string; limit: number; id?: string; ask?: string };

export function useAnswers({ id: listingId, answers }: Listing, onChanged: () => void) {
  const [state, setState] = useState(() => asAnswers(answers));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const last = useRef<Promise<unknown>>(Promise.resolve());

  // One request at a time: each rewrites the same stored list.
  const post = (body: unknown, fallback: string) => {
    const sent = last.current.then(async () => {
      setErr('');
      try {
        setState((await postJson<{ answers: Answers }>(`/api/jobs/${listingId}/answers`, body)).answers);
        onChanged();
        return true;
      } catch (e) { setErr(errorText(e, fallback)); return false; }
    });
    last.current = sent;
    return sent;
  };

  const write = async ({ question, note, limit, id, ask }: Question, about: string) => {
    setBusy(asLink(about.trim()) && about.trim() !== state.about?.url ? 'Reading their page and writing…' : 'Writing…');
    try { return await post({ question, note, limit, id, ask, about }, 'Could not write that answer'); } finally { setBusy(''); }
  };
  const edit = (id: string, answer: string) => {
    setState((s) => ({ ...s, items: s.items.map((a) => (a.id === id ? { ...a, answer } : a)) }));
    post({ id, answer }, 'Could not save your edit');
  };
  const remove = (id: string) => post({ id, remove: true }, 'Could not remove that answer');

  return { about: state.about?.url ?? state.about?.text ?? '', items: state.items, busy, err, write, edit, remove };
}
