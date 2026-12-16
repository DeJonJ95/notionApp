// DOCX read + surgical tailoring. Tailoring edits word/document.xml in place
// with pizzip rather than regenerating the file, so the user's styling
// survives. Each tweak replaces only the span of text it quotes; runs before
// and after it keep their own formatting.

import mammoth from 'mammoth';
import PizZip from 'pizzip';
import { isBlankLine, quotedLine, tweakSpan } from './textMatch';
import { escapeXml, decodeXml } from './xmlText';

export async function parseDocx(buffer: Buffer): Promise<string> {
  const { value } = await mammoth.extractRawText({ buffer });
  return value.trim();
}

/** An empty rewrite removes the line; each newline in a rewrite starts a new line styled like the original. */
export type Tweak = { original: string; rewrite: string };

const WT_RE = /(<w:t\b[^>]*?)(?:\/>|>([\s\S]*?)<\/w:t>)/g;
// Innermost paragraphs only: a text box nests whole paragraphs inside a run.
const WP_RE = /<w:p\b(?:(?!<w:p\b)[\s\S])*?<\/w:p>/g;

type Run = { open: string; text: string; start: number; end: number };

function runsOf(paragraph: string): Run[] {
  const runs: Run[] = [];
  let at = 0;
  for (const m of paragraph.matchAll(WT_RE)) {
    const text = decodeXml(m[2] ?? '');
    runs.push({ open: m[1], text, start: at, end: at + text.length });
    at += text.length;
  }
  return runs;
}

function cut(run: Run, [a, b]: [number, number], rewrite: string, isFirst: boolean): string {
  const tail = b < run.end ? run.text.slice(b - run.start) : '';
  return isFirst ? run.text.slice(0, Math.max(0, a - run.start)) + rewrite + tail : tail;
}

// Swap [a, b) of the paragraph's text for `rewrite`. The first run touched
// carries the rewrite in its own formatting; later touched runs keep only
// their text past b, and untouched runs are left byte-for-byte alone.
function splice(paragraph: string, span: [number, number], rewrite: string): string {
  const runs = runsOf(paragraph);
  const touched = runs.filter((r) => r.start < span[1] && r.end > span[0]);
  if (!touched.length) return paragraph;
  let i = -1;
  return paragraph.replace(WT_RE, (whole) => {
    const run = runs[++i];
    if (!touched.includes(run)) return whole;
    const open = /xml:space=/.test(run.open) ? run.open : `${run.open} xml:space="preserve"`;
    return `${open}>${escapeXml(cut(run, span, rewrite, run === touched[0]))}</w:t>`;
  });
}

const textOf = (xml: string) => runsOf(xml).map((r) => r.text).join('');

// A fresh paragraph in the same style. Copying the whole source paragraph
// would duplicate its ids, bookmarks and drawings.
function paragraphLike(source: string, text: string): string {
  const props = (/<w:pPr>[\s\S]*?<\/w:pPr>/.exec(source)?.[0] ?? '').replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/, '');
  const runs = source.match(/<w:r\b[\s\S]*?<\/w:r>/g) ?? [];
  const body = runs.reduce((a, b) => (textOf(b).length > textOf(a).length ? b : a), '');
  const style = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(body)?.[0] ?? '';
  return `<w:p>${props}<w:r>${style}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function rewriteSpan(xml: string, span: [number, number], rewrite: string): string {
  const [first, ...added] = rewrite.trim().split(/\s*\n\s*/);
  return splice(xml, span, first) + added.map((line) => paragraphLike(xml, line)).join('');
}

// Word rejects a table cell or text box that does not end in a paragraph, and
// a section break or picture lives inside its paragraph, so those stay, emptied.
function dropBlank(xml: string, after: string): string {
  const keep = /^\s*<\/w:(tc|txbxContent)>/.test(after) || /<w:(sectPr|drawing|pict)\b/.test(xml);
  const kept = xml.replace(WP_RE, (p) => (isBlankLine(textOf(p)) ? '' : p));
  return kept || (keep ? xml.replace(/<w:numPr>[\s\S]*?<\/w:numPr>/, '') : '');
}

// Word stores text-box content twice; the second copy sits in mc:Fallback.
const inFallback = (xml: string, at: number) => xml.lastIndexOf('<mc:Fallback', at) > xml.lastIndexOf('</mc:Fallback>', at);

function applyTweak(xml: string, { original, rewrite }: Tweak): string | null {
  const texts = (xml.match(WP_RE) ?? []).map(textOf);
  const target = quotedLine(texts, original);
  if (target < 0) return null;
  const span = tweakSpan(texts[target], original, rewrite);
  let i = -1;
  return span && xml.replace(WP_RE, (paragraph: string, at: number) => {
    i++;
    if (i !== target && !(texts[i] === texts[target] && inFallback(xml, at))) return paragraph;
    const end = at + paragraph.length;
    return dropBlank(rewriteSpan(paragraph, span, rewrite), xml.slice(end, end + 40));
  });
}

/** Apply tweaks to WordprocessingML in order, returning the new XML and which tweaks landed. */
export function tailorXml(xml: string, tweaks: Tweak[]): { xml: string; hit: Set<Tweak> } {
  const hit = new Set<Tweak>();
  let out = xml;
  for (const tweak of tweaks) {
    const next = applyTweak(out, tweak);
    if (next === null) continue;
    out = next;
    hit.add(tweak);
  }
  return { xml: out, hit };
}

// A tweak rewrites the one paragraph it quotes, plus Word's duplicate of
// text-box content. Unlocated tweaks come back in `unmatched`.
export function tailorDocx(
  buffer: Buffer,
  tweaks: Tweak[],
): { bytes: Buffer; applied: number; unmatched: Tweak[] } {
  const zip = new PizZip(buffer);
  const docPath = 'word/document.xml';
  const xml = zip.file(docPath)?.asText();
  if (!xml) throw new Error('document.xml not found in .docx');

  const wanted = tweaks.filter((t) => t.original.trim());
  const { xml: newXml, hit } = tailorXml(xml, wanted);
  zip.file(docPath, newXml);
  const bytes = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
  return { bytes, applied: hit.size, unmatched: wanted.filter((t) => !hit.has(t)) };
}
