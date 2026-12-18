/** @jest-environment node */
import PizZip from 'pizzip';
import { letterDocx, letterParts, letterPdf } from '@/lib/jobs/letterFile';
import { parseDocx } from '@/lib/jobs/docx';
import { inflateSync } from 'zlib';
import { PDFDocument } from 'pdf-lib';

const RESUME = 'Dana Ruiz\nDetroit, MI | dana@example.com | (313) 555-0100\nlinkedin.com/in/danaruiz\nSUMMARY\nBuilds maps. Reach me at 9.';
const LETTER = 'Dear Hiring Team,\n\nI build maps & tools <fast>. It’s what I do.\n\nSincerely,\nDana Ruiz';
const DATE = 'December 18, 2026';

describe('letterParts', () => {
  it('heads the letter with the name, contact lines and date from the resume', () => {
    expect(letterParts(LETTER, RESUME, DATE)).toEqual({
      name: 'Dana Ruiz',
      contact: ['Detroit, MI | dana@example.com | (313) 555-0100 | linkedin.com/in/danaruiz'],
      date: DATE,
      paragraphs: [['Dear Hiring Team,'], ['I build maps & tools <fast>. It’s what I do.'], ['Sincerely,', 'Dana Ruiz']],
    });
  });

  it('breaks a long contact row between items', () => {
    const row = 'Detroit, MI | (313) 555-0100 | dana.ruiz.long.address@example.com | linkedin.com/in/dana-ruiz-maps | danaruiz.dev';
    expect(letterParts(LETTER, `Dana Ruiz\n${row}`, DATE).contact).toEqual([
      'Detroit, MI | (313) 555-0100 | dana.ruiz.long.address@example.com', 'linkedin.com/in/dana-ruiz-maps | danaruiz.dev',
    ]);
  });

  it('adds no header to a letter that already opens with one, or when the resume has no name', () => {
    expect(letterParts(`Dana Ruiz\ndana@example.com\n\n${LETTER}`, RESUME, DATE)).toMatchObject({ name: '', contact: [], date: '' });
    expect(letterParts(LETTER, 'SUMMARY: 10 years of maps and tooling experience', DATE)).toMatchObject({ name: '', contact: [], date: DATE });
    expect(letterParts(LETTER, '', DATE).paragraphs).toHaveLength(3);
  });
});

it('writes a Word file with every line, in order', async () => {
  const file = letterDocx(letterParts(LETTER, RESUME, DATE));
  const xml = new PizZip(file).file('word/document.xml')!.asText();
  expect(xml).toContain('maps &amp; tools &lt;fast&gt;');
  expect(xml).toContain('Sincerely,</w:t><w:br/>');
  const text = (await parseDocx(file)).replace(/\s+/g, ' ');
  for (const part of ['Dana Ruiz', 'dana@example.com', DATE, 'Dear Hiring Team,', 'It’s what I do.']) expect(text).toContain(part);
  expect(text.indexOf(DATE)).toBeLessThan(text.indexOf('Dear'));
});

describe('letterPdf', () => {
  /** Each drawn line, per page, read straight from the page content. */
  const lines = (bytes: Uint8Array) => {
    const file = Buffer.from(bytes);
    const pages: string[][] = [];
    for (let at = file.indexOf('stream\n'); at >= 0; at = file.indexOf('stream\n', at + 1)) {
      if (file.subarray(at - 3, at).toString() === 'end') continue;
      const drawn = inflateSync(file.subarray(at + 7, file.indexOf('\nendstream', at))).toString();
      pages.push([...drawn.matchAll(/<([0-9A-F]+)> Tj/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')));
    }
    return pages;
  };

  it('writes the header, then selectable text that wraps inside the margins', async () => {
    const long = 'A sentence about maps and the people who use them. '.repeat(12).trim();
    const bytes = await letterPdf(letterParts(`Dear Team,\n\n${long}\n\nSincerely,\nDana Ruiz`, RESUME, DATE));
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');
    const [page, ...more] = lines(bytes);
    expect(more).toEqual([]);
    expect(page.slice(0, 4)).toEqual(['Dana Ruiz', 'Detroit, MI | dana@example.com | (313) 555-0100 | linkedin.com/in/danaruiz', DATE, 'Dear Team,']);
    expect(page.slice(-2)).toEqual(['Sincerely,', 'Dana Ruiz']);
    const body = page.slice(4, -2);
    expect(body.length).toBeGreaterThan(5);
    expect(body.join(' ')).toBe(long);
    expect(Math.max(...body.map((l) => l.length))).toBeLessThan(100);
  });

  it('runs onto more pages, and survives characters its font lacks', async () => {
    const many = Array.from({ length: 70 }, (_, i) => `Paragraph ${i + 1} about maps.`).join('\n\n');
    const bytes = await letterPdf(letterParts(`${many}\n\nZoë Łukasz → 東京 “quoted”`, '', ''));
    const pages = lines(bytes);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(pages.length);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat()).toHaveLength(71);
    expect(pages.flat()[69]).toBe('Paragraph 70 about maps.');
    expect(pages.at(-1)!.at(-1)).toBe('Zo\u00eb Lukasz ? ?? \u0093quoted\u0094');
  });
});
