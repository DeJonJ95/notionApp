import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { MAX_LETTER } from '@/lib/jobs/coverLetter';
import { letterDocx, letterParts, letterPdf } from '@/lib/jobs/letterFile';
import { DOCX_MIME, PDF_MIME } from '@/lib/jobs/resumeFiles';

export const runtime = 'nodejs';

const bodySchema = z.object({
  letter: z.string().trim().min(1).max(MAX_LETTER),
  format: z.enum(['pdf', 'docx']),
  /** Today as the user's own clock and locale write it. */
  date: z.string().trim().max(40),
});

// The letter on screen as a PDF or Word file, headed with the name and contact
// lines of the resume this application uses.
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'That letter is empty or too long' }, { status: 400 });
  const { letter, format, date } = parsed.data;

  const listing = await prisma.jobListing.findFirst({
    where: { id, userId },
    select: { application: { select: { resume: { select: { parsedText: true } } } } },
  });
  if (!listing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const parts = letterParts(letter, listing.application?.resume?.parsedText ?? '', date);
  const bytes = format === 'pdf' ? await letterPdf(parts) : letterDocx(parts);
  return new NextResponse(Buffer.from(bytes), { headers: { 'Content-Type': format === 'pdf' ? PDF_MIME : DOCX_MIME, 'Cache-Control': 'no-store' } });
}
