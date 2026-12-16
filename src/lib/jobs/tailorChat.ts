// Feedback chat on a tailored resume. The model proposes line edits; this pins
// each one to text the resume really contains and flags any figure or rank that
// came from neither the resume nor the candidate.

import { z } from 'zod';
import { plainDashes } from '@/lib/prose';
import { keywordsAdded, unverifiedClaims } from './keywords';
import { matchEnding, snapQuote } from './textMatch';
import type { Tweak } from './docx';

const tweakSchema = z.object({ original: z.string(), rewrite: z.string() });
const editSchema = tweakSchema.extend({ adds: z.array(z.string()), unverified: z.array(z.string()) });
const turnSchema = z.object({ ask: z.string(), reply: z.string(), edits: z.array(editSchema), skipped: z.number() });
const tailoringSchema = z.object({ tweaks: z.array(tweakSchema), turns: z.array(turnSchema), baseKey: z.string().optional() });

export type ChatEdit = z.infer<typeof editSchema>;
export type ChatTurn = z.infer<typeof turnSchema>;
/** With a baseKey the edits apply to that file, because the resume it was tailored from is unknown or deleted. */
export type Tailoring = z.infer<typeof tailoringSchema>;

/** Null for applications tailored before the edits were stored. */
export function asTailoring(value: unknown): Tailoring | null {
  return tailoringSchema.safeParse(value).data ?? null;
}

/** Continue from the tailored file itself. Edits already in it can no longer be undone, so the turns keep only their words. */
export const adoptFile = (baseKey: string, state: Tailoring | null): Tailoring => ({
  tweaks: [], turns: (state?.turns ?? []).map((t) => ({ ...t, edits: [] })), baseKey,
});

/** Order matters: a later edit may quote what an earlier one wrote. */
export const allEdits = ({ tweaks, turns }: Tailoring): Tweak[] => [...tweaks, ...turns.flatMap((t) => t.edits)];

/** The newest message that changed the resume: the one Undo takes back. */
export const lastEdited = (turns: ChatTurn[]) => turns.reduce((last, t, i) => (t.edits.length ? i : last), -1);

export const WRITING_RULES = `WRITING
- What the candidate types is raw notes, never finished resume text. Write it up; do not paste their sentences or their phrasing.
- Open with a precise past-tense verb (present tense for a current role if the neighbouring bullets use it), then what was done, with what, and the purpose or result they gave. Drop "I", "my", "we", filler, hedging and casual wording. Fix spelling and product names.
- Polish the wording, never the facts: add no task, feature, scope or result they did not mention. End the line where their facts end. If they gave no result, do not close with one ("improving efficiency", "building confidence", "ensuring quality").
- Match the neighbouring lines in the same role: length, tense, punctuation and level of detail. One idea per bullet; split notes that cover separate work.
- Fit it to its surroundings: do not repeat what a nearby line says, and use the job posting's exact term for something the candidate really did.
- Example. NOTES: "i also was the one who set up the github actions stuff so ppl didnt have to deploy by hand anymore". LINE: "Automated deployments with GitHub Actions CI/CD pipelines, replacing manual releases."
- Only when the candidate asks for exact wording, such as "word it as" or "change it to say", use their words and fix nothing but errors.`;

export const TAILOR_CHAT_SYSTEM = `You revise a candidate's tailored resume from their direct feedback.

Return ONLY a JSON object: {"edits": [{"action": "replace" | "remove" | "add_after", "line": string, "text": string}], "reply": string}

EDITS
- "line" is ONE complete line copied character for character from CURRENT RESUME. Where a line contains " | ", copy only the part on one side of it.
- "replace" swaps that line for "text". "remove" deletes it and leaves "text" empty. "add_after" keeps it and puts "text" on a new line below.
- Each requested change is its own edit. Removing one bullet and adding another is two edits, a "remove" and an "add_after", even when both name the same line.
- To undo earlier wording, use the wording in BASE RESUME.
- Make every change the feedback asks for and leave every other line alone.
- If the candidate asks a question, or you need a fact only they can give, return no edits and answer or ask in "reply".

${WRITING_RULES}

TRUTH
- Anything the candidate states about their own work in this chat is fact, and you may use it.
- Otherwise use only what the resume shows. Never invent employers, titles, dates, metrics, certifications or skills, and never strengthen a claim beyond what the resume or the candidate said.
- If the feedback needs a detail nobody has given, such as a number, ask for it.

STYLE
- "reply" is 1-3 short sentences on what you changed or need. It must match the edits: never describe a change you did not include.
- Plain, direct prose. No em dashes. No "not X, but Y" phrasing.`;

const HISTORY_TURNS = 8;

type ChatPrompt = {
  job: { title: string; company: string; description: string };
  base: string;
  current: string;
  state: Tailoring;
  message: string;
};

export function buildTailorChatUser({ job, base, current, state, message }: ChatPrompt): string {
  const tailored = state.tweaks.map((t) => `WAS: ${t.original}\nNOW: ${t.rewrite}`).join('\n');
  const history = state.turns.slice(-HISTORY_TURNS).map((t) => `CANDIDATE: ${t.ask}\nYOU: ${t.reply}`).join('\n');
  return `ROLE: ${job.title} at ${job.company}

JOB POSTING:
"""
${job.description.slice(0, 6000)}
"""

BASE RESUME (before tailoring):
"""
${base.slice(0, 10000)}
"""

CURRENT RESUME:
"""
${current.slice(0, 12000)}
"""

REWRITES YOU ALREADY MADE WHEN TAILORING FOR THIS JOB, before this chat:
${tailored || '(none)'}

CHAT SO FAR:
${history || '(none)'}

CANDIDATE'S FEEDBACK:
${message}`;
}

const actionSchema = z.object({ action: z.enum(['replace', 'remove', 'add_after']), line: z.string(), text: z.string().default('') });
const proposalSchema = z.object({ reply: z.string(), edits: z.array(actionSchema).default([]) });

/** One tweak per quoted line, so removing a line and adding below it cannot undo each other. */
function toTweaks(actions: z.infer<typeof actionSchema>[]): Tweak[] {
  return [...new Set(actions.map((a) => a.line))].map((line) => {
    const own = actions.filter((a) => a.line === line);
    const changed = own.find((a) => a.action !== 'add_after');
    const added = own.filter((a) => a.action === 'add_after').map((a) => a.text);
    const kept = changed?.action === 'remove' ? '' : changed?.text ?? line;
    return { original: line, rewrite: [kept, ...added].filter((l) => l.trim()).join('\n') };
  });
}

export function parseProposal(content: string): { reply: string; edits: Tweak[] } {
  const json = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1);
  const { reply, edits } = proposalSchema.parse(JSON.parse(json));
  return { reply: plainDashes(reply.trim()), edits: toTweaks(edits) };
}

/** `known` is everything the candidate wrote or approved, so a figure from an earlier AI edit stays flagged. */
type Sources = { current: string; known: string; keywords: string[] };

/** Edits whose quoted line is really in the resume, with what each one adds. */
export function refineEdits(proposed: Tweak[], { current, known, keywords }: Sources): ChatEdit[] {
  return proposed.flatMap((e) => {
    const original = snapQuote(current, e.original);
    if (!original) return [];
    const rewrite = matchEnding(current, original, plainDashes(e.rewrite.trim()));
    if (original.replace(/\.$/, '') === rewrite.replace(/\.$/, '')) return [];
    return [{ original, rewrite, adds: keywordsAdded(keywords, current, rewrite), unverified: unverifiedClaims(known, rewrite) }];
  });
}
