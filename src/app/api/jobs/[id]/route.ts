import { NextRequest, NextResponse } from 'next/server';
import { sessionUserId } from '@/lib/sessionUser';
import { prisma } from '@/lib/prisma';
import { asTailoring } from '@/lib/jobs/tailorChat';
import { dropFiles } from '@/lib/jobs/tailorFiles';

export const runtime = 'nodejs';

// Remove a captured job. The analysis, application, and its events all
// cascade-delete with the listing (see schema.prisma onDelete: Cascade), so a
// single delete cleans up the whole pipeline. Generated files live in R2, so
// they are cleared separately on a best-effort basis.
export async function DELETE(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const listing = await prisma.jobListing.findFirst({
    where: { id: params.id, userId },
    select: { id: true, application: { select: { tailoredR2Key: true, atsR2Key: true, coverLetterR2Key: true, tailoring: true } } },
  });
  if (!listing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const app = listing.application;
  await dropFiles([app?.tailoredR2Key, app?.atsR2Key, app?.coverLetterR2Key, asTailoring(app?.tailoring)?.baseKey]);

  await prisma.jobListing.delete({ where: { id: listing.id } });
  return NextResponse.json({ ok: true });
}
