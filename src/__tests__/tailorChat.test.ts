/** @jest-environment node */
import PizZip from 'pizzip';
import { tailorDocx } from '@/lib/jobs/docx';
import { docxBlocks } from '@/lib/jobs/docxBlocks';
import { tailorFromDocx, tailorFromText } from '@/lib/jobs/tailorRun';
import { allEdits, asTailoring, buildTailorChatUser, lastEdited, parseProposal, refineEdits } from '@/lib/jobs/tailorChat';
import { makeResumeDocx, documentXml, para, run, bullet } from './fixtures/resumeDocx';

const job = { title: 'Data Engineer', keywords: ['Terraform', 'SQL'] };
const lines = (b: Buffer) => docxBlocks(b).map((x) => `${x.kind}:${x.text}`);

describe('removing and adding lines', () => {
  const body = para(run('Jane Doe')) + bullet('Built dashboards.') + bullet('Ran SQL reports.') + bullet('Wrote docs.');

  it('removes the whole paragraph, with its closing period', () => {
    const { bytes, applied } = tailorDocx(makeResumeDocx(body), [{ original: 'Ran SQL reports', rewrite: '' }]);
    expect(applied).toBe(1);
    expect(lines(bytes).filter((l) => l.startsWith('bullet'))).toEqual(['bullet:Built dashboards.', 'bullet:Wrote docs.']);
    expect(documentXml(bytes).match(/<w:p\b/g)).toHaveLength(3);
  });

  it('adds a line after the quoted one in the same list, and a later edit can reach it', () => {
    const { bytes } = tailorDocx(makeResumeDocx(body), [
      { original: 'Ran SQL reports.', rewrite: 'Ran SQL reports.\nManaged R&D infra' },
      { original: 'Managed R&D infra', rewrite: 'Managed R&D infra in Terraform' },
    ]);
    expect(lines(bytes)).toEqual(expect.arrayContaining(['bullet:Ran SQL reports.', 'bullet:Managed R&D infra in Terraform', 'bullet:Wrote docs.']));
  });

  it('edits the line that is exactly the quote, ahead of an earlier line containing it', () => {
    const skills = bullet('Python developer') + bullet('Python');
    const edit = [{ original: 'Python', rewrite: '' }];
    expect(lines(tailorDocx(makeResumeDocx(skills), edit).bytes)).toContain('bullet:Python developer');
    expect(tailorFromText('• Python developer\n• Python', edit, job).text).toBe('Python developer');
  });

  it('removes one of two identical lines', () => {
    const { bytes } = tailorDocx(makeResumeDocx(bullet('Mentored juniors') + bullet('Other work') + bullet('Mentored juniors')), [{ original: 'Mentored juniors', rewrite: '' }]);
    expect(lines(bytes).filter((l) => l === 'bullet:Mentored juniors')).toHaveLength(1);
  });

  it('can remove a line it added', () => {
    const { bytes } = tailorDocx(makeResumeDocx(body), [
      { original: 'Ran SQL reports.', rewrite: 'Ran SQL reports.\nNew line' },
      { original: 'New line', rewrite: '' },
    ]);
    expect(lines(bytes)).toEqual(lines(makeResumeDocx(body)));
  });

  it('leaves a paragraph behind in a table cell', () => {
    const cell = `<w:tbl><w:tr><w:tc>${bullet('Only line')}</w:tc></w:tr></w:tbl>`;
    const { bytes } = tailorDocx(makeResumeDocx(cell), [{ original: 'Only line', rewrite: '' }]);
    expect(documentXml(bytes)).toMatch(/<w:tc><w:p\b[\s\S]*<\/w:p><\/w:tc>/);
    expect(documentXml(bytes)).not.toContain('Only line');
  });

  it('does the same on a PDF resume', () => {
    const out = tailorFromText('Jane Doe\n• Built dashboards.\n• Ran SQL reports.\n• Wrote docs.', [
      { original: 'Built dashboards.', rewrite: '' },
      { original: 'Wrote docs.', rewrite: 'Wrote docs.\nUsed Terraform' },
    ], job);
    expect(out.text).toBe('Jane Doe\nRan SQL reports.\nWrote docs.\nUsed Terraform');
    expect(out.report.keywords.matched).toEqual(expect.arrayContaining(['Terraform', 'SQL']));
  });
});

