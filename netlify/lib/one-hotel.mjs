// One hotel, one scan. "Hotel Emma", "The Hotel Emma" and "Emma Hotel" are one hotel, and used to be three scans, each
// paid for and each with a grade of its own. Once Google's listing has been read, its id names the hotel's readings.
//
// Only when it's safe: the typed name has to be the listing's own name, and the typed town the one in its address.
// The searches for a hotel's name and town use what was typed, so someone who typed half a name or the wrong town
// keeps a scan of their own and can't leave those answers behind for everyone else.

import { sameWords, stripPlace } from '../../scanner/identity.mjs';
import { townOf } from '../../scanner/prices.mjs';
import { hotelKey, slug } from './keys.mjs';

/** The key a hotel's readings are shared under, or '' when what was typed isn't clearly this listing. */
export function listingKey({ hotel, city, state }, listing) {
  if (!listing?.token || !listing.address || !city) return '';
  if (slug(townOf({ city, state })) !== slug(townOf({ state }, listing.address))) return '';
  if (!sameWords(hotel, stripPlace(listing.name, city, state))) return '';
  return `listing_${hotelKey(listing.token, { hotel, city, state })}`;
}
