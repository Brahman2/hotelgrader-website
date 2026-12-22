// The picture in a shared report link's preview: /og/report?hotel=…&city=…&state=…
// It names the hotel and says "Report card". It never shows the grade, which stays behind the link.
//
// Whatever goes wrong, whoever asked still gets a picture: the site's ordinary one.

import { card } from './lib/card.mjs';
import { hotelIn } from './lib/share.mjs';

export default async (request) => {
  try {
    const hotel = hotelIn(new URL(request.url).searchParams);
    const picture = hotel && card(hotel); // null when the name is in letters the font doesn't have
    if (picture) {
      return new Response(picture, {
        headers: {
          'content-type': 'image/png',
          'cache-control': 'public, max-age=86400',
          // One copy for each hotel. Anything else in the address is ignored, so it can't fill the cache.
          'netlify-vary': 'query=hotel|city|state',
        },
      });
    }
  } catch (error) {
    console.error('og-report:', error);
  }
  return new Response(null, { status: 302, headers: { location: `${new URL(request.url).origin}/og.png`, 'cache-control': 'no-store' } });
};

// "manual" turns on the caching asked for above. onError covers what the catch can't, such as running out of time.
export const config = { path: '/og/report', cache: 'manual', onError: '/og.png' };
