'use client';
import { useRef, useState } from 'react';
import { editPoint, isOn, pointSchema, type Exchange, type Point } from '@/lib/jobs/points';
import { postJson, errorText } from './api';
import type { Analysis, Tweak } from './types';

type Drafted = { points: Point[]; reply: string; skipped: number };
type Args = { listingId: string; analysis: Analysis; resumeId: string; onChanged: () => void };

const keyOf = (t: Tweak) => JSON.stringify([t.original, t.rewrite]);

/** The points to review before tailoring: which are ticked, their wording, and new ones drafted from the chat. */
export function usePoints({ listingId, analysis, resumeId, onChanged }: Args) {
  const [points, setPoints] = useState(() => analysis.suggestedTweaks.flatMap((t) => pointSchema.safeParse(t).data ?? []));
  const [err, setErr] = useState('');
  const saving = useRef(Promise.resolve());
  const url = `/api/jobs/${listingId}/points`;
  const analyzedAt = analysis.createdAt;

  const ticked = points.filter(isOn);
  const forThis = (p: Point) => (p.resumeId ?? analysis.recommendedResumeId) === resumeId;
  const added = new Set(ticked.filter(forThis).flatMap((p) => p.adds));

  const replace = (i: number, point: Point) => {
    const next = points.map((p, j) => (j === i ? point : p));
    setPoints(next);
    saving.current = saving.current
      .then(() => postJson(url, { analyzedAt, points: next }))
      .then(() => { setErr(''); onChanged(); }, (e) => setErr(errorText(e, 'Could not save your change')));
  };
  const tick = (i: number, on: boolean) => replace(i, { ...points[i], on });
  const edit = (i: number, text: string) => {
    const resume = points[i].resumeId ?? analysis.recommendedResumeId ?? '';
    const have = analysis.coverage?.[resume] ?? analysis.keywords;
    replace(i, editPoint(points[i], text, { keywords: analysis.keywords, have }));
  };

  const draft = async (message: string, history: Exchange[]) => {
    await saving.current;
    const d = await postJson<Drafted>(url, { analyzedAt, points, draft: { resumeId, message, history } });
    const fresh = d.points.filter((p, i) => !points[i] || keyOf(points[i]) !== keyOf(p)).length;
    setPoints(d.points);
    onChanged();
    return { reply: d.reply, skipped: d.skipped, fresh };
  };

  const chosen = () => ticked.map(({ original, rewrite }) => ({ original, rewrite }));
  return { points, tick, edit, draft, added, chosen, err };
}
