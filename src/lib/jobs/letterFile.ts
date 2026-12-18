// The cover letter as a file to upload: a plain business letter with the
// candidate's name and contact details from their resume, the date, then the text.

import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { CONTACT } from './docxBlocks';
import { docxFile } from './plainDocx';
import { escapeXml } from './xmlText';

export type LetterParts = { name: string; contact: string[]; date: string; paragraphs: string[][] };

const isName = (line: string) => line.length <= 40 && !/[@\d|]/.test(line);

const CONTACT_WIDTH = 80;

/** Contact details a few to a line, so a long row never wraps and leaves a "|" hanging. */
function contactLines(lines: string[]): string[] {
  const out: string[] = [];
  for (const item of lines.flatMap((l) => l.split('|')).map((i) => i.trim()).filter(Boolean)) {
    const last = out.at(-1);
    if (last !== undefined && `${last} | ${item}`.length <= CONTACT_WIDTH) out[out.length - 1] = `${last} | ${item}`;
    else out.push(item);
  }
  return out;
}

/** No header or date when the letter already opens with the candidate's name: it was written with its own. */
export function letterParts(letter: string, resume: string, date: string): LetterParts {
  const paragraphs = letter.trim().split(/\n\s*\n/).map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean)).filter((p) => p.length);
  const top = resume.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 8);
  const name = top[0] && isName(top[0]) ? top[0] : '';
  const opening = paragraphs.flat().slice(0, 3).join('\n').toLowerCase();
  if (name && opening.includes(name.toLowerCase())) return { name: '', contact: [], date: '', paragraphs };
  return { name, contact: contactLines(top.slice(1).filter((l) => CONTACT.test(l))), date, paragraphs };
}

const run = (lines: string[]) => lines.map((l) => `<w:t xml:space="preserve">${escapeXml(l)}</w:t>`).join('<w:br/>');
const para = (lines: string[], after: number, style = '') =>
  `<w:p><w:pPr>${style}<w:spacing w:after="${after}"/></w:pPr><w:r>${run(lines)}</w:r></w:p>`;

export function letterDocx({ name, contact, date, paragraphs }: LetterParts): Buffer {
  const head = [
    name && para([name], 40, '<w:pStyle w:val="Title"/>'),
    contact.length && para(contact, 280),
    date && para([date], 280),
  ].filter(Boolean);
  return docxFile([...head, ...paragraphs.map((p) => para(p, 200))].join(''));
}

const PAGE = { width: 612, height: 792, margin: 72 };
const BODY = 11;
const LEADING = 15.5;

/** Letters with a stroke, which Unicode does not split into letter plus accent. */
const UNACCENTED: Record<string, string> = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i' };

/** Text the standard PDF fonts can draw: accents are dropped from letters they lack, anything else becomes "?". */
function drawable(text: string, font: PDFFont): string {
  const known = new Set(font.getCharacterSet());
  const fit = (ch: string) => {
    if (known.has(ch.codePointAt(0)!)) return ch;
    const plain = UNACCENTED[ch] ?? ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    return plain && [...plain].every((c) => known.has(c.codePointAt(0)!)) ? plain : '?';
  };
  return [...text.replace(/\s/g, ' ')].map(fit).join('');
}

function wrap(text: string, font: PDFFont, size: number): string[] {
  const width = PAGE.width - 2 * PAGE.margin;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ').filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(next, size) > width) { lines.push(line); line = word; } else line = next;
  }
  return line ? [...lines, line] : lines;
}

type Row = { text: string; font: PDFFont; size: number; gap: number };

export async function letterPdf({ name, contact, date, paragraphs }: LetterParts): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  if (name) pdf.setTitle(`${name} cover letter`);

  const rows: Row[] = [];
  const add = (lines: string[], gap: number, font = regular, size = BODY) => {
    const wrapped = lines.flatMap((l) => wrap(drawable(l, font), font, size));
    wrapped.forEach((text, i) => rows.push({ text, font, size, gap: i === wrapped.length - 1 ? gap : 0 }));
  };
  if (name) add([name], 4, bold, 16);
  if (contact.length) add(contact, 18);
  if (date) add([date], 18);
  paragraphs.forEach((p) => add(p, 10));

  let page: PDFPage | null = null;
  let y = 0;
  for (const row of rows) {
    const height = Math.max(LEADING, row.size * 1.3);
    if (!page || y - height < PAGE.margin) { page = pdf.addPage([PAGE.width, PAGE.height]); y = PAGE.height - PAGE.margin; }
    y -= height;
    page.drawText(row.text, { x: PAGE.margin, y, size: row.size, font: row.font });
    y -= row.gap;
  }
  if (!page) pdf.addPage([PAGE.width, PAGE.height]);
  // Older parsers, the kind applicant systems run, cannot read object streams.
  return pdf.save({ useObjectStreams: false });
}
