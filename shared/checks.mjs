// The check registry: every check the report runs, in one place. The methodology page lists checks from
// here, and assess.mjs takes each check's label, points, owner and reason from here, so the two can't
// disagree (tests/scoring.test.mjs holds them together).
//
// For each check:
//   label        what the reader sees
//   points       its share of its part when everything could be read
//   owner        who can change it (see OWNERS)
//   reliability  direct   read straight from the page, listing or search
//                sampled  true for the dates or questions we tried, not for every one
//                ai       an AI read of text or photos, which can be wrong
//   why          why a hotel should care, in one sentence
//   basic        nearly every hotel passes it, so passing earns half its points. Failing still costs all of them (see countsFor)
//   deducts      points off the whole grade when it fails outright. Such a check has no share of its part (points 0),
//                so passing it earns nothing and a check we couldn't make costs nothing
//   shownOnly    built, and shown with what we saw, but never graded: what we can read of it from outside is partial, or a
//                hotel can have a fair reason for it. No points, and no part in coverage
//   notBuilt     listed so nobody thinks we checked it; carries no points and never counts as "couldn't see"

import { BASIC_DEDUCTION } from './safety.mjs';

/** Who can change something, and how the report names them. */
export const OWNERS = {
  gm: 'General manager',
  revenue: 'Revenue manager',
  marketing: 'Marketing',
  web: 'Website provider',
  engine: 'Booking-engine provider',
  brand: 'Your brand',
};

const c = (label, points, owner, reliability, why, extra = {}) => ({ label, points, owner, reliability, why, ...extra });

/** What passing a basic check earns, as a share of its points. */
export const BASIC_CREDIT = 0.5;
/**
 * How many of a check's points count toward the grade. A basic counts in full when it fails and by half when it
 * passes, so having what nearly every hotel has can't outweigh a real problem somewhere else.
 */
export const countsFor = (check) => (check.basic && check.earned != null ? check.max * (1 - (1 - BASIC_CREDIT) * check.earned) : check.max);

