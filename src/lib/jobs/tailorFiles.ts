import { getBytes, putBytes, deleteObject } from '@/lib/r2';
import { tailorFromDocx, tailorFromText, type TailorOutput } from './tailorRun';
import { DOCX_MIME } from './resumeFiles';
import type { Tweak } from './docx';
import type { AtsId } from './atsProfiles';

type BaseResume = { r2Key: string; parsedText: string; fileType: string };
type Job = { title: string; keywords: string[]; ats: AtsId };
type FileKeys = { tailoredR2Key: string | null; atsR2Key: string | null };
export type Tailor = (tweaks: Tweak[]) => TailorOutput;

export function keywordsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

/** Fetches the base resume once; the returned function rebuilds it with any list of edits. */
export async function openResume(resume: BaseResume, job: Job): Promise<Tailor> {
  if (resume.fileType !== 'docx') return (tweaks) => tailorFromText(resume.parsedText, tweaks, job);
  const bytes = await getBytes(resume.r2Key);
  return (tweaks) => tailorFromDocx(bytes, tweaks, job);
}

/** Like openResume, for a file that is already tailored: its own keyword count is not a "before" figure. */
export async function openTailored(key: string, styled: boolean, job: Job): Promise<Tailor> {
  const bytes = await getBytes(key);
  return (tweaks) => {
    const out = tailorFromDocx(bytes, tweaks, job);
    const { before: _tailored, ...report } = out.report;
    return { ...out, styled: styled ? out.styled : null, report };
  };
}

export async function storeFiles(out: TailorOutput, userId: string, listingId: string) {
  const base = `${userId}/tailored/${listingId}-${Date.now()}`;
  const tailoredR2Key = out.styled ? `${base}.docx` : null;
  const atsR2Key = `${base}-ats.docx`;
  if (out.styled && tailoredR2Key) await putBytes(tailoredR2Key, out.styled, DOCX_MIME);
  await putBytes(atsR2Key, out.plain, DOCX_MIME);
  return { tailoredR2Key, atsR2Key };
}

export async function dropFiles(keys: (string | null | undefined)[]) {
  await Promise.all(keys.map((k) => k && deleteObject(k).catch(() => {})));
}

const link = (key: string | null) => (key ? `/api/files/download?key=${encodeURIComponent(key)}` : null);

export const fileLinks = (keys: FileKeys) => ({ downloadUrl: link(keys.tailoredR2Key), atsUrl: link(keys.atsR2Key) });
