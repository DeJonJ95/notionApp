import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { isOwner } from '@/lib/owner';
import { prisma } from '@/lib/prisma';
import { sessionUserId } from '@/lib/sessionUser';
import { logDeepSeek } from '@/lib/logUsage';
import { callDeepSeek } from '@/lib/jobs/deepseek';
import { fetchHtml, pageText, pageUrl } from '@/lib/jobs/fetchPage';
import { pickResume, tailoredResume } from '@/lib/jobs/jobResume';
import {
  ANSWER_SYSTEM, MAX_ABOUT, MAX_ANSWERS, answerClaims, asAnswers, asLink, askSchema, buildAnswerUser, cleanAnswer, complaint, fitSentences, ownWords, triesFor,
  type Answers, type Ask,
} from '@/lib/jobs/answers';

export const runtime = 'nodejs';
export const maxDuration = 60;

const bodySchema = z.union([
  askSchema,
  z.object({ id: z.string(), answer: z.string().trim().min(1).max(5000) }),
  z.object({ id: z.string(), remove: z.literal(true) }),
]);

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

function loadListing(id: string, userId: string) {
  return prisma.jobListing.findFirst({
    where: { id, userId },
    select: {
      id: true, title: true, company: true, description: true, answers: true,
      analysis: { select: { recommendedResumeId: true } },
      application: { select: { resumeId: true, atsR2Key: true, tailoring: true } },
    },
  });
}
type Loaded = NonNullable<Awaited<ReturnType<typeof loadListing>>>;

const PASTE = 'Paste the text from it instead.';

/** The about text to answer from, reusing what was read last time from the same link. */
async function readAbout(about: string, saved: Answers['about']): Promise<Answers['about'] | string> {
  if (!about) return null;
  const link = asLink(about);
  if (!link) return { url: null, text: about.slice(0, MAX_ABOUT) };
  if (saved?.url === link) return saved;
  if (!isOwner(await auth())) return `Reading links is not available on this account yet. ${PASTE}`;
  const target = pageUrl(link);
  if (!target) return 'That link is not allowed.';
  const page = await fetchHtml(target, `Couldn't reach that page. ${PASTE}`);
  if ('error' in page) return page.error.includes(PASTE) ? page.error : `${page.error}. ${PASTE}`;
  const text = pageText(page.html).slice(0, MAX_ABOUT);
  return text.length < 150 ? `There was almost no text on that page. ${PASTE}` : { url: link, text };
}

async function write(apiKey: string, ask: Ask, userId: string): Promise<string> {
  const call = async (user: string) => {
    const { content, usage } = await callDeepSeek(apiKey, ANSWER_SYSTEM, user, { maxTokens: 900, temperature: 0.6, timeoutMs: 18_000 });
    if (usage) logDeepSeek('applykit-answer', usage, userId);
    return cleanAnswer(content);
  };
  const prompt = buildAnswerUser(ask);
  const first = await call(prompt);
  const redo = complaint(first, ask.limit, ownWords(ask));
  // A slow or failed second try still leaves a usable first one.
  const second = redo ? await call(`${prompt}\n\n${redo}`).catch(() => '') : '';
  return fitSentences(second || first, ask.limit);
}

async function saveAnswers(listingId: string, change: (current: Answers) => Answers) {
  const row = await prisma.jobListing.findUnique({ where: { id: listingId }, select: { answers: true } });
  const answers = change(asAnswers(row?.answers));
  await prisma.jobListing.update({ where: { id: listingId }, data: { answers } });
  return NextResponse.json({ answers });
}

async function answerQuestion(listing: Loaded, body: z.infer<typeof askSchema>, userId: string) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return fail('DeepSeek API key not configured', 500);
  const { question, note, limit, id } = body;
  const saved = asAnswers(listing.answers);
  if (!id && saved.items.length >= MAX_ANSWERS) return fail('This job has too many saved answers. Remove one first.', 409);
  const { application: app, analysis } = listing;
  const [about, base] = await Promise.all([readAbout(body.about, saved.about), pickResume(userId, [app?.resumeId, analysis?.recommendedResumeId])]);
  if (typeof about === 'string') return fail(about, 422);
  if (!base) return fail('Upload a resume first', 400);

  const { resume } = await tailoredResume(listing, base.parsedText);
  const tries = triesFor(saved.items.find((a) => a.id === id), body.ask);
  const ask: Ask = { job: listing, resume, about: about?.text ?? '', question, note, limit, tries };
  const answer = await write(apiKey, ask, userId);
  if (!answer) return fail('No answer came back. Try again.', 502);
  const item = { id: id ?? randomUUID(), question, note, limit, answer, unverified: answerClaims(ask, answer), past: tries };
  return saveAnswers(listing.id, ({ items }) => ({
    about, items: items.some((a) => a.id === item.id) ? items.map((a) => (a.id === item.id ? item : a)) : [item, ...items],
  }));
}

// Application-form answers for one job: write or rewrite one, save the user's
// own wording, or remove one.
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id: listingId } = await props.params;
  const userId = await sessionUserId();
  if (!userId) return fail('Unauthorized', 401);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Add a question, and a character limit between 50 and 2,000', 400);
  const body = parsed.data;
  const listing = await loadListing(listingId, userId);
  if (!listing) return fail('Listing not found', 404);

  try {
    if ('question' in body) return await answerQuestion(listing, body, userId);
    if ('remove' in body) return await saveAnswers(listing.id, (a) => ({ ...a, items: a.items.filter((x) => x.id !== body.id) }));
    return await saveAnswers(listing.id, (a) => ({
      ...a, items: a.items.map((x) => (x.id === body.id ? { ...x, answer: body.answer, unverified: [] } : x)),
    }));
  } catch (e) {
    console.error('application answer failed:', e);
    return fail('Could not write that answer. Try again.', 502);
  }
}
