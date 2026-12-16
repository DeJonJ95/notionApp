// One tailoring pass: apply the approved tweaks, then build the ATS-safe copy
// from the result and audit it. A .docx base also yields the styled file with
// the user's own design; a PDF base can only yield the ATS-safe copy.

import { tailorDocx, type Tweak } from './docx';
import { docxBlocks, textBlocks, blocksText, type Block } from './docxBlocks';
import { plainDocx } from './plainDocx';
import { atsReport, docxHazards, type AtsReport, type Hazard } from './atsCheck';
import { isBlankLine, quotedLine, tweakSpan } from './textMatch';
import { coverage } from './keywords';
import { shapeForAts } from './atsShape';
import type { AtsId } from './atsProfiles';

export type TailorOutput = {
  styled: Buffer | null;
  plain: Buffer;
  applied: number;
  unmatched: Tweak[];
  report: AtsReport;
  /** The tailored resume as plain lines, before any ATS shaping. */
  text: string;
};

type Job = { title: string; keywords: string[]; ats?: AtsId };

function atsCopy(blocks: Block[], job: Job, hazards: Hazard[] = []): { plain: Buffer; report: AtsReport } {
  const id = job.ats ?? 'generic';
  const { blocks: shaped, changes, yearOnlyDates } = shapeForAts(blocks, id);
  return { plain: plainDocx(shaped), report: { ...atsReport(shaped, job, hazards), ats: { id, changes, yearOnlyDates } } };
}

function tailorBlocks(blocks: Block[], tweaks: Tweak[]): { blocks: Block[]; unmatched: Tweak[] } {
  let out = blocks;
  const unmatched = tweaks.filter((t) => {
    const at = quotedLine(out.map((b) => b.text), t.original);
    if (at < 0) return true;
    const { kind, text } = out[at];
    const [start, end] = tweakSpan(text, t.original, t.rewrite)!;
    const [first, ...added] = t.rewrite.trim().split(/\s*\n\s*/);
    const lines = [text.slice(0, start) + first + text.slice(end), ...added].filter((l) => !isBlankLine(l));
    out = [...out.slice(0, at), ...lines.map((l) => ({ kind, text: l })), ...out.slice(at + 1)];
    return false;
  });
  return { blocks: out, unmatched };
}

// Keyword count of the untailored resume, read by the same extractor as the report.
const countBefore = (base: Block[], job: Job) => coverage(blocksText(base), job.keywords).matched.length;

export function tailorFromDocx(original: Buffer, tweaks: Tweak[], job: Job): TailorOutput {
  const { bytes, applied, unmatched } = tailorDocx(original, tweaks);
  const blocks = docxBlocks(bytes);
  const { plain, report } = atsCopy(blocks, job, docxHazards(bytes));
  return { styled: bytes, plain, applied, unmatched, text: blocksText(blocks), report: { ...report, before: countBefore(docxBlocks(original), job) } };
}

export function tailorFromText(parsedText: string, tweaks: Tweak[], job: Job): TailorOutput {
  const wanted = tweaks.filter((t) => t.original.trim());
  const base = textBlocks(parsedText);
  const { blocks, unmatched } = tailorBlocks(base, wanted);
  const { plain, report } = atsCopy(blocks, job);
  return { styled: null, plain, applied: wanted.length - unmatched.length, unmatched, text: blocksText(blocks), report: { ...report, before: countBefore(base, job) } };
}
