import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TailorChat } from '@/components/jobs/TailorChat';

const post = jest.fn();
jest.mock('@/components/jobs/api', () => ({ postJson: (...a: unknown[]) => post(...a), errorText: () => 'failed' }));

const box = () => screen.getByLabelText<HTMLTextAreaElement>('Feedback on the tailored resume');
const send = () => {
  fireEvent.change(box(), { target: { value: 'Shorten it' } });
  fireEvent.click(screen.getByLabelText('Send feedback'));
};

beforeEach(() => post.mockReset().mockResolvedValue({ turns: [], files: null }));

it('tailors before sending the first message', async () => {
  const order: string[] = [];
  const tailor = jest.fn(async () => { order.push('tailor'); return true; });
  post.mockImplementation(async () => { order.push('chat'); return { turns: [], files: null }; });
  render(<TailorChat listingId="x" turns={null} disabled={false} onUpdate={() => {}} tailor={tailor} />);
  send();
  await waitFor(() => expect(box().value).toBe(''));
  expect(order).toEqual(['tailor', 'chat']);
});

it('keeps the message and sends nothing when tailoring fails', async () => {
  render(<TailorChat listingId="x" turns={null} disabled={false} onUpdate={() => {}} tailor={async () => false} />);
  send();
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  expect(post).not.toHaveBeenCalled();
  expect(box().value).toBe('Shorten it');
});

it('does not tailor again once a tailored resume exists', async () => {
  const tailor = jest.fn(async () => true);
  render(<TailorChat listingId="x" turns={[]} disabled={false} onUpdate={() => {}} tailor={tailor} />);
  send();
  await waitFor(() => expect(box().value).toBe(''));
  expect(tailor).not.toHaveBeenCalled();
});
