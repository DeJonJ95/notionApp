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

export async function storeFiles(out: TailorOutput, userId: string, listingId: string) {
  const base = `${userId}/tailored/${listingId}-${Date.now()}`;
  const tailoredR2Key = out.styled ? `${base}.docx` : null;
  const atsR2Key = `${base}-ats.docx`;
  if (out.styled && tailoredR2Key) await putBytes(tailoredR2Key, out.styled, DOCX_MIME);
  await putBytes(atsR2Key, out.plain, DOCX_MIME);
  return { tailoredR2Key, atsR2Key };
}

export async function dropFiles(keys: FileKeys | null) {
  await Promise.all([keys?.tailoredR2Key, keys?.atsR2Key].map((k) => k && deleteObject(k).catch(() => {})));
}

const link = (key: string | null) => (key ? `/api/files/download?key=${encodeURIComponent(key)}` : null);

export const fileLinks = (keys: FileKeys) => ({ downloadUrl: link(keys.tailoredR2Key), atsUrl: link(keys.atsR2Key) });
