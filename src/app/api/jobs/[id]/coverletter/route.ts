import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { putBytes } from '@/lib/r2';
import { logDeepSeek } from '@/lib/logUsage';
import { callDeepSeek, COVER_LETTER_SYSTEM, buildCoverLetterUser } from '@/lib/jobs/deepseek';
import { MAX_LETTER, REVISE_LETTER_SYSTEM, buildReviseLetterUser, parseRevision, type LetterFeedback } from '@/lib/jobs/coverLetter';
import { pointParts } from '@/lib/jobs/points';
import { allEdits, asTailoring } from '@/lib/jobs/tailorChat';
import { dropFiles, openTailored } from '@/lib/jobs/tailorFiles';

export const runtime = 'nodejs';
export const maxDuration = 60;

const letter = z.string().trim().min(1).max(MAX_LETTER);
const bodySchema = z.union([
  z.object({
    letter,
    message: z.string().trim().min(1).max(2000),
    history: z.array(z.object({ ask: z.string().max(2000), reply: z.string().max(2000) })).max(8),
  }),
  z.object({ letter }),
  z.object({ resumeId: z.string().min(1) }),
]);

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const linkTo = (key: string) => `/api/files/download?key=${encodeURIComponent(key)}`;

function loadListing(id: string, userId: string) {
  return prisma.jobListing.findFirst({
    where: { id, userId },
    select: {
      id: true, title: true, company: true, description: true,
      application: { select: { id: true, resumeId: true, atsR2Key: true, coverLetterR2Key: true, tailoring: true, resume: { select: { parsedText: true } } } },
    },
  });
}
type Loaded = NonNullable<Awaited<ReturnType<typeof loadListing>>>;

type Background = { resume: string; tailored: string[] };

/** The resume as tailored for this job, with the lines that changed. `untailored` stands in when there is no readable tailored file. */
async function background({ title, application: app }: Loaded, untailored: string): Promise<Background> {
  if (!app?.atsR2Key) return { resume: untailored, tailored: [] };
  const state = asTailoring(app.tailoring);
  const tailored = state ? allEdits(state).map((t) => pointParts(t).text).filter(Boolean) : [];
  try {
    const tailor = await openTailored(app.atsR2Key, false, { title, keywords: [], ats: 'generic' });
    return { resume: tailor([]).text, tailored };
  } catch {
    return { resume: untailored, tailored };
  }
}

async function storeText(text: string, userId: string, listingId: string): Promise<string> {
  const key = `${userId}/coverletters/${listingId}-${Date.now()}.txt`;
  await putBytes(key, Buffer.from(text, 'utf-8'), 'text/plain');
  return key;
}

async function generate(apiKey: string, listing: Loaded, resumeId: string, userId: string) {
  const resume = await prisma.resume.findFirst({ where: { id: resumeId, userId }, select: { parsedText: true } });
  if (!resume) return fail('Resume not found', 404);
  const app = listing.application;
  const isTailored = !!app?.atsR2Key;
  // Picking a different resume than the tailored one means writing from that one.
  const other = isTailored && !!app.resumeId && app.resumeId !== resumeId;
  const source = other ? { resume: resume.parsedText, tailored: [] } : await background(listing, resume.parsedText);
  const { content, usage } = await callDeepSeek(apiKey, COVER_LETTER_SYSTEM, buildCoverLetterUser(listing, source.resume, source.tailored), { maxTokens: 900, temperature: 0.4 });
  if (usage) logDeepSeek('applykit-coverletter', usage, userId);
  const text = content.trim();
  if (!text) return fail('Generation failed', 502);

  const key = await storeText(text, userId, listing.id);
  await prisma.jobApplication.upsert({
    where: { listingId: listing.id },
    create: { userId, listingId: listing.id, resumeId, coverLetterR2Key: key, status: 'SAVED' },
    // The tailoring chat rebuilds files from resumeId, so a tailored application keeps its own.
    update: { coverLetterR2Key: key, ...(isTailored ? {} : { resumeId }) },
  });
  await dropFiles([app?.coverLetterR2Key]);
  return NextResponse.json({ letter: text, url: linkTo(key) });
}

async function revise(apiKey: string, feedback: LetterFeedback, userId: string) {
  const { content, usage } = await callDeepSeek(apiKey, REVISE_LETTER_SYSTEM, buildReviseLetterUser(feedback), { json: true, maxTokens: 3000, timeoutMs: 45_000 });
  if (usage) logDeepSeek('applykit-coverletter-chat', usage, userId);
  return parseRevision(content, feedback);
}

/** Swaps the stored letter. Null when another save or generation replaced it first. */
async function replaceLetter(listing: Loaded, app: NonNullable<Loaded['application']>, text: string, userId: string): Promise<string | null> {
  const key = await storeText(text, userId, listing.id);
  const { count } = await prisma.jobApplication.updateMany({ where: { id: app.id, coverLetterR2Key: app.coverLetterR2Key }, data: { coverLetterR2Key: key } });
  await dropFiles([count ? app.coverLetterR2Key : key]);
  return count ? linkTo(key) : null;
}

type Change = { letter: string; message?: string; history?: LetterFeedback['history'] };

async function change(apiKey: string, listing: Loaded, { letter: text, message, history = [] }: Change, userId: string) {
  const app = listing.application;
  if (!app?.coverLetterR2Key) return fail('Generate a cover letter first', 404);
  const revision = message
    ? await revise(apiKey, { letter: text, message, history, job: listing, ...(await background(listing, app.resume?.parsedText ?? '')) }, userId)
    : { letter: text, reply: '', unverified: [] };
  const url = await replaceLetter(listing, app, revision.letter ?? text, userId);
  return url ? NextResponse.json({ ...revision, url }) : fail('This letter changed while that was running. Reload and try again.', 409);
}

// Writes a cover letter, saves the user's own edits to it, or revises it from
// their feedback. Edits arrive as the full text, which is what gets stored.
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const userId = await sessionUserId();
  if (!userId) return fail('Unauthorized', 401);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('That letter or message is empty or too long', 400);
  const body = parsed.data;

  const listing = await loadListing(id, userId);
  if (!listing) return fail('Not found', 404);
  const apiKey = process.env.DEEPSEEK_API_KEY ?? '';
  const asksModel = 'resumeId' in body || 'message' in body;
  if (asksModel && !apiKey) return fail('DeepSeek API key not configured', 500);

  try {
    return 'resumeId' in body ? await generate(apiKey, listing, body.resumeId, userId) : await change(apiKey, listing, body, userId);
  } catch (e) {
    console.error('cover letter failed:', e);
    return fail('Could not update the cover letter. Try again.', 502);
  }
}