export const CHECKS = {
  // Website and booking path
  'booking.site-linked': c('Your Google profile links to your website', 10, 'marketing', 'direct', 'It is the shortest path from a Google search to a direct booking.', { basic: true }),
  'booking.engine': c('A booking link is on your home page', 20, 'web', 'direct', 'If guests can’t start a booking from the home page, the site can’t sell rooms.', { basic: true }),
  'booking.buttons': c('Booking buttons open on a usable date', 30, 'web', 'direct', 'Some booking engines open on an error or an empty calendar when the date has passed.', { basic: true }),
  'booking.first-step': c('The booking engine answers', 30, 'engine', 'direct', 'If the first page doesn’t load, nobody can book direct.', { basic: true }),
  'booking.mobile-ready': c('The page is set up for phone screens', 10, 'web', 'direct', 'Without it, a phone shows the desktop page shrunk down.', { basic: true }),
  'booking.site-secure': c('Your website has a working secure connection', 0, 'web', 'direct', 'Without one, browsers mark the page “Not secure” or stop guests with a warning.', { deducts: BASIC_DEDUCTION }),
  'booking.engine-secure': c('Your booking engine has a working secure connection', 0, 'engine', 'direct', 'This is where guests type their name and card number.', { deducts: BASIC_DEDUCTION }),
  'booking.journey': c('What the booking engine’s first page tells a guest', 0, 'engine', 'direct', 'A guest who sees dates, rooms, the full price and the cancellation terms early has fewer reasons to go back to an OTA.', { shownOnly: true }),
  'booking.checkout': c('Later booking steps: choosing a room, guest details, checkout', 0, 'engine', 'direct', 'This is where bookings are finished or dropped. Reading it would mean starting a real booking, which we never do.', { notBuilt: true }),

  // Rates and offer
  'rates.bookable': c('Rates show for the first sampled night', 15, 'revenue', 'sampled', 'A hotel with no rate showing isn’t in the running for that night.', { basic: true }),
  'rates.direct-listed': c('Your own rate appears next to the OTAs on Google', 30, 'engine', 'sampled', 'When your own rate is missing, a guest on Google can only click through to an OTA.'),
  'rates.free-cancel': c('A free-cancellation rate is on offer', 10, 'revenue', 'sampled', 'Many guests filter for it before they compare anything else.', { basic: true }),
  'rates.parity': c('Rate parity with Booking.com, Expedia and Priceline (Agoda outside North America)', 45, 'revenue', 'sampled', 'A guest comparing prices sees the cheaper OTA rate next to yours.'),
  'rates.terms': c('Same fees and cancellation terms across channels', 0, 'revenue', 'sampled', 'Two equal rates can still differ once fees and terms are added.', { shownOnly: true }),

  // Reputation
  'reputation.google-rating': c('Google rating', 30, 'gm', 'direct', 'It is the first number most guests see next to your name.'),
  'reputation.vs-compset': c('Rating against your comp set', 15, 'gm', 'direct', 'Guests judge your rating against the hotels listed beside you.'),
  'reputation.volume': c('Review count against your comp set', 10, 'gm', 'direct', 'A high rating from few reviews carries less weight with guests.'),
  'reputation.tripadvisor': c('Tripadvisor rating', 10, 'gm', 'direct', 'It is still where many leisure guests go for a second opinion.'),
  'reputation.responses': c('Management replies to reviews', 15, 'gm', 'direct', 'Future guests read the replies, and an unanswered complaint stands as the last word.'),
  'reputation.themes': c('What guests keep saying', 20, 'gm', 'ai', 'A complaint that repeats is about the stay itself, and guests notice the pattern.'),

  // Search and local discovery
  'discovery.brand-rank': c('Your own site ranks first for your name', 25, 'web', 'direct', 'Someone typing your name is already looking for you.', { basic: true }),
  'discovery.panel': c('Google shows a knowledge panel for the hotel', 10, 'marketing', 'direct', 'The panel puts your phone, photos and booking links beside the results.', { basic: true }),
  'discovery.schema-hotel': c('Hotel details in a format search engines and AI can read', 15, 'web', 'direct', 'It tells Google and AI assistants your name, address and amenities without guessing.'),
  'discovery.h1': c('One clear main heading', 5, 'web', 'direct', 'It tells search engines what the page is about.', { basic: true }),
  'discovery.meta-desc': c('A search description', 5, 'web', 'direct', 'It is the text under your link in search results.', { basic: true }),
  'discovery.og': c('Link previews for sharing', 5, 'web', 'direct', 'It decides what shows when someone sends your link to a friend.', { basic: true }),
  'discovery.crawlable': c('Search engines are allowed in and given a map', 10, 'web', 'direct', 'A blocked page can’t show up in search at all.', { basic: true }),
  'discovery.non-brand': c('Found when guests search for a hotel in your town', 25, 'marketing', 'sampled', 'This is where guests who haven’t picked a hotel yet start.'),

  // Profiles and listings
  'profiles.gbp-exists': c('Has a Google Business Profile', 15, 'marketing', 'direct', 'Without one, the hotel is close to invisible on Google Maps.', { basic: true }),
  'profiles.gbp-claimed': c('Google profile is claimed by the hotel', 20, 'marketing', 'direct', 'On an unclaimed profile you can’t reply to reviews or correct your details.', { basic: true }),
  'profiles.gbp-live': c('Google profile is live and marked open', 10, 'marketing', 'direct', 'A profile marked closed turns guests away.', { basic: true }),
  'profiles.gbp-phone': c('Google profile shows a phone number', 10, 'marketing', 'direct', 'Many guests call before they book.', { basic: true }),
  'profiles.gbp-hours': c('Opening hours', 0, 'marketing', 'direct', 'Google doesn’t let hotels edit opening hours.'),
  'profiles.otas': c('Listed on the major booking sites', 30, 'revenue', 'sampled', 'Guests who start on a booking site can only find you if you’re there.', { basic: true }),
  'profiles.tripadvisor-listed': c('A Tripadvisor listing with reviews', 15, 'marketing', 'direct', 'Guests look you up there whether or not you manage the page.', { basic: true }),
  'profiles.accuracy': c('Your name, address, phone and check-in times agree across listings', 0, 'marketing', 'direct', 'A guest who finds two phone numbers or two check-in times has to guess which one is right.', { shownOnly: true }),
  'profiles.details': c('Room, amenity and policy details are right on each listing', 0, 'marketing', 'direct', 'Wrong details turn into complaints at the front desk.', { notBuilt: true }),

  // Photos and media
  'media.gbp-photos': c('Photos on your Google profile', 15, 'marketing', 'direct', 'It is where most guests see the hotel for the first time.', { basic: true }),
  'media.coverage': c('Your first photos show a room, a bathroom, the outside and the shared spaces', 30, 'marketing', 'ai', 'A room or bathroom a guest can’t see is a question they take to another hotel.', { basic: true }),
  'media.quality': c('Photos of the hotel are sharp and well lit', 25, 'marketing', 'ai', 'Guests compare your photos side by side with other hotels.'),
  'media.site-images': c('Your website’s photos are large enough and light enough', 10, 'web', 'direct', 'A wide photo stays sharp on a large screen, and a heavy one slows the page.'),
  'media.site-count': c('Enough photos on your own site', 5, 'marketing', 'direct', 'Guests expect to see more on your site than on an OTA.', { basic: true }),
  'media.file-age': c('Photo files on your site are recent', 5, 'marketing', 'direct', 'Old photos show rooms as they used to be.'),
  'media.video': c('Video of the hotel', 10, 'marketing', 'direct', 'Video shows the size of a room and how spaces connect, which photos can’t.'),

  // Page speed
  'speed.mobile': c('Home page speed on a phone', 60, 'web', 'direct', 'It decides how long a guest on a phone waits to see your hotel.'),
  'speed.desktop': c('Home page speed on a desktop', 20, 'web', 'direct', 'Longer stays and groups are often booked at a desk.'),
  'speed.field': c('Speed for real visitors', 20, 'web', 'direct', 'It is what your actual visitors had to wait, measured by Chrome.'),

  // Brand clarity
  'brand.name-in-title': c('Your page title carries the hotel’s name', 40, 'web', 'direct', 'The title is the blue link guests see in search results.', { basic: true }),
  'brand.listing-desc': c('Description on your Google hotel listing', 0, 'marketing', 'direct', 'Google writes it, and hotels can’t edit it.'),
  'brand.positioning': c('A guest can tell who the hotel suits and why to choose it', 60, 'marketing', 'ai', 'It tells a guest whether your hotel fits their trip.'),

  // Social presence
  'social.facebook': c('A Facebook page for this hotel', 20, 'marketing', 'direct', 'Guests check it to see that the hotel is real and open.', { basic: true }),
  'social.instagram': c('An Instagram account for this hotel', 20, 'marketing', 'direct', 'Many leisure guests look for recent photos there.', { basic: true }),
  'social.current': c('Instagram is posted to regularly', 30, 'marketing', 'direct', 'Guests check it for recent photos, and an old last post tells them little about the hotel today.'),
  'social.links-home': c('Your profiles send guests to your own site', 15, 'marketing', 'direct', 'The bio link is the one place a follower can start a direct booking.', { basic: true }),
  'social.followers': c('Instagram following against your comp set', 15, 'marketing', 'direct', 'It shows how many people your posts can reach next to the hotels guests compare you with.'),

  // Guest communication
  'contact.phone': c('A phone number on your home page', 40, 'web', 'direct', 'A guest with a question calls, or books somewhere that answers it.', { basic: true }),
  'contact.reach': c('A way to write to the hotel', 25, 'web', 'direct', 'Groups and longer stays often start with a message.', { basic: true }),
  'contact.signup': c('A way to join your email list', 35, 'web', 'direct', 'It is how you bring a guest back without paying for them twice.'),
  'contact.programme': c('Your email programme: pre-arrival, post-stay, win-back, results', 0, 'marketing', 'direct', 'It is private and can’t be seen from outside.', { notBuilt: true }),

  // AI visibility
  'ai.sample': c('Named by AI assistants for the questions we asked', 100, 'marketing', 'sampled', 'More trips start with a question to an assistant.'),
  'ai.breadth': c('A wider set of guest questions', 0, 'marketing', 'sampled', 'One or two questions can’t show how often assistants name you.', { notBuilt: true }),
};

