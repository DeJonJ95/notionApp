import { prisma } from '@/lib/prisma';
import { pointParts } from './points';
import { allEdits, asTailoring } from './tailorChat';
import { openTailored } from './tailorFiles';

/** The resume the candidate is using for a job: the first preferred one that still exists, else their first. */
export async function pickResume(userId: string, preferred: unknown[]) {
  const resumes = await prisma.resume.findMany({
    where: { userId },
    select: { id: true, label: true, parsedText: true },
    orderBy: { createdAt: 'asc' },
  });
  return preferred.map((id) => resumes.find((r) => r.id === id)).find(Boolean) ?? resumes[0] ?? null;
}

type Tailored = { title: string; application: { atsR2Key: string | null; tailoring: unknown } | null };

/** The resume as tailored for this job, with the lines that changed. `untailored` stands in when there is no readable tailored file. */
export async function tailoredResume({ title, application: app }: Tailored, untailored: string): Promise<{ resume: string; tailored: string[] }> {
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
