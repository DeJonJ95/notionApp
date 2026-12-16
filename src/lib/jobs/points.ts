// The points a user reviews before tailoring: the analysis's rewrites plus
// lines drafted from what they say in the chat. Stored on the analysis.

import { z } from 'zod';
import { plainDashes } from '@/lib/prose';
import { hasKeyword, keywordsAdded, unverifiedClaims } from './keywords';
import { matchEnding, snapQuote } from './textMatch';
import { WRITING_RULES } from './tailorChat';
import type { Tweak } from './docx';

export const MAX_POINTS = 60;

export const pointSchema = z.object({
  resumeId: z.string().nullish(),
  original: z.string(),
  rewrite: z.string(),
  reason: z.string().default(''),
  adds: z.array(z.string()).default([]),
  unverified: z.array(z.string()).default([]),
  /** The chat messages this point was drafted from. */
  ask: z.string().optional(),
  edited: z.boolean().optional(),
  /** The user's own tick or untick. */
  on: z.boolean().optional(),
});
export type Point = z.infer<typeof pointSchema>;

const bare = (line: string) => line.trim().replace(/[.;,]$/, '');

/** What a user sees and edits: for a line added below another, only the new text. */
export function pointParts({ original, rewrite }: Tweak): { isNew: boolean; text: string } {
  const [first, ...added] = rewrite.split('\n');
  const isNew = added.length > 0 && bare(first) === bare(original);
  return { isNew, text: isNew ? added.join('\n') : rewrite };
}

export const withText = (t: Tweak, text: string) => (pointParts(t).isNew ? `${t.original}\n${text}` : text);

/** Claims the user left in after editing stay flagged; anything they typed themselves is theirs to state. */
export const claimsLeft = (claims: string[], text: string) => {
  const present = unverifiedClaims('', text);
  return claims.filter((c) => present.includes(c));
};

/** A point that adds a figure or a rank starts unticked: the user confirms the claim is true. */
export const isOn = (p: Point) => p.on ?? !p.unverified.length;

type Vocabulary = { keywords: string[]; have: string[] };

export function editPoint(point: Point, text: string, { keywords, have }: Vocabulary): Point {
  return {
    ...point,
    rewrite: withText(point, text),
    adds: keywords.filter((k) => !have.includes(k) && hasKeyword(text, k)),
    unverified: claimsLeft(point.unverified, text),
    edited: true,
    on: true,
  };
}

/** Additions go first, while the line they sit under still reads as quoted; reversed so they end up in the order listed. */
export function applyOrder<T extends Tweak>(points: T[]): T[] {
  const added = points.filter((p) => pointParts(p).isNew);
  return [...added.reverse(), ...points.filter((p) => !pointParts(p).isNew)];
}

const sameLine = (a: Tweak, b: Tweak) => !pointParts(a).isNew && !pointParts(b).isNew && bare(a.original) === bare(b.original);

/** Re-analyzing replaces the model's own rewrites and keeps what the user wrote or asked for. */
export function keepOwnPoints(saved: unknown, fresh: Point[], resumes: { id: string; parsedText: string }[], keywords: string[]): Point[] {
  const own = (z.array(pointSchema).safeParse(saved).data ?? []).flatMap((p) => {
    const resume = resumes.find((r) => r.id === p.resumeId);
    return resume && (p.ask || p.edited) ? [{ ...p, adds: keywordsAdded(keywords, resume.parsedText, p.rewrite) }] : [];
  });
  return [...fresh.filter((f) => !own.some((o) => sameLine(o, f))), ...own];
}

export const POINTS_SYSTEM = `You help a candidate prepare resume points for one job before their resume is tailored. They tell you about their experience or give feedback; you draft points they will review, edit and approve.

Return ONLY a JSON object: {"points": [{"action": "add_after" | "replace" | "remove" | "revise", "line": string, "point": number, "text": string, "reason": string}], "reply": string}

ACTIONS
- "add_after" adds "text" as a new line below "line". Use it for experience the resume does not mention yet, placed among the bullets of the role where it happened.
- "replace" swaps "line" for "text". Use it when the new detail belongs to work an existing line already describes, and keep what that line already says.
- "remove" deletes "line".
- "revise" rewords one of the SUGGESTED POINTS: give its number in "point" and the full new wording in "text".
- "line" is ONE complete line copied character for character from RESUME. Where a line contains " | ", copy only the part on one side of it.
- "reason" is one short sentence on why this helps for the job.
- Work out which role the experience belongs to from the employer, dates, tools and type of work. If you cannot tell, ask in "reply" and draft nothing for it.
- If the candidate asks a question, return no points and answer in "reply".

${WRITING_RULES}

TRUTH
- Anything the candidate states about their own work is fact. Otherwise use only what the resume shows.
- Never invent employers, titles, dates, metrics, certifications, skills or results, and never strengthen a claim beyond what was said. If a number would make the point stronger, draft it without one and ask for it in "reply".

REPLY
- 1-3 short sentences on what you drafted or need. Never describe a point you did not include. The candidate can edit each point, so do not ask for approval.
- Plain, direct prose. No em dashes. No "not X, but Y" phrasing.`;