/** The registry entry for one check, by part and id. */
export const checkInfo = (fn, id) => CHECKS[`${fn}.${id}`] ?? null;
// Google controls these, so they're shown in the report as not applicable and left off the methodology page.
const GOOGLES_OWN = ['profiles.gbp-hours', 'brand.listing-desc'];
/** One part's checks, in order, for the methodology page. */
export const checksIn = (fn) => Object.entries(CHECKS).filter(([k, v]) => k.startsWith(`${fn}.`) && !GOOGLES_OWN.includes(k)).map(([k, v]) => ({ id: k.split('.')[1], ...v }));

/**
 * The recommendations the report can make: the check each one comes from, who can act on it, and its size
 * (S an hour or two, M a few days or a supplier, L a project). The wording lives in assess.mjs.
 */
export const FIXES = {
  parity: { check: 'rates.parity', owner: 'revenue', size: 'S' },
  leakage: { check: 'rates.parity', owner: 'revenue', size: 'M' },
  'no-direct': { check: 'rates.direct-listed', owner: 'engine', size: 'S' },
  'photo-gaps': { check: 'media.coverage', owner: 'marketing', size: 'M' },
  'photo-quality': { check: 'media.quality', owner: 'marketing', size: 'M' },
  video: { check: 'media.video', owner: 'marketing', size: 'M' },
  positioning: { check: 'brand.positioning', owner: 'marketing', size: 'S' },
  'stale-buttons': { check: 'booking.buttons', owner: 'web', size: 'S' },
  'engine-down': { check: 'booking.first-step', owner: 'web', size: 'S' },
  'site-secure': { check: 'booking.site-secure', owner: 'web', size: 'S' },
  'engine-secure': { check: 'booking.engine-secure', owner: 'engine', size: 'S' },
  'no-engine': { check: 'booking.engine', owner: 'web', size: 'S' },
  responses: { check: 'reputation.responses', owner: 'gm', size: 'S' },
  theme: { check: 'reputation.themes', owner: 'gm', size: 'L' },
  'mobile-speed': { check: 'speed.mobile', owner: 'web', size: 'M' },
  schema: { check: 'discovery.schema-hotel', owner: 'web', size: 'S' },
  'brand-rank': { check: 'discovery.brand-rank', owner: 'web', size: 'M' },
  'brand-squatter': { check: 'discovery.brand-rank', owner: 'gm', size: 'S' },
  'gbp-basics': { check: 'profiles.gbp-phone', owner: 'marketing', size: 'S' },
  title: { check: 'brand.name-in-title', owner: 'web', size: 'S' },
};