describe('feedback edits', () => {
  const base = 'Jane Doe\nLed 4 engineers on billing\nRan SQL reports';
  const refine = (rewrite: string, said = '', original = 'Led 4 engineers on billing') =>
    refineEdits([{ original, rewrite }], { current: base, known: `${base}\n${said}`, keywords: job.keywords });

  it('drops an edit whose line is not in the resume', () => {
    expect(refine('anything', '', 'Won a Pulitzer for reporting')).toEqual([]);
  });

  it('flags a figure nobody gave, and accepts one the candidate stated', () => {
    expect(refine('Led 9 engineers on billing')[0].unverified).toEqual(['9']);
    expect(refine('Led 9 engineers on billing', 'it was 9 people')[0].unverified).toEqual([]);
  });

  it('keeps a removal and reports keywords gained', () => {
    expect(refine('')[0]).toMatchObject({ rewrite: '', unverified: [], adds: [] });
    expect(refine('Led 4 engineers on billing with Terraform')[0].adds).toEqual(['Terraform']);
  });

  it('replays tweaks then chat edits, and dropping the last turn undoes it', () => {
    const turn = { ask: 'a', reply: 'b', skipped: 0, edits: [{ original: 'Wrote clear docs', rewrite: '', adds: [], unverified: [] }] };
    const state = { tweaks: [{ original: 'Wrote docs', rewrite: 'Wrote clear docs' }], turns: [turn] };
    const file = makeResumeDocx(para(run('Jane Doe')) + bullet('Wrote docs'));
    expect(tailorFromDocx(file, allEdits(state), job).text).not.toContain('docs');
    expect(tailorFromDocx(file, allEdits({ ...state, turns: [] }), job).text).toContain('Wrote clear docs');
  });

  it('undoes the newest message that changed something, skipping questions', () => {
    const edit = { original: 'a', rewrite: 'b', adds: [], unverified: [] };
    const turn = (edits: (typeof edit)[]) => ({ ask: '', reply: '', skipped: 0, edits });
    expect(lastEdited([turn([edit]), turn([edit]), turn([])])).toBe(1);
    expect(lastEdited([turn([])])).toBe(-1);
  });

  it('tells the model which lines tailoring already rewrote', () => {
    const state = { tweaks: [{ original: 'Full-stack dev', rewrite: 'Frontend dev' }], turns: [] };
    const prompt = buildTailorChatUser({ job: { title: '', company: '', description: '' }, base: '', current: '', state, message: 'why?' });
    expect(prompt).toContain('WAS: Full-stack dev\nNOW: Frontend dev');
  });

  it('turns actions into one tweak per line, keeping a removal next to an addition', () => {
    const edits = [
      { action: 'remove', line: 'Old' }, { action: 'add_after', line: 'Old', text: 'New' },
      { action: 'add_after', line: 'Kept', text: 'More' }, { action: 'replace', line: 'A', text: 'B' }, { action: 'remove', line: 'Gone', text: '' },
    ];
    expect(parseProposal(JSON.stringify({ reply: '', edits })).edits).toEqual([
      { original: 'Old', rewrite: 'New' }, { original: 'Kept', rewrite: 'Kept\nMore' }, { original: 'A', rewrite: 'B' }, { original: 'Gone', rewrite: '' },
    ]);
  });

  it('reads a fenced reply, and treats unknown stored state as absent', () => {
    expect(parseProposal('```json\n{"reply":"Done — ok"}\n```')).toEqual({ reply: 'Done, ok', edits: [] });
    expect(asTailoring(null)).toBeNull();
    expect(asTailoring({ tweaks: [], turns: [] })).toEqual({ tweaks: [], turns: [] });
  });
});

it('produces a zip Word can open', () => {
  const { bytes } = tailorDocx(makeResumeDocx(), [{ original: 'React, TypeScript, Node.js, SQL', rewrite: '' }]);
  expect(() => new PizZip(bytes)).not.toThrow();
  expect(documentXml(bytes)).not.toContain('Node.js, SQL');
});
