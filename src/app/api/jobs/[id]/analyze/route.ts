import { NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { logDeepSeek } from '@/lib/logUsage';
import { refineAnalysis } from '@/lib/jobs/refineAnalysis';
import { keepOwnPoints } from '@/lib/jobs/points';
import {
  ANALYZE_SYSTEM,
  buildAnalyzeUser,
  callDeepSeek,
  parseAnalysis,
  type AnalysisResult,
} from '@/lib/jobs/deepseek';

export const runtime = 'nodejs';
export const maxDuration = 60;

type ResumeRow = { id: string; label: string; parsedText: string };

// Guard against the model recommending a resume id that isn't ours.
function pickRecommended(result: AnalysisResult, resumes: ResumeRow[]): string {
  const validIds = new Set(resumes.map((r) => r.id));
  if (validIds.has(result.recommendedResumeId)) return result.recommendedResumeId;
  const best = [...result.scores].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  return best && validIds.has(best.resumeId) ? best.resumeId : resumes[0].id;
}

// Scan one listing against the user's resumes and persist the analysis
// (1:1, regenerable — re-running replaces it).
export async function POST(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'DeepSeek API key not configured' }, { status: 500 });

  const listing = await prisma.jobListing.findFirst({
    where: { id: params.id, userId },
    select: { id: true, title: true, company: true, description: true },
  });
  if (!listing) return NextResponse.json({ error: 'Listing not found' }, { status: 404 });

  const resumes = await prisma.resume.findMany({
    where: { userId },
    select: { id: true, label: true, parsedText: true },
    orderBy: { createdAt: 'asc' },
  });
  if (resumes.length === 0) {
    return NextResponse.json({ error: 'Upload at least one resume first' }, { status: 400 });
  }

  try {
    const { content, usage } = await callDeepSeek(
      apiKey,
      ANALYZE_SYSTEM,
      buildAnalyzeUser(listing, resumes),
      { json: true, maxTokens: 3000, timeoutMs: 45_000 },
    );
    if (usage) logDeepSeek('applykit-analyze', usage, userId);

    const parsed = parseAnalysis(content);
    parsed.recommendedResumeId = pickRecommended(parsed, resumes);
    const result = refineAnalysis(parsed, resumes);
    // Read after the model call, so points edited while it ran are kept.
    const saved = await prisma.analysis.findUnique({ where: { listingId: listing.id }, select: { suggestedTweaks: true } });
    const data = {
      keywords: result.keywords,
      requirements: result.requirements,
      recommendedResumeId: result.recommendedResumeId,
      scores: result.scores,
      suggestedTweaks: keepOwnPoints(saved?.suggestedTweaks, result.suggestedTweaks, resumes, result.keywords),
      gaps: result.gaps,
      atsNotes: result.atsNotes,
      coverage: result.coverage,
    };
    const analysis = await prisma.analysis.upsert({
      where: { listingId: listing.id },
      create: { listingId: listing.id, ...data },
      update: { ...data, createdAt: new Date() },
    });

    return NextResponse.json({ analysis });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Analysis failed' }, { status: 502 });
  }
}
