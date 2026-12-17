// Feedback on a generated cover letter: the model returns the whole letter
// with only the requested changes made.

import { z } from 'zod';
import { plainDashes } from '@/lib/prose';
import { unverifiedClaims } from './keywords';
import type { Exchange } from './points';

export const MAX_LETTER = 10_000;

export const REVISE_LETTER_SYSTEM = `You revise a candidate's cover letter from their direct feedback.

Return ONLY a JSON object: {"letter": string | null, "reply": string}

LETTER
- "letter" is the complete revised letter as plain text, with a blank line between paragraphs.
- Make every change the feedback asks for and copy everything else word for word. The candidate may have edited the letter by hand, so keep their wording.
- What the candidate types is raw notes. Write new details up in the letter's own voice, in the paragraph where they fit; do not paste their sentences. When they give exact wording, such as "word it as", use it and fix nothing but errors.
- If the candidate asks a question, or you need a fact only they can give, set "letter" to null and answer or ask in "reply".

TRUTH
- Anything the candidate states about themselves is fact. Otherwise use only what the letter, RESUME and TAILORED LINES show.
- Never invent employers, titles, dates, metrics, certifications, skills or results. Add no result or detail the candidate did not give.

STYLE
- First person, plain and direct. No em dashes. No "not X, but Y" phrasing. No placeholders or brackets.
- "reply" is 1-2 short sentences on what you changed or need. Never describe a change you did not make.`;

type Job = { title: string; company: string; description: string };
export type LetterFeedback = { job: Job; resume: string; tailored: string[]; letter: string; history: Exchange[]; message: string };

export function buildReviseLetterUser({ job, resume, tailored, letter, history, message }: LetterFeedback): string {
  return `ROLE: ${job.title} at ${job.company}

JOB POSTING:
"""
${job.description.slice(0, 4000)}
"""

RESUME:
"""
${resume.slice(0, 8000)}
"""

TAILORED LINES the candidate approved for this job:
${tailored.join('\n').slice(0, 5000) || '(none)'}

CHAT SO FAR:
${history.map((t) => `CANDIDATE: ${t.ask}\nYOU: ${t.reply}`).join('\n') || '(none)'}

CURRENT LETTER:
"""
${letter}
"""

CANDIDATE'S FEEDBACK:
${message}`;
}

const replySchema = z.object({ letter: z.string().nullish(), reply: z.string() });

export type Revision = { letter: string | null; reply: string; unverified: string[] };

/** A null letter means nothing changed. Figures or ranks found in none of the sources are flagged. */
export function parseRevision(content: string, feedback: LetterFeedback): Revision {
  const raw = replySchema.parse(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
  const { job, resume, tailored, history, message } = feedback;
  const text = plainDashes((raw.letter ?? '').trim());
  const letter = text && text !== feedback.letter.trim() ? text : null;
  const known = [job.title, job.description, resume, ...tailored, ...history.map((h) => h.ask), message, feedback.letter].join('\n');
  return { letter, reply: plainDashes(raw.reply.trim()), unverified: letter ? unverifiedClaims(known, letter) : [] };
}
