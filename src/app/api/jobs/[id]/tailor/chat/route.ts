import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { logDeepSeek } from '@/lib/logUsage';
import { callDeepSeek } from '@/lib/jobs/deepseek';
import { ATS_IDS, asAtsId, detectAts } from '@/lib/jobs/atsProfiles';
import { dropFiles, fileLinks, keywordsOf, openResume, storeFiles, type Tailor } from '@/lib/jobs/tailorFiles';
import {
  TAILOR_CHAT_SYSTEM, allEdits, asTailoring, buildTailorChatUser, lastEdited, parseProposal, refineEdits,
  type ChatTurn, type Tailoring,
} from '@/lib/jobs/tailorChat';
import type { TailorOutput } from '@/lib/jobs/tailorRun';

export const runtime = 'nodejs';
export const maxDuration = 60;

const bodySchema = z.union([
  z.object({ undo: z.literal(true) }),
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

type Ask = { listing: Loaded; base: string; keywords: string[]; state: Tailoring; message: string; userId: string };

async function askModel(apiKey: string, { listing, base, keywords, state, message, userId }: Ask, tailor: Tailor): Promise<ChatTurn> {
  const current = tailor(allEdits(state)).text;
  const { content, usage } = await callDeepSeek(
    apiKey,
    TAILOR_CHAT_SYSTEM,
    buildTailorChatUser({ job: listing, base, current, turns: state.turns, message }),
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

// The files this request started from must still be the live ones; otherwise
// another tailor or message finished first and this result would erase it.
async function save(app: App, state: Tailoring, out: TailorOutput | null, owner: { userId: string; listingId: string }) {
  const files = out && { ...(await storeFiles(out, owner.userId, owner.listingId)), atsReport: out.report };
  const { count } = await prisma.jobApplication.updateMany({
    where: { id: app.id, atsR2Key: app.atsR2Key },
    data: { tailoring: state, ...files },
  });
  if (files) await dropFiles(count ? app : files);
  if (!count) return fail('This resume changed while that was running. Reload and try again.', 409);
  return NextResponse.json({ turns: state.turns, files: files && { report: files.atsReport, ...fileLinks(files) } });
}

// One feedback message, or undoing the last one, on the tailored resume. The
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
  const state = asTailoring(app?.tailoring);
  if (!listing || !app || !state) return fail('Tailor this resume first', 404);
  if (!app.resume) return fail('The base resume was deleted. Pick another one and tailor again.', 409);

  const owner = { userId, listingId: listing.id };
  const base = app.resume.parsedText;
  const keywords = keywordsOf(listing.analysis?.keywords);
  const ats = builtFor.safeParse(app.atsReport).data?.ats.id ?? asAtsId(listing.ats) ?? detectAts(listing.applyUrl, listing.sourceUrl);
  try {
    const tailor = await openResume(app.resume, { title: listing.title, keywords, ats });
    if ('undo' in parsed.data) {
      const undone = lastEdited(state.turns);
      if (undone < 0) return fail('There is nothing to undo', 409);
      const next = { ...state, turns: state.turns.filter((_, i) => i !== undone) };
      return await save(app, next, tailor(allEdits(next)), owner);
    }
    const turn = await askModel(apiKey, { listing, base, keywords, state, message: parsed.data.message, userId }, tailor);
    const next = { ...state, turns: [...state.turns, turn] };
    return await save(app, next, turn.edits.length ? tailor(allEdits(next)) : null, owner);
  } catch (e) {
    console.error('tailor chat failed:', e);
    return fail('Could not apply that feedback. Try again.', 502);
  }
}
