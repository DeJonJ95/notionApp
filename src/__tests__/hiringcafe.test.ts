/** @jest-environment jsdom */
import { readFileSync } from 'fs';
import { join } from 'path';

const script = ['hiringcafelinks.js', 'hiringcafe.js'].map((f) => readFileSync(join(process.cwd(), 'extension', f), 'utf8')).join('\n');
const hit = {
  requisition_id: 'abc123', apply_url: '/applyclick/0/abc123', apply_host: 'boards.greenhouse.io',
  v5_processed_job_data: { core_job_title: 'Engineer', job_category: 'Software' }, job_information: { title: 'Engineer, Maps' }, enriched_company_data: { name: 'Co' },
};
const nextData = (props: unknown) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script>`;
const panel = (link: string) => `<div class="chakra-modal__content">${link}<p>Posted 2d ago</p><h2>Engineer, Maps</h2><p>@ Co</p>
  <div class="chakra-modal__body">Copy Job Description Build the maps that hikers use.</div></div>`;
const FULL_VIEW = '<a href="https://hiringcafe.com/job/engineer-maps-co-abc123">Full View</a>';

const sendMessage = jest.fn();
const fetchPage = jest.fn();

async function capture(html: string) {
  document.getElementById('applykit-ui')?.remove();
  document.body.innerHTML = html;
  new Function('chrome', 'fetch', script)({ runtime: { sendMessage } }, fetchPage);
  document.getElementById('applykit-capture')!.click();
  for (let i = 0; i < 20 && !sendMessage.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 10));
  return sendMessage.mock.calls[0][0].payload;
}

beforeAll(() => {
  global.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get() { return this.innerHTML.replace(/<[^>]+>/g, '\n'); } });
  AbortSignal.timeout ??= () => new AbortController().signal;
});
beforeEach(() => { sendMessage.mockReset().mockResolvedValue({ ok: true }); fetchPage.mockReset(); });

const links = { sourceUrl: 'https://hiringcafe.com/job/abc123', applyUrl: 'https://hiringcafe.com/applyclick/0/abc123' };

it('finds the link of a job whose panel title differs from the listed one', async () => {
  const sent = await capture(nextData({ ssrHits: [hit] }) + panel(FULL_VIEW));
  expect(sent).toMatchObject({ ...links, title: 'Engineer, Maps', company: 'Co', field: 'Software', atsHints: ['https://boards.greenhouse.io'] });
  expect(fetchPage).not.toHaveBeenCalled();
});

it('reads the job page for a job that was not in the first page of results', async () => {
  fetchPage.mockResolvedValue({ text: async () => nextData({ job: hit }) });
  expect(await capture(nextData({ ssrHits: [] }) + panel(FULL_VIEW))).toMatchObject({ ...links, atsHints: ['https://boards.greenhouse.io'] });
});

it('keeps working links when the job page cannot be read', async () => {
  fetchPage.mockRejectedValue(new Error('down'));
  expect(await capture(panel(FULL_VIEW))).toMatchObject(links);
});

it('says so when the panel has no link', async () => {
  expect(await capture(panel(''))).toMatchObject({ applyUrl: null });
  await new Promise((r) => setTimeout(r, 0));
  expect(document.getElementById('applykit-toast')!.textContent).toContain('link could not be found');
});
