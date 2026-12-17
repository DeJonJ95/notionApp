'use strict';
// Job links for hiringcafe.js, which loads right after this file.
{
  function pageProps(doc) {
    try { return JSON.parse(doc.getElementById('__NEXT_DATA__').textContent).props.pageProps || {}; } catch { return {}; }
  }
  const readSsrHits = () => pageProps(document).ssrHits || [];

  // apply_url is a path on hiring.cafe that redirects to the employer.
  const SITE = 'https://hiringcafe.com';
  function jobLinks(hit) {
    let applyUrl = null;
    try {
      const u = new URL(hit.apply_url, SITE);
      if (/^https?:$/.test(u.protocol)) applyUrl = u.href;
    } catch { /* no usable link */ }
    return {
      sourceUrl: `${SITE}/job/${hit.requisition_id}`,
      applyUrl,
      atsHints: hit.apply_host ? [`https://${hit.apply_host}`] : [],
      field: hit.v5_processed_job_data?.job_category || null,
    };
  }

  // The panel's "Full View" link ends in the job's id. Jobs loaded by a search
  // or by scrolling are missing from ssrHits, so those are read from that page.
  async function openJobLinks(modal) {
    const link = modal.querySelector('a[href*="/job/"]');
    if (!link) return null;
    const id = new URL(link.href).pathname.split(/[-/]/).pop();
    const known = readSsrHits().find((h) => h.requisition_id === id);
    if (known) return jobLinks(known);
    try {
      const res = await fetch(link.href, { signal: AbortSignal.timeout(8000) });
      const page = new DOMParser().parseFromString(await res.text(), 'text/html');
      const job = pageProps(page).job;
      if (job?.requisition_id === id) return jobLinks(job);
    } catch { /* the job page link alone still works */ }
    return jobLinks({ requisition_id: id, apply_url: `/applyclick/0/${id}` });
  }

  self.applykitLinks = { SITE, jobLinks, openJobLinks, readSsrHits };
}
