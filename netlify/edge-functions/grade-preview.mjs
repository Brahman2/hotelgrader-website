// A shared report link opens /grade/?hotel=…, which is one static page for every hotel, so Slack, LinkedIn and
// iMessage showed the same preview for all of them. This puts the hotel's name in the page's title and sharing
// tags as the page goes out. The picture they point to is og-report.mjs.
//
// It must never cost anyone the page: on any problem the visitor gets the page exactly as it was built.

import { hotelIn, previewOf, rewriteHead } from './lib/share.mjs';

export default async (request, context) => {
  let page;
  try {
    const url = new URL(request.url);
    const hotel = hotelIn(url.searchParams);
    if (!hotel) return undefined; // no hotel in the address: carry on to the static page
    page = await context.next();
    if (page.status !== 200 || !/text\/html/i.test(page.headers.get('content-type') ?? '')) return page;

    const html = rewriteHead(await page.clone().text(), previewOf(hotel, url.origin, url.searchParams.get('k')));
    const headers = new Headers(page.headers);
    // These described the page before it was rewritten.
    for (const name of ['content-length', 'content-encoding', 'etag']) headers.delete(name);
    // This copy names one hotel, so no shared cache may hand it to someone looking at another.
    headers.set('cache-control', 'private, max-age=0, must-revalidate');
    headers.set('netlify-cdn-cache-control', 'no-store');
    return new Response(html, { status: 200, headers });
  } catch (error) {
    console.error('grade-preview:', error);
    return page; // untouched, or undefined, which also carries on to the static page
  }
};

// Share links are built with the trailing slash (netlify/lib/report.mjs); links from the search box have none.
export const config = { path: ['/grade', '/grade/'], method: 'GET', onError: 'bypass' };
