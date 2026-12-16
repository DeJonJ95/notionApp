'use client';
import { useRef, useState } from 'react';
import { editPoint, pointSchema, type Exchange, type Point } from '@/lib/jobs/points';
import { postJson, errorText } from './api';
import type { Analysis, Tweak } from './types';

type Drafted = { points: Point[]; reply: string; skipped: number };
type Args = { listingId: string; analysis: Analysis; resumeId: string; onChanged: () => void };

const keyOf = (t: Tweak) => JSON.stringify([t.original, t.rewrite]);

/** The points to review before tailoring: which are ticked, their wording, and new ones drafted from the chat. */
export function usePoints({ listingId, analysis, resumeId, onChanged }: Args) {
  const [points, setPoints] = useState(() => analysis.suggestedTweaks.flatMap((t) => pointSchema.safeParse(t).data ?? []));
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState('');
  const saving = useRef(Promise.resolve());
  const url = `/api/jobs/${listingId}/points`;
  const analyzedAt = analysis.createdAt;

  // A point that adds a figure or a rank starts unticked: the user confirms the claim is true.
  const isOn = (p: Point) => ticks[keyOf(p)] ?? !p.unverified.length;
  const tick = (p: Point, on: boolean) => setTicks((prev) => ({ ...prev, [keyOf(p)]: on }));
  const ticked = points.filter(isOn);
  const forThis = (p: Point) => (p.resumeId ?? analysis.recommendedResumeId) === resumeId;
  const added = new Set(ticked.filter(forThis).flatMap((p) => p.adds));

  const edit = (i: number, text: string) => {
    const have = analysis.coverage?.[points[i].resumeId ?? ''] ?? [];
    const point = editPoint(points[i], text, { keywords: analysis.keywords, have });
    const next = points.map((p, j) => (j === i ? point : p));
    setPoints(next);
    tick(point, true);
    saving.current = saving.current
      .then(() => postJson(url, { analyzedAt, points: next }))
      .then(() => { setErr(''); onChanged(); }, (e) => setErr(errorText(e, 'Could not save your edit')));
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
  return { points, isOn, tick, edit, draft, added, chosen, err };
}
