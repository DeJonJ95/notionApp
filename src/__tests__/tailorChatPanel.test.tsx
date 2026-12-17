import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TailorFlow } from '@/components/jobs/TailorFlow';
import type { Analysis, ChatTurn, Listing, Resume } from '@/components/jobs/types';

const post = jest.fn();
jest.mock('@/components/jobs/api', () => ({ ...jest.requireActual('@/components/jobs/api'), postJson: (...a: unknown[]) => post(...a) }));

const point = { resumeId: 'r', original: 'Ran reports', rewrite: 'Ran SQL reports', reason: '', adds: [], unverified: [] };
const analysis: Analysis = {
  id: 'a', listingId: 'x', requirements: [], createdAt: '2026-01-01T00:00:00.000Z', keywords: ['SQL', 'Terraform'], recommendedResumeId: 'r', scores: [], gaps: [], atsNotes: null,
  coverage: { r: [] }, suggestedTweaks: [point],
};
const resumes: Resume[] = [{ id: 'r', label: 'Base', r2Key: 'b', fileType: 'docx', createdAt: '' }];
const draw = (turns?: ChatTurn[]) => {
  const application: Listing['application'] = turns ? {
    id: 'p', status: 'SAVED', field: null, resumeId: 'r', tailoredR2Key: null, coverLetterR2Key: null, atsR2Key: 'k', atsReport: null,
    tailoring: { tweaks: [], turns }, recruiterMessage: null, compOfferMin: null, compOfferMax: null, notes: null, appliedAt: null, events: [],
  } : null;
  const listing: Listing = {
    id: 'x', company: 'Co', title: 'Dev', sourceUrl: '', applyUrl: null, ats: null, location: null, remote: false, description: '', compMin: null,
    compMax: null, field: null, createdAt: '', analysis, application, match: null, prep: null, answers: null,
  };
  render(<TailorFlow listing={listing} analysis={analysis} resumes={resumes} onChanged={() => {}} reanalyze={() => {}} analyzing={false} />);
};
const wording = (line: string) => screen.getByLabelText<HTMLTextAreaElement>(`Wording for: ${line}`);
const type = (line: string, value: string) => {
  fireEvent.change(wording(line), { target: { value } });
  fireEvent.blur(wording(line));
};
const say = (label: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value: 'i did terraform' } });
  fireEvent.click(screen.getByLabelText('Send'));
};
const NOTES = 'Experience or feedback for this resume';

beforeEach(() => post.mockReset().mockResolvedValue({ applied: 1, unmatched: [] }));

it('tailors with the edited wording, and saves it', async () => {
  draw();
  type('Ran reports', 'Automated reports with Terraform');
  expect(await screen.findByText('+ Terraform')).toBeTruthy();
  expect(post).not.toHaveBeenCalledWith(expect.stringContaining('/tailor'), expect.anything());
  await waitFor(() => expect(post.mock.calls[0][1].points[0]).toMatchObject({ rewrite: 'Automated reports with Terraform', edited: true }));
  fireEvent.click(screen.getByText(/Tailor & check/));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/jobs/x/tailor', expect.objectContaining({ tweaks: [{ original: 'Ran reports', rewrite: 'Automated reports with Terraform' }] })));
});

it('puts the old wording back when it is cleared', () => {
  draw();
  type('Ran reports', '  ');
  expect(wording('Ran reports').value).toBe('Ran SQL reports');
  expect(post).not.toHaveBeenCalled();
});

it('drafts points from the chat without tailoring, leaving a doubtful one unticked', async () => {
  const drafted = { ...point, original: 'Wrote docs', rewrite: 'Wrote docs\nLed 9 people', unverified: ['9'], ask: 'i did terraform' };
  post.mockResolvedValue({ points: [point, drafted], reply: 'Added it.', skipped: 0 });
  draw();
  say(NOTES);
  await waitFor(() => expect(wording('Wrote docs').value).toBe('Led 9 people'));
  expect(screen.getByText('1 point added or updated above.')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Use the point for: Wrote docs').checked).toBe(false);
  expect(post.mock.calls.map((c) => c[0])).toEqual(['/api/jobs/x/points']);
});

it('keeps the message when drafting fails', async () => {
  post.mockRejectedValue(new Error('down'));
  draw();
  say(NOTES);
  await screen.findByText('down');
  expect(screen.getByLabelText<HTMLTextAreaElement>(NOTES).value).toBe('i did terraform');
});

it('sends a reworded chat change once the resume is tailored', async () => {
  const turns = [{ ask: 'a', reply: 'b', skipped: 0, edits: [{ original: 'Wrote docs', rewrite: 'Wrote docs\nNew', adds: [], unverified: [] }] }];
  post.mockResolvedValue({ turns, files: null });
  draw(turns);
  expect(screen.queryByLabelText(NOTES)).toBeNull();
  type('Wrote docs', 'Newer');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/jobs/x/tailor/chat', { turn: 0, edit: 0, text: 'Newer' }));
});

it('remembers an unticked point and leaves it out', async () => {
  draw();
  fireEvent.click(screen.getByLabelText('Use the point for: Ran reports'));
  await waitFor(() => expect(post.mock.calls[0][1].points[0].on).toBe(false));
  fireEvent.click(screen.getByText(/Tailor & check/));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/jobs/x/tailor', expect.objectContaining({ tweaks: [] })));
});
