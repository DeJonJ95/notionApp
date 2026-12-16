import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { logDeepSeek } from '@/lib/logUsage';
import { callDeepSeek } from '@/lib/jobs/deepseek';
import { ATS_IDS, asAtsId, detectAts } from '@/lib/jobs/atsProfiles';
import { dropFiles, fileLinks, keywordsOf, openResume, openTailored, storeFiles, type Tailor } from '@/lib/jobs/tailorFiles';
import {
  TAILOR_CHAT_SYSTEM, adoptFile, allEdits, asTailoring, buildTailorChatUser, lastEdited, parseProposal, refineEdits,
  type ChatTurn, type Tailoring,
} from '@/lib/jobs/tailorChat';
import { claimsLeft, withText } from '@/lib/jobs/points';
import { keywordsAdded } from '@/lib/jobs/keywords';
import type { TailorOutput } from '@/lib/jobs/tailorRun';

export const runtime = 'nodejs';
export const maxDuration = 60;

const bodySchema = z.union([
  z.object({ undo: z.literal(true) }),
  z.object({ turn: z.number().int().min(0), edit: z.number().int().min(0), text: z.string().trim().min(1).max(2000) }),
  z.object({ message: z.string().trim().min(1).max(2000) }),
]);

const builtFor = z.object({ ats: z.object({ id: z.enum(ATS_IDS) }) });

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

function loadListing(id: string, userId: string) {
  return prisma.jobListing.findFirst({
    where: { id, userId },
    select: {
      id: true, title: true, company: true, description: true, applyUrl: true, sourceUrl: true, ats: true,
      analysis: { select: { keywords: true } },
      application: {
        select: {
          id: true, tailoredR2Key: true, atsR2Key: true, atsReport: true, tailoring: true,
          resume: { select: { r2Key: true, parsedText: true, fileType: true } },
        },
      },
    },
  });
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadListing>>>;
type App = NonNullable<Loaded['application']>;

type Ask = { listing: Loaded; keywords: string[]; state: Tailoring; message: string; userId: string };

async function askModel(apiKey: string, { listing, keywords, state, message, userId }: Ask, tailor: Tailor): Promise<ChatTurn> {
  const base = tailor([]).text;
  const current = tailor(allEdits(state)).text;
  const { content, usage } = await callDeepSeek(
    apiKey,
    TAILOR_CHAT_SYSTEM,
    buildTailorChatUser({ job: listing, base, current, state, message }),
    { json: true, maxTokens: 3000, timeoutMs: 45_000 },
  );
  if (usage) logDeepSeek('applykit-tailor-chat', usage, userId);
  const { reply, edits: proposed } = parseProposal(content);
  const known = [base, ...state.tweaks.map((t) => t.rewrite), ...state.turns.map((t) => t.ask), message].join('\n');
  const edits = refineEdits(proposed, { current, known, keywords });
  const { unmatched } = tailor([...allEdits(state), ...edits]);
  const landed = edits.filter((e) => !unmatched.includes(e));
  return { ask: message, reply, edits: landed, skipped: proposed.length - landed.length };
}

type Opened = { state: Tailoring; tailor: Tailor; keywords: string[] };
type Change = Exclude<z.infer<typeof bodySchema>, { message: string }>;

/** The state after the user's own change to an earlier message, or why it cannot be made. */
function changeTurns({ state, tailor, keywords }: Opened, change: Change): Tailoring | string {
  if ('undo' in change) {
    const undone = lastEdited(state.turns);
    return undone < 0 ? 'There is nothing to undo' : { ...state, turns: state.turns.filter((_, i) => i !== undone) };
  }
  const { turn, edit, text } = change;
  const target = state.turns[turn]?.edits[edit];
  if (!target) return 'That change is no longer there. Reload and try again.';
  const before = [...state.tweaks, ...state.turns.slice(0, turn).flatMap((t) => t.edits), ...state.turns[turn].edits.slice(0, edit)];
  const rewrite = withText(target, text);
  const edited = { ...target, rewrite, adds: keywordsAdded(keywords, tailor(before).text, rewrite), unverified: claimsLeft(target.unverified, text) };
  const next = {
    ...state,
    turns: state.turns.map((t, i) => (i === turn ? { ...t, edits: t.edits.map((e, j) => (j === edit ? edited : e)) } : t)),
  };
  const lost = tailor(allEdits(next)).unmatched.length > tailor(allEdits(state)).unmatched.length;
  return lost ? 'A later change builds on that wording. Edit the later one, or undo it first.' : next;
}

async function openTailoring(listing: Loaded, app: App, file: string): Promise<Opened> {
  const keywords = keywordsOf(listing.analysis?.keywords);
  const ats = builtFor.safeParse(app.atsReport).data?.ats.id ?? asAtsId(listing.ats) ?? detectAts(listing.applyUrl, listing.sourceUrl);
  const job = { title: listing.title, keywords, ats };
  const stored = asTailoring(app.tailoring);
  if (stored && !stored.baseKey && app.resume) return { state: stored, tailor: await openResume(app.resume, job), keywords };
  const baseKey = stored?.baseKey ?? file;
  const state = stored?.baseKey ? stored : adoptFile(baseKey, stored);
  return { state, tailor: await openTailored(baseKey, !!app.tailoredR2Key, job), keywords };
}

// The files this request started from must still be the live ones; otherwise
// another tailor or message finished first and this result would erase it.
async function save(app: App, state: Tailoring, out: TailorOutput | null, owner: { userId: string; listingId: string }) {
  const files = out && { ...(await storeFiles(out, owner.userId, owner.listingId)), atsReport: out.report };
  const { count } = await prisma.jobApplication.updateMany({
    where: { id: app.id, atsR2Key: app.atsR2Key },
    data: { tailoring: state, ...files },
  });
  if (files) {
    const { tailoredR2Key, atsR2Key } = count ? app : files;
    await dropFiles([tailoredR2Key, atsR2Key].filter((k) => k !== state.baseKey));
  }
  if (!count) return fail('This resume changed while that was running. Reload and try again.', 409);
  return NextResponse.json({ turns: state.turns, files: files && { report: files.atsReport, ...fileLinks(files) } });
}

// One feedback message, undoing the last one, or rewording a change it made. The
// files are always rebuilt from the base resume plus every edit so far.
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const userId = await sessionUserId();
  if (!userId) return fail('Unauthorized', 401);
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return fail('DeepSeek API key not configured', 500);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Write your feedback in 2,000 characters or fewer', 400);

  const listing = await loadListing(id, userId);
  const app = listing?.application;
  const file = app?.tailoredR2Key ?? app?.atsR2Key;
  if (!listing || !app || !file) return fail('Tailor this resume first', 404);

  const owner = { userId, listingId: listing.id };
  try {
    const opened = await openTailoring(listing, app, file);
    const { state, tailor, keywords } = opened;
    if (!('message' in parsed.data)) {
      const next = changeTurns(opened, parsed.data);
      return typeof next === 'string' ? fail(next, 409) : await save(app, next, tailor(allEdits(next)), owner);
    }
    const turn = await askModel(apiKey, { listing, keywords, state, message: parsed.data.message, userId }, tailor);
    const next = { ...state, turns: [...state.turns, turn] };
    return await save(app, next, turn.edits.length ? tailor(allEdits(next)) : null, owner);
  } catch (e) {
    console.error('tailor chat failed:', e);
    return fail('Could not apply that feedback. Try again.', 502);
  }
}