export type Exchange = { ask: string; reply: string };
type Job = { title: string; company: string; description: string };
type PointsPrompt = { job: Job; resume: string; points: Point[]; history: Exchange[]; message: string };

function describe(p: Point, i: number): string {
  const { isNew, text } = pointParts(p);
  return `${i + 1}. ${isNew ? 'NEW LINE BELOW' : 'REPLACES'}: ${p.original}\n   TEXT: ${text || '(line removed)'}`;
}

export function buildPointsUser({ job, resume, points, history, message }: PointsPrompt): string {
  return `ROLE: ${job.title} at ${job.company}

JOB POSTING:
"""
${job.description.slice(0, 6000)}
"""

RESUME:
"""
${resume.slice(0, 12000)}
"""

SUGGESTED POINTS:
${points.map(describe).join('\n') || '(none)'}

CHAT SO FAR:
${history.map((t) => `CANDIDATE: ${t.ask}\nYOU: ${t.reply}`).join('\n') || '(none)'}

CANDIDATE'S MESSAGE (raw notes, to be written up):
${message}`;
}

const draftSchema = z.object({
  action: z.enum(['add_after', 'replace', 'remove', 'revise']),
  line: z.string().nullish(),
  point: z.number().nullish(),
  text: z.string().nullish(),
  reason: z.string().nullish(),
});
export type Draft = z.infer<typeof draftSchema>;
const replySchema = z.object({ reply: z.string(), points: z.array(draftSchema).default([]) });

export function parseDrafts(content: string): { reply: string; drafts: Draft[] } {
  const { reply, points } = replySchema.parse(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
  return { reply: plainDashes(reply.trim()), drafts: points };
}

function draftTweak(draft: Draft, points: Point[], resume: string): Tweak | null {
  const text = plainDashes((draft.text ?? '').trim());
  if (!text && draft.action !== 'remove') return null;
  if (draft.action === 'revise') {
    const target = points[(draft.point ?? 0) - 1];
    return target ? { original: target.original, rewrite: withText(target, matchEnding(resume, target.original, text)) } : null;
  }
  const original = snapQuote(resume, draft.line ?? '');
  if (!original) return null;
  if (draft.action === 'add_after') return { original, rewrite: `${original}\n${matchEnding(resume, original, text)}` };
  return { original, rewrite: draft.action === 'remove' ? '' : matchEnding(resume, original, text) };
}

type Sources = {
  resume: { id: string; text: string };
  keywords: string[];
  history: Exchange[];
  message: string;
  /** False when the line cannot be found in the resume file itself. */
  lands: (t: Tweak) => boolean;
};

/** Adds each draft to the list. One that rewords a line already being reworded takes that point's place. */
export function mergeDrafts(points: Point[], drafts: Draft[], { resume, keywords, history, message, lands }: Sources): { points: Point[]; skipped: number } {
  const own = points.filter((p) => p.edited && !p.unverified.length).map((p) => p.rewrite);
  const known = [resume.text, ...own, ...points.map((p) => p.ask ?? ''), ...history.map((h) => h.ask), message].join('\n');
  const next = [...points];
  let skipped = 0;
  for (const draft of drafts) {
    const tweak = draftTweak(draft, points, resume.text);
    const revised = draft.action === 'revise' ? (draft.point ?? 0) - 1 : -1;
    if (!tweak || (revised < 0 && !lands(tweak))) { skipped++; continue; }
    const at = revised >= 0 ? revised : next.findIndex((p) => sameLine(p, tweak));
    const point: Point = {
      ...tweak,
      resumeId: next[revised]?.resumeId ?? resume.id,
      reason: plainDashes((draft.reason ?? '').trim()),
      adds: keywordsAdded(keywords, resume.text, tweak.rewrite),
      unverified: unverifiedClaims(known, tweak.rewrite),
      ask: [next[at]?.ask, message].filter(Boolean).join('\n'),
    };
    if (at < 0) next.push(point); else next[at] = point;
  }
  return { points: next, skipped };
}
