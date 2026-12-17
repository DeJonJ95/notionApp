import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CoverLetterSection } from '@/components/jobs/CoverLetter';
import { parseRevision } from '@/lib/jobs/coverLetter';

const post = jest.fn();
jest.mock('@/components/jobs/api', () => ({ ...jest.requireActual('@/components/jobs/api'), postJson: (...a: unknown[]) => post(...a) }));

const box = () => screen.getByLabelText<HTMLTextAreaElement>('Cover letter text');
const type = (value: string) => { fireEvent.change(box(), { target: { value } }); fireEvent.blur(box()); };
const say = (value: string) => {
  fireEvent.change(screen.getByLabelText('Feedback on the cover letter'), { target: { value } });
  fireEvent.click(screen.getByLabelText('Send'));
};
const draw = async () => {
  post.mockResolvedValueOnce({ letter: 'Dear team', url: 'u1' });
  render(<CoverLetterSection listingId="x" resumeId="r" savedUrl={null} company="Co" onChanged={() => {}} />);
  fireEvent.click(screen.getByText('Generate cover letter'));
  await waitFor(() => expect(box().value).toBe('Dear team'));
  post.mockClear();
};

beforeEach(() => { post.mockReset(); jest.spyOn(window, 'confirm').mockReturnValue(false); });

it('saves typed changes, and puts the letter back when cleared', async () => {
  await draw();
  post.mockResolvedValue({ letter: 'Hi team', url: 'u2' });
  type('Hi team');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/jobs/x/coverletter', { letter: 'Hi team' }));
  type(' ');
  expect(box().value).toBe('Hi team');
  expect(post).toHaveBeenCalledTimes(1);
});

it('revises the edited letter, and undo restores it until the user types again', async () => {
  await draw();
  post.mockResolvedValue({ letter: null, url: 'u' });
  type('Hi team');
  post.mockResolvedValue({ letter: 'Hi all', reply: 'Done.', unverified: [], url: 'u3' });
  say('say all');
  await waitFor(() => expect(box().value).toBe('Hi all'));
  expect(post).toHaveBeenLastCalledWith('/api/jobs/x/coverletter', { letter: 'Hi team', message: 'say all', history: [] });
  fireEvent.click(screen.getByText('Undo'));
  expect(box().value).toBe('Hi team');
  expect(screen.queryByText('Undo')).toBeNull();
  await waitFor(() => expect(post).toHaveBeenLastCalledWith('/api/jobs/x/coverletter', { letter: 'Hi team' }));
});

it('asks before regenerating over a letter', async () => {
  await draw();
  fireEvent.click(screen.getByText('Regenerate cover letter'));
  expect(window.confirm).toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it('flags a figure nobody gave, and treats an unchanged letter as no change', () => {
  const feedback = { job: { title: 'Senior Dev', company: 'Co', description: '' }, resume: 'Led 4 people', tailored: [], letter: 'Dear team', history: [], message: 'mention 15 pages' };
  const read = (letter: string | null) => parseRevision(JSON.stringify({ letter, reply: 'ok' }), feedback);
  expect(read('As a senior dev I led 4 people, wrote 15 pages and saved 30%').unverified).toEqual(['30%']);
  expect(read('Dear team ').letter).toBeNull();
  expect(read(null)).toEqual({ letter: null, reply: 'ok', unverified: [] });
});
