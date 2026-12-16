import { NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { logCall, logDeepSeek } from '@/lib/logUsage';
import { callDeepSeek, RECRUITER_MSG_SYSTEM, buildRecruiterMsgUser } from '@/lib/jobs/deepseek';
import type { TailorOutput } from '@/lib/jobs/tailorRun';
import { dropFiles, fileLinks, keywordsOf, openResume, storeFiles } from '@/lib/jobs/tailorFiles';
import { asTailoring } from '@/lib/jobs/tailorChat';
import { MAX_POINTS, applyOrder } from '@/lib/jobs/points';
import { plainDashes } from '@/lib/prose';
import { ATS_IDS, asAtsId, detectAts } from '@/lib/jobs/atsProfiles';
import { z } from 'zod';

export const runtime = 'nodejs';
export const maxDuration = 60;

const bodySchema = z.object({
  resumeId: z.string().min(1),
  tweaks: z
    .array(z.object({ original: z.string(), rewrite: z.string() }))
    .max(MAX_POINTS)
    .default([]),
  ats: z.enum(ATS_IDS).optional(),
});

type Job = { title: string; company: string; description: string };

// Best-effort: a failed outreach message must not fail the tailoring.
async function recruiterMessage(job: Job, resumeText: string, userId: string): Promise<string | null> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return null;
  try {
    const { content, usage } = await callDeepSeek(apiKey, RECRUITER_MSG_SYSTEM, buildRecruiterMsgUser(job, resumeText), {
      maxTokens: 220,
      temperature: 0.5,
    });
    if (usage) logDeepSeek('applykit-recruiter-msg', usage, userId);
    return plainDashes(content.trim()) || null;
  } catch {
    return null;
  }
}

// Apply the approved tweaks, store the styled and ATS-safe files plus the ATS
// report on the JobApplication, and drop the files they replace (at most one
// set per application). Unlocated tweaks come back so the UI can flag them.
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const listing = await prisma.jobListing.findFirst({
    where: { id: params.id, userId },
    select: { id: true, field: true, title: true, company: true, description: true, applyUrl: true, sourceUrl: true, ats: true, analysis: { select: { keywords: true } } },
  });
  if (!listing) return NextResponse.json({ error: 'Listing not found' }, { status: 404 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 });
  }
  const { resumeId } = parsed.data;
  const tweaks = applyOrder(parsed.data.tweaks);
  const ats = parsed.data.ats ?? asAtsId(listing.ats) ?? detectAts(listing.applyUrl, listing.sourceUrl);

  const resume = await prisma.resume.findFirst({ where: { id: resumeId, userId }, select: { r2Key: true, parsedText: true, fileType: true } });
  if (!resume) return NextResponse.json({ error: 'Resume not found' }, { status: 404 });

  const pendingMessage = recruiterMessage(listing, resume.parsedText, userId);
  let out: TailorOutput;
  try {
    const tailor = await openResume(resume, { title: listing.title, keywords: keywordsOf(listing.analysis?.keywords), ats });
    out = tailor(tweaks);
  } catch {
    return NextResponse.json({ error: 'Could not tailor that resume' }, { status: 422 });
  }

  const prev = await prisma.jobApplication.findUnique({ where: { listingId: listing.id }, select: { tailoredR2Key: true, atsR2Key: true, tailoring: true } });
  const keys = await storeFiles(out, userId, listing.id);
  const message = await pendingMessage;

  const files = { resumeId, ...keys, atsReport: out.report, tailoring: { tweaks, turns: [] }, recruiterMessage: message };
  const application = await prisma.jobApplication.upsert({
    where: { listingId: listing.id },
    create: { userId, listingId: listing.id, field: listing.field, status: 'SAVED', ...files },
    update: files,
    select: { id: true, tailoredR2Key: true, atsR2Key: true, status: true },
  });

  await dropFiles([prev?.tailoredR2Key, prev?.atsR2Key, asTailoring(prev?.tailoring)?.baseKey]);

  logCall('applykit', 'tailor', { userId });
  return NextResponse.json({
    application,
    applied: out.applied,
    unmatched: out.unmatched,
    recruiterMessage: message,
    report: out.report,
    tailoredFile: !!keys.tailoredR2Key,
    ...fileLinks(keys),
  });
}
