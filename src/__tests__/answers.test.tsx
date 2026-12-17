import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApplicationAnswers } from '@/components/jobs/ApplicationAnswers';
import { RETRIES, asAnswers, asLink, cleanAnswer, complaint, fitSentences, triesFor, type Answers } from '@/lib/jobs/answers';
import { unverifiedClaims } from '@/lib/jobs/keywords';
import { pageText, pageUrl } from '@/lib/jobs/fetchPage';
import type { Listing } from '@/components/jobs/types';

const post = jest.fn();
jest.mock('@/components/jobs/api', () => ({ ...jest.requireActual('@/components/jobs/api'), postJson: (...a: unknown[]) => post(...a) }));

describe('answer text', () => {
  it('tells a link from pasted text', () => {
    expect(asLink('stripe.com/about')).toBe('https://stripe.com/about');
    expect(asLink('http://x.io')).toBe('http://x.io');
    expect(asLink('We build tools. Join us')).toBeNull();
    expect(asLink('')).toBeNull();
  });

  it('asks for another try when it is too long or sounds stock', () => {
    const none = { limit: 100, note: '', tries: [] };
    expect(complaint('I fix slow checkout pages.', none)).toBeNull();
    expect(complaint("I'm excited, and your mission aligns with mine.", none)).toContain('excited, aligns');
    expect(complaint('x'.repeat(101), none)).toContain('101 characters');
    expect(complaint("I'm excited by maps.", { ...none, note: 'Say I am excited' })).toBeNull();
  });

  it('does not accept a repeat, or a same-length answer when asked for shorter', () => {
    const after = (ask: string) => ({ limit: 300, note: '', tries: [{ answer: 'x'.repeat(200), ask }] });
    expect(complaint('x'.repeat(200), after('different reason'))).toContain('repeats an earlier answer');
    expect(complaint('y'.repeat(190), after('different reason'))).toBeNull();
    for (const { ask } of RETRIES.slice(-1)) expect(complaint('y'.repeat(190), after(ask))).toContain('150 at most');
    expect(complaint('y'.repeat(150), after('make it shorter'))).toBeNull();
  });

  it('cuts at a sentence end, never mid-sentence', () => {
    expect(fitSentences('I like v2.5 a lot. And more words here.', 30)).toBe('I like v2.5 a lot.');
    expect(fitSentences('One endless sentence without a stop', 10)).toBe('One endless sentence without a stop');
    expect(cleanAnswer('"You ship weekly — I like that."')).toBe('You ship weekly, I like that.');
  });
});

it('reads a page without its menus and code, and refuses local addresses', () => {
  const html = `<head><title>T</title><meta property="og:description" content="We make maps."></head><body><nav>Login</nav>
    <header><h1>Hello</h1></header><script>var a = "<p>no</p>";</script><p>Ten people in Detroit.</p><footer>Cookies</footer></body>`;
  expect(pageText(html).split('\n').map((l) => l.trim()).filter(Boolean)).toEqual(['We make maps.', 'Hello', 'Ten people in Detroit.']);
  expect(pageUrl('http://169.254.169.254/latest')).toBeNull();
  expect(pageUrl('file:///etc/passwd')).toBeNull();
});

describe('the form', () => {
  const item = { id: '1', question: 'Why us?', note: '', limit: 150, answer: 'Maps.', unverified: [], past: [] };
  const saved: Answers = { about: { url: 'https://co.com/about', text: 'long text' }, items: [item] };
  const draw = (answers: Answers | null) => {
    const listing: Listing = {
      id: 'x', company: 'Co', title: 'Dev', sourceUrl: '', applyUrl: null, ats: null, location: null, remote: false, description: '', compMin: null,
      compMax: null, field: null, createdAt: '', analysis: null, application: null, match: null, prep: null, answers,
    };
    render(<ApplicationAnswers listing={listing} onChanged={() => {}} />);
  };
  beforeEach(() => post.mockReset().mockResolvedValue({ answers: saved }));

  it('sends the question with the chosen limit and shows the answer with its count', async () => {
    draw(null);
    fireEvent.change(screen.getByLabelText('Question from the application'), { target: { value: 'Why us?' } });
    fireEvent.change(screen.getByLabelText(/^About the company/), { target: { value: 'co.com/about' } });
    fireEvent.change(screen.getByLabelText('Answer length'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('Character limit'), { target: { value: '20' } });
    expect(screen.getByText<HTMLButtonElement>('Write answer').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Character limit'), { target: { value: '220' } });
    fireEvent.click(screen.getByText('Write answer'));
    expect(await screen.findByText('5 of 150 characters')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/api/jobs/x/answers', { question: 'Why us?', note: '', limit: 220, about: 'co.com/about' });
  });

  it('saves an edit, and rewrites with the saved page', async () => {
    draw(saved);
    const box = screen.getByLabelText('Answer to: Why us?');
    fireEvent.change(box, { target: { value: 'm'.repeat(151) } });
    expect(screen.getByText(/too long for the form/)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'Better maps.' } });
    fireEvent.blur(box);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/jobs/x/answers', { id: '1', answer: 'Better maps.' }));
    fireEvent.click(screen.getByText('Rewrite'));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/api/jobs/x/answers', { question: 'Why us?', note: '', limit: 150, id: '1', about: 'https://co.com/about' }));
  });

  it('asks what kind of try again, then closes', async () => {
    draw(saved);
    fireEvent.click(screen.getByText('Try again'));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Give a different reason'));
    await waitFor(() => expect(screen.queryByText('What should change?')).toBeNull());
    expect(post).toHaveBeenLastCalledWith('/api/jobs/x/answers', expect.objectContaining({ id: '1', limit: 150, ask: expect.stringContaining('different reason') }));
    fireEvent.click(screen.getByText('Try again'));
    fireEvent.change(screen.getByLabelText('Say what to change'), { target: { value: ' mention hiking ' } });
    post.mockRejectedValueOnce(new Error('down'));
    fireEvent.click(screen.getByText('Go'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(post).toHaveBeenLastCalledWith('/api/jobs/x/answers', expect.objectContaining({ ask: 'mention hiking' }));
    expect(screen.getByLabelText<HTMLInputElement>('Say what to change').value).toBe(' mention hiking ');
  });

  it('reads answers saved before tries were kept, and remembers the latest ones', () => {
    const { past: _past, ...old } = item;
    const [read] = asAnswers({ about: null, items: [old] }).items;
    expect(triesFor(read, 'shorter')).toEqual([{ answer: 'Maps.', ask: 'shorter' }]);
    const many = Array.from({ length: 6 }, (_, i) => ({ answer: `${i}`, ask: '' }));
    expect(triesFor({ ...read, past: many }, 'x').map((t) => t.answer)).toEqual(['1', '2', '3', '4', '5', 'Maps.']);
  });

  it('treats unknown stored data as empty', () => expect(asAnswers({ items: 3 })).toEqual({ about: null, items: [] }));
});

it('accepts "23,000" when the resume says "23,000+", not the reverse', () => {
  expect(unverifiedClaims('tracked 23,000+ items', 'tracked 23,000 items')).toEqual([]);
  expect(unverifiedClaims('tracked 23,000 items', 'tracked 23,000+ items')).toEqual(['23,000+']);
});
