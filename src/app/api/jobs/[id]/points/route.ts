import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { logDeepSeek } from '@/lib/logUsage';
import { callDeepSeek } from '@/lib/jobs/deepseek';
import { keywordsOf, openResume } from '@/lib/jobs/tailorFiles';
import { MAX_POINTS, POINTS_SYSTEM, buildPointsUser, mergeDrafts, parseDrafts, pointSchema, type Point } from '@/lib/jobs/points';

export const runtime = 'nodejs';
export const maxDuration = 60;

const draftSchema = z.object({
  resumeId: z.string().min(1),
  message: z.string().trim().min(1).max(2000),
  history: z.array(z.object({ ask: z.string().max(2000), reply: z.string().max(2000) })).max(8),
});
const bodySchema = z.object({ analyzedAt: z.coerce.date(), points: z.array(pointSchema).max(MAX_POINTS), draft: draftSchema.optional() });

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

type Request = { listingId: string; userId: string; points: Point[]; ask: z.infer<typeof draftSchema> };

async function draftPoints(apiKey: string, { listingId, userId, points, ask }: Request) {
  const { resumeId, message, history } = ask;
  const [job, base] = await Promise.all([
    prisma.jobListing.findFirst({ where: { id: listingId, userId }, select: { title: true, company: true, description: true, analysis: { select: { keywords: true } } } }),
    prisma.resume.findFirst({ where: { id: resumeId, userId }, select: { r2Key: true, parsedText: true, fileType: true } }),
  ]);
  if (!job || !base) return null;
  const keywords = keywordsOf(job.analysis?.keywords);
  const tailor = await openResume(base, { title: job.title, keywords, ats: 'generic' });
  const { text } = tailor([]);
  const { content, usage } = await callDeepSeek(apiKey, POINTS_SYSTEM, buildPointsUser({ job, resume: text, points, history, message }), {
    json: true, maxTokens: 3000, timeoutMs: 45_000,
  });
  if (usage) logDeepSeek('applykit-points', usage, userId);
  const { reply, drafts } = parseDrafts(content);
  const lands = (t: { original: string; rewrite: string }) => tailor([t]).unmatched.length === 0;
  return { reply, ...mergeDrafts(points, drafts, { resume: { id: resumeId, text }, keywords, history, message, lands }) };
}

// Saves the points under review. With `draft`, first turns what the user said
// into new points. A re-analysis in the meantime makes the list stale.
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id: listingId } = await props.params;
  const userId = await sessionUserId();
  if (!userId) return fail('Unauthorized', 401);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Write your message in 2,000 characters or fewer', 400);
  const { analyzedAt, points, draft } = parsed.data;

  try {
    let result = { points, reply: '', skipped: 0 };
    if (draft) {
      const apiKey = process.env.DEEPSEEK_API_KEY;
      if (!apiKey) return fail('DeepSeek API key not configured', 500);
      const drafted = await draftPoints(apiKey, { listingId, userId, points, ask: draft });
      if (!drafted) return fail('Job or resume not found', 404);
      if (drafted.points.length > MAX_POINTS) return fail(`A job can hold ${MAX_POINTS} points. Tailor with these first.`, 409);
      result = drafted;
    }
    const { count } = await prisma.analysis.updateMany({
      where: { listingId, createdAt: analyzedAt, listing: { userId } },
      data: { suggestedTweaks: result.points },
    });
    if (!count) return fail('This job was re-analyzed. Reload and try again.', 409);
    return NextResponse.json(result);
  } catch (e) {
    console.error('resume points failed:', e);
    return fail('Could not save that. Try again.', 502);
  }
}
