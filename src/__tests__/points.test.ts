/** @jest-environment node */
import { applyOrder, editPoint, keepOwnPoints, mergeDrafts, parseDrafts, pointParts, type Draft, type Point } from '@/lib/jobs/points';
import { tailorFromText } from '@/lib/jobs/tailorRun';

const text = 'Jane Doe\nBuilt dashboards.\nWrote docs.';
const job = { title: 'Dev', keywords: ['Terraform'] };
const point = (p: Partial<Point>): Point => ({ resumeId: 'r', original: 'Built dashboards.', rewrite: 'Built SQL dashboards.', reason: '', adds: [], unverified: [], ...p });
const merge = (points: Point[], drafts: Draft[], message = 'notes', lands = () => true) =>
  mergeDrafts(points, drafts, { resume: { id: 'r', text }, keywords: job.keywords, history: [], message, lands });

describe('drafting points', () => {
  it('adds a new line, flags what nobody said, and accepts what the user said', () => {
    const add: Draft = { action: 'add_after', line: 'Built dashboards', text: 'Ran 12 Terraform modules' };
    const [p] = merge([], [add]).points;
    expect(p).toMatchObject({ adds: ['Terraform'], unverified: ['12'], ask: 'notes' });
    expect(pointParts(p)).toEqual({ isNew: true, text: 'Ran 12 Terraform modules.' });
    expect(merge([], [add], 'i ran 12 modules').points[0].unverified).toEqual([]);
  });

  it('takes the place of a point that already rewords the line', () => {
    const { points } = merge([point({})], [{ action: 'replace', line: 'Built dashboards', text: 'Built Looker dashboards.' }]);
    expect(points.map((p) => p.rewrite)).toEqual(['Built Looker dashboards.']);
  });

  it('revises a point by number, keeping an added line an added line', () => {
    const added = point({ rewrite: 'Built dashboards.\nOld', ask: 'x' });
    const { points } = merge([point({}), added], [{ action: 'revise', point: 2, text: 'New' }]);
    expect(points.map((p) => p.rewrite)).toEqual(['Built SQL dashboards.', 'Built dashboards.\nNew.']);
  });

  it('counts drafts that cannot be placed', () => {
    const drafts: Draft[] = [{ action: 'add_after', line: 'Flew to the moon in 1969', text: 'x' }, { action: 'revise', point: 9, text: 'x' }, { action: 'replace', line: 'Wrote docs', text: '' }];
    expect(merge([], drafts)).toEqual({ points: [], skipped: 3 });
    expect(merge([], [{ action: 'remove', line: 'Wrote docs' }], 'm', () => false).skipped).toBe(1);
  });

  it('reads nulls and fences in the reply', () => {
    expect(parseDrafts('```json\n{"reply":"ok","points":[{"action":"remove","line":"a","point":null,"text":null}]}\n```').drafts).toHaveLength(1);
  });
});

it('applies a reword and several additions on one line, in the order listed', () => {
  const list = [point({}), point({ rewrite: 'Built dashboards.\nFirst' }), point({ rewrite: 'Built dashboards.\nSecond' }), point({ original: 'Wrote docs.', rewrite: '' })];
  const out = tailorFromText(text, applyOrder(list), job);
  expect(out.unmatched).toEqual([]);
  expect(out.text).toBe('Jane Doe\nBuilt SQL dashboards.\nFirst\nSecond');
});

it('keeps a flagged claim only while the edited wording still makes it', () => {
  const p = point({ unverified: ['9', 'Lead'] });
  const vocab = { keywords: ['Terraform', 'SQL'], have: ['SQL'] };
  expect(editPoint(p, 'Lead of SQL and Terraform', vocab)).toMatchObject({ unverified: ['Lead'], adds: ['Terraform'], edited: true });
});

it('re-analysis keeps what the user wrote or asked for, unless its resume is gone', () => {
  const saved = [point({ rewrite: 'Mine', edited: true }), point({ original: 'Wrote docs.', rewrite: 'AI' }), point({ ask: 'x', resumeId: 'gone' })];
  const kept = keepOwnPoints(saved, [point({}), point({ original: 'Wrote docs.', rewrite: 'Fresh' })], [{ id: 'r', parsedText: text }], []);
  expect(kept.map((p) => p.rewrite)).toEqual(['Fresh', 'Mine']);
  expect(keepOwnPoints(null, [], [], [])).toEqual([]);
});

it('ends a drafted line the way its neighbour ends', () => {
  const draft: Draft = { action: 'add_after', line: 'Wrote docs', text: 'Ran Terraform.' };
  const at = (resume: string) => pointParts(mergeDrafts([], [draft], { resume: { id: 'r', text: resume }, keywords: [], history: [], message: '', lands: () => true }).points[0]).text;
  expect(at('Wrote docs\nJane')).toBe('Ran Terraform');
  expect(at('Wrote docs.\nJane')).toBe('Ran Terraform.');
});

it('a revised point still remembers what the user said first', () => {
  const first = point({ rewrite: 'Built dashboards.\nWrote a 15-page guide.', ask: 'i wrote a 15 page guide' });
  const [p] = merge([first], [{ action: 'revise', point: 1, text: 'Wrote a guide.' }], 'shorter').points;
  expect(merge([p], [{ action: 'revise', point: 1, text: 'Wrote a 15-page guide.' }], 'put the length back').points[0].unverified).toEqual([]);
});
