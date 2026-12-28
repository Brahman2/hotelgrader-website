// The search guides: one page each, at /<slug>/, drawn by src/pages/[guide].astro.
//
// Rules for this file:
//   - Say only what the report does today. The checks table on each page is read from shared/checks.mjs, so
//     never type a check's name, points or weight here.
//   - The example on each page is the made-up hotel from /sample, scored when the site is built. `example`
//     names the checks to show, as part.check.
//   - An outside fact needs a `sources` entry, read on the date given in `checked`.
//   - The product is an "online presence" grade. Marketing and SEO are words people search with, not its name.
//
// In body text, [words](/path/) makes a link. Nothing else is parsed.

export const GUIDES = [
  {
    slug: 'hotel-online-presence',
    nav: 'Hotel online presence',
    title: 'Hotel online presence: what guests see, how to check it | hotelgrader',
    description: 'Audit your hotel’s online presence the way a guest meets it: finding you, judging you, booking you. What to check in each step, in what order, and a free grade.',
    h1: 'Hotel online presence: what guests see before they book',
    intro: 'Your hotel’s online presence is everything a guest can find about it without calling you: the Google listing, the reviews, the photos, the price on each site, your own website and the booking button. Most of it lives on pages you don’t own. All of it can be checked from outside, by you, in an afternoon.',
    parts: ['rates', 'booking', 'reputation', 'discovery', 'profiles', 'media', 'social', 'speed', 'brand', 'contact', 'ai'],
    summaryOnly: true,
    sections: [
      {
        head: 'Three questions a guest is asking',
        body: [
          'A list of channels (website, Google, social, OTAs) tells you where to look. It doesn’t tell you what matters. We sort the work by what the guest is trying to do.',
        ],
        list: [
          ['Can I find it?', 'A search for your name, a search for a hotel in your town, Google Maps, and the booking sites.'],
          ['Is it any good?', 'Rating and review count next to the hotels beside you, how management answers complaints, and what the first photos show.'],
          ['Can I book it, at a fair price?', 'Your own rate next to the OTAs, a website that opens fast on a phone, and a booking button that leads to a usable date.'],
        ],
      },
      {
        head: 'Audit it yourself, in this order',
        body: ['Use a private browser window on your phone, on mobile data. That is closer to what a guest gets than your office desktop.'],
        steps: [
          ['Search your hotel’s name.', 'Your own site should be the first regular result. Note who is above it, including ads.'],
          ['Open your Google listing.', 'Check the phone number, the website link and the first ten photos. If you see “Own this business?”, nobody has claimed it.'],
          ['Pick two dates and compare prices.', 'One midweek night and one weekend. Is your own site in the list, and is anyone selling below it?'],
          ['Read your twenty newest reviews.', 'Count the replies. Write down any complaint that shows up more than twice.'],
          ['Try to book.', 'Tap your own booking button and go as far as the room list. Check that the date it opens on hasn’t passed.'],
          ['Search “hotels in” your town.', 'Find yourself in Google’s hotel list, then look at the rating, price and first photo of the three hotels above you.'],
        ],
      },
      {
        head: 'What to fix first',
        body: [
          'Start at the end of the path and work back. A broken booking link costs you the guests who had already decided. A thin Instagram account rarely does.',
          'That is why the grade gives rates and the booking path 39 of its 100 points and social presence 5. Those weights are our working estimate of commercial importance, published in the [methodology](/methodology/). They aren’t measured revenue figures. Basics that nearly every hotel passes, such as having a booking link, earn half their points. Failing one costs all of them.',
        ],
      },
      {
        head: 'What can’t be seen from outside',
        body: ['No public audit can see your occupancy, ADR, RevPAR, direct-booking share, email results or what your ads return. If a report claims to, ask where the number came from.'],
      },
    ],
    example: ['discovery.brand-rank', 'reputation.vs-compset', 'booking.buttons', 'media.coverage'],
    faqs: [
      ['How often should a hotel audit its online presence?', 'Once a quarter is enough for most of it. Look at rates and the booking button every month, because a promotion, a new booking engine or an expired package can break them overnight.'],
      ['How do I improve my hotel’s online presence without a big budget?', 'The cheapest fixes are often the first ones: remove booking links with old dates, claim the Google profile, reply to recent complaints, and add the photos that are missing. None of those needs an agency.'],
      ['Does the grade apply to branded hotels?', 'Yes. When a brand runs the website, we leave the website, booking engine, page speed and email signup out of the grade and score what the property controls.'],
    ],
    related: ['hotel-website-audit', 'google-business-profile-for-hotels', 'hotel-rate-parity', 'hotel-reputation'],
  },

  {
    slug: 'hotel-rate-parity',
    nav: 'Hotel rate parity',
    title: 'Hotel rate parity check: find who undercuts you | hotelgrader',
    description: 'What hotel rate parity means, why an OTA ends up cheaper than your own site, how to check it fairly, and a free check against Booking.com, Expedia and Priceline.',
    h1: 'Hotel rate parity: how to check it, and what a gap means',
    intro: 'Rate parity means the same room, on the same night, on the same terms, costs the same wherever a guest looks. The gap that hurts is an OTA selling your room for less than your own site does, on a results page that shows both prices together.',
    parts: ['rates'],
    sections: [
      {
        head: 'Four results, and only one is a problem',
        body: ['Comparing two prices gives more than “in parity” or “out of parity”. We keep these apart.'],
        list: [
          ['In parity', 'The two prices are within 1%, or within two dollars, pounds or euros.'],
          ['The OTA is cheaper', 'A parity loss. It is the only result that lowers your score, and a bigger gap costs more.'],
          ['Your own site is cheaper', 'Good for direct bookings. Check whether your OTA contract allows it.'],
          ['Not comparable', 'One price includes taxes and the other doesn’t, or the gap is too wide to be the same room. Don’t act on these until you have looked.'],
        ],
      },
      {
        head: 'How to check rate parity by hand',
        steps: [
          ['Pick three stays.', 'A midweek night about three weeks out, a two-night weekend about five weeks out, and a midweek night about ten weeks out. One date proves little.'],
          ['Search your hotel on Google and open the prices.', 'Use a private window and stay signed out, so you don’t see member rates.'],
          ['Match the room and the terms.', 'Same room type, same number of guests, same cancellation policy, breakfast in or out on both.'],
          ['Match the taxes.', 'Compare before taxes and fees on both sides, or after on both. Watch for a resort or destination fee that only one site shows.'],
          ['Screenshot what you find, with the date.', 'Your OTA market manager will ask for proof, and the price may be gone by then.'],
        ],
      },
      {
        head: 'Why an OTA ends up below your own site',
        list: [
          ['A promotion you agreed to', 'Mobile discounts, member tiers and seasonal campaigns stack. Look in the extranet before you blame the channel.'],
          ['The OTA gave up some commission', 'Some OTAs cut their own margin to show a lower price.'],
          ['Wholesale rates that leaked', 'A rate sold to a wholesaler for packages can turn up on a small site by itself. If the seller is a name you don’t know, start with your wholesale contracts.'],
          ['A slow or wrong connection', 'A rate change reached your own engine and not the channel, or tax is set up differently in each.'],
        ],
      },
      {
        head: 'What to do about a gap',
        steps: [
          ['Make sure the price is real.', 'Click through to the last page before payment, on the same dates. Some low prices disappear there.'],
          ['Rule yourself out.', 'Check every promotion and member program you have switched on in that OTA’s extranet.'],
          ['Send the proof to your market manager.', 'Screenshot, date, room, both totals. Ask what is funding the lower price.'],
          ['Trace a seller you don’t know.', 'Make a refundable booking, see which company’s reservation reaches you, and take it to that wholesaler. Cancel afterwards.'],
          ['Check again in two weeks.', 'Same kind of stay, new dates.'],
        ],
      },
      {
        head: 'Is rate parity required?',
        body: [
          'It depends on where you are and what you signed. In the European Economic Area, Booking.com can’t require it: the company removed parity clauses from its terms there in July 2024, and the EU’s Digital Markets Act has bound it since November 14, 2024.',
          'Elsewhere, read your contract. This page isn’t legal advice.',
        ],
      },
      {
        head: 'When your own rate is missing altogether',
        body: ['Sometimes there is nothing to compare, because the OTAs show a price and you don’t. Google’s free booking links let a hotel’s own site appear there at no cost per click. If you use a booking engine, ask the provider whether it already sends your rates to Google. Also check the date: sold out, or a minimum stay, looks the same from outside.'],
      },
    ],
    example: ['rates.parity', 'rates.direct-listed'],
    faqs: [
      ['Is this a continuous rate shopper?', 'No. The report samples three stays on the day you run it. It shows whether you have a problem worth chasing, and watching rates over time is a separate job. [HotelGrader Pro](/pro/), our paid plan, prices the same kinds of stay once a week. Its page says whether sign-ups are open. Prices are the ones Google’s hotel listing shows for two adults in your hotel’s own country, in local currency. We read hotels in the US, UK, Canada, Australia, New Zealand and Ireland. We don’t open each OTA’s own site.'],
      ['Why don’t you count Expedia at 10% below as a loss?', 'A gap of almost exactly 10% on Expedia or Hotels.com is most likely the member price, not the public one. We show it and leave it out of the score.'],
      ['Do smaller sites count against me?', 'No. When a smaller site sells below your rate we list it so you can trace it, but only Booking.com, Expedia and Priceline are scored. Outside the US and Canada, Agoda takes Priceline’s place.'],
    ],
    sources: [
      ['European Commission: how the DMA lets businesses on Booking.com set their prices', 'https://digital-markets-act.ec.europa.eu/factsheet-how-dma-ensures-businesses-using-bookingcom-are-free-set-their-prices-and-bookingcom-2026-09-28_en'],
      ['Google: about hotel free booking links', 'https://support.google.com/hotelprices/answer/10472393?hl=en'],
    ],
    related: ['hotel-comp-set', 'hotel-website-audit', 'hotel-online-presence'],
  },

  {
    slug: 'hotel-seo-audit',
    nav: 'Hotel SEO audit',
    title: 'Hotel SEO audit: a short checklist and free check | hotelgrader',
    description: 'A hotel SEO audit built around how hotels show up on Google: your name, your town, the hotel list and your home page. Checklist, hotel schema to copy, and a free check.',
    h1: 'Hotel SEO audit: the checks that matter for a hotel',
    intro: 'Most SEO checklists are written for blogs and shops. A hotel competes on a different results page: a list of hotels with prices sits near the top, OTAs and travel guides fill most of what follows, and your best keyword is your own name. An audit should start there.',
    parts: ['discovery'],
    sections: [
      {
        head: 'Two searches, two different jobs',
        list: [
          ['Your hotel’s name', 'These guests are already looking for you. Your site should be the first regular result. If an OTA is above it, you may be paying commission on a guest who had already picked you.'],
          ['“Hotels in” your town', 'These guests haven’t chosen. Google answers with its own hotel list, so your place in that list matters more than your website’s rank. Few individual hotel sites reach the regular results here.'],
        ],
      },
      {
        head: 'The hotel SEO checklist',
        steps: [
          ['Search your name in a private window.', 'Try it with and without the town. Your site should come first both times.'],
          ['Read your page title.', 'It should carry the hotel’s name and place: “Hotel name | Neighborhood, City”. “Home” or “Welcome” wastes it.'],
          ['Check for one main heading.', 'One H1 on the home page that says what and where the hotel is.'],
          ['Read your meta description.', 'Google often rewrites it. When it does use yours, it should sound like a reason to visit.'],
          ['Confirm Google is allowed in.', 'Open /robots.txt on your site. “Disallow: /” under “User-agent: *” blocks everything. It sometimes survives a relaunch.'],
          ['Look for a sitemap.', 'Usually at /sitemap.xml. It should list your room, offer and location pages.'],
          ['Check for hotel structured data.', 'Paste your website address into validator.schema.org and look for Hotel or LodgingBusiness.'],
          ['Find yourself in Google’s hotel list.', 'Search “hotels in” your town and count down. Then compare yourself with hotels of the same star class.'],
        ],
      },
      {
        head: 'Hotel structured data you can copy',
        body: [
          'Structured data states your name, address and phone in a form search engines and AI assistants can read without guessing. Fill in the capitals and ask your web provider to put it in the head of your home page. It doesn’t guarantee a higher rank.',
        ],
        code: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Hotel",
  "name": "YOUR HOTEL NAME",
  "url": "https://www.YOURHOTEL.com/",
  "telephone": "+1-000-000-0000",
  "image": "https://www.YOURHOTEL.com/PHOTO.jpg",
  "address": {
    "@type": "PostalAddress",
    "streetAddress": "STREET ADDRESS",
    "addressLocality": "CITY",
    "addressRegion": "STATE",
    "postalCode": "ZIP",
    "addressCountry": "US"
  }
}
</script>`,
      },
      {
        head: 'What a quick check won’t tell you',
        body: ['Our report reads your home page and a handful of searches. It doesn’t count backlinks, track keywords over time or audit every page. If your name search is lost or your pages aren’t indexed, start in Google Search Console, which is free and shows your own data.'],
      },
    ],
    example: ['discovery.brand-rank', 'discovery.schema-hotel', 'discovery.non-brand', 'brand.name-in-title'],
    faqs: [
      ['How long does hotel SEO take to work?', 'Fixing a blocked page or a missing title can show once Google crawls the page again. Moving up in searches for your town is slower and depends on reviews, location and price as well as your site.'],
      ['Do I need a blog?', 'Not to start. Get your name search, your Google listing and your room pages right first. Write about the area only if you can say something a travel guide can’t.'],
      ['Does the check cover AI search?', 'Lightly. We ask Google’s AI Mode one question about hotels in your town and show the answer. One answer is a small sample, so it carries one point of the grade, and being left out isn’t held against you.'],
    ],
    related: ['google-business-profile-for-hotels', 'hotel-website-audit', 'hotel-marketing-audit'],
  },

  {
    slug: 'hotel-website-audit',
    nav: 'Hotel website audit',
    title: 'Free hotel website audit: booking path and speed | hotelgrader',
    description: 'Audit your hotel website the way a guest uses it: does the booking button work, does it open fast on a phone, and is there a reason to book direct? Steps and a free check.',
    h1: 'Hotel website audit: can a guest book from your site?',
    intro: 'A hotel website has one job the OTAs can’t do for you: take a direct booking. A useful audit follows that booking from the first tap to the room list and writes down every place it stalls.',
    parts: ['booking', 'speed', 'contact'],
    sections: [
      {
        head: 'Walk the booking path on a phone',
        steps: [
          ['Start from Google, not from your bookmark.', 'Search your name, open your Google listing and tap “Website”. Note where it lands.'],
          ['Find the booking button without scrolling.', 'If you have to hunt for it, so does a guest.'],
          ['Tap every booking link on the page.', 'Offers, packages and banners often keep a check-in date that has passed, and the engine opens on an error or an empty calendar.'],
          ['Check that the engine opens on your hotel.', 'If you changed providers, look for links that still point at the old one.'],
          ['Go as far as the room list.', 'Count the taps. Look at the room photos and names. Are they the ones on your own site?'],
          ['Compare the total with an OTA.', 'Same room, same dates, taxes and fees included. If you are dearer, read the [rate parity guide](/hotel-rate-parity/).'],
        ],
      },
      {
        head: 'Five things a home page should answer',
        list: [
          ['Where is it?', 'The town and neighborhood in words, near the top.'],
          ['Who is it for?', '“A warm welcome awaits” fits every hotel. “Two blocks from the ferry, with family rooms that sleep five” fits one.'],
          ['What does a room look like?', 'A guest room and a bathroom, without opening three menus.'],
          ['Why book here and not on an OTA?', 'If there is a perk for booking direct, say what it is.'],
          ['How do I reach a person?', 'A phone number that can be tapped, and a way to write.'],
        ],
      },
      {
        head: 'Speed: what is worth fixing',
        body: [
          'Run your home page through Google’s PageSpeed Insights and read the phone result first. If it shows data from real visitors, trust that over the lab score, which is one simulated visit.',
          'On hotel sites, look first at oversized photos, video that plays on load, and old chat, tracking and pop-up scripts that nobody removed.',
        ],
      },
      {
        head: 'Where our check stops',
        body: ['We open the first page of your booking engine and stop. The report says what that page tells a guest, without a grade. We never enter guest details or make a booking, so choosing a room, fees added at checkout and the checkout itself aren’t in the report. Walk that part yourself, or ask someone who has never booked with you to do it while you watch.'],
      },
    ],
    example: ['booking.engine', 'booking.buttons', 'speed.mobile', 'brand.positioning'],
    faqs: [
      ['What if my brand runs my website?', 'Then the site is outside your control and we leave it out of your grade. The report lists those checks as run by your brand, without a score.'],
      ['Is the audit safe to run on a competitor?', 'Yes. We read the public pages a guest can open. We don’t log in, submit forms or make bookings.'],
      ['Does it check accessibility?', 'It runs Google’s automated accessibility checks on your home page and looks for an accessibility page. The results are shown and not scored. Automated checks catch only part of the problems, and this isn’t a legal review.'],
    ],
    related: ['hotel-seo-audit', 'hotel-rate-parity', 'hotel-online-presence'],
  },

  {
    slug: 'hotel-reputation',
    nav: 'Hotel online reputation',
    title: 'Hotel online reputation: how your reviews compare | hotelgrader',
    description: 'How to read your hotel’s online reputation: rating against nearby hotels, review count, repeat complaints and replies. What to fix, what to avoid, and a free check.',
    h1: 'Hotel online reputation: read your reviews like a guest does',
    intro: 'A 4.2 is a good rating on a street of 3.9s and a weak one on a street of 4.5s. Guests see your number beside the hotels around you, so that is how to judge it. Then look at what keeps coming up, and whether anyone at the hotel answered.',
    parts: ['reputation'],
    sections: [
      {
        head: 'Four numbers worth knowing',
        list: [
          ['Your rating against your comp set', 'Take the average of five to eight hotels a guest would really weigh against you. See [how to choose a comp set](/hotel-comp-set/).'],
          ['Your review count against the same hotels', 'A high rating from few reviews carries less weight with a guest.'],
          ['Your reply rate on recent reviews', 'Count the newest 20. Skip the last week, because those haven’t had a fair chance of a reply.'],
          ['Repeat complaints', 'One bad night is noise. The same complaint three times in a dozen reviews is a job for operations.'],
        ],
      },
      {
        head: 'How to reply to a bad review',
        body: ['The guest who wrote it may never read your answer. The next guest will.'],
        steps: [
          ['Name the problem they had.', '“We’re sorry the street noise kept you up” shows that a person read the review, which a stock apology never does.'],
          ['Say what has changed, if something has.', 'Be specific or leave it out. A promise you don’t keep turns up in the next review.'],
          ['Keep private details out.', 'No room numbers, dates or billing in public.'],
          ['Give a direct way to reach a named person.', 'An email address that someone reads.'],
          ['Stop there.', 'Three or four sentences. Don’t argue the facts.'],
        ],
      },
      {
        head: 'How to get more reviews, within the rules',
        body: [
          'Send every guest one message after the stay, with a direct link. Ask everyone in the same words.',
          'Google’s policy bars offering incentives for reviews, discouraging negative ones, and asking only the guests you expect to be happy. It also says not to press guests for a review while they’re on the premises.',
        ],
      },
      {
        head: 'When a review is fake or breaks the rules',
        body: [
          'Report it from your Google Business Profile. Google removes reviews that break its policies, such as spam, abuse or a conflict of interest. It won’t remove one because you disagree with it, so reply while you wait.',
          'Tripadvisor and Booking.com have their own reporting and reply tools. Answer there too. A guest on Booking.com may never see your Google replies.',
        ],
      },
      {
        head: 'When the reviews are right',
        body: ['Replies don’t fix thin walls. If one theme leads your complaints, price the repair, and in the meantime say so on the room page. A guest who was told about the street noise, and offered a room at the back, has less to complain about.'],
      },
    ],
    example: ['reputation.vs-compset', 'reputation.volume', 'reputation.responses', 'reputation.themes'],
    faqs: [
      ['Which review sites do you read?', 'Google for the rating, count, newest reviews and replies, and the Tripadvisor rating. Booking.com and Expedia scores aren’t in the grade yet.'],
      ['Do you use AI to read the reviews?', 'Yes, to group the newest Google reviews into themes. It can be wrong, so the report shows guests’ own words beside each theme.'],
      ['What rating should a hotel aim for?', 'In our scoring, a Google rating of 4.5 or more earns full marks for that check and 4.0 earns about two thirds. Beating the average of your comp set is scored separately.'],
    ],
    sources: [
      ['Google Maps: prohibited and restricted content', 'https://support.google.com/contributionpolicy/answer/7400114?hl=en'],
      ['Google: report inappropriate reviews', 'https://support.google.com/business/answer/4596773?hl=en'],
    ],
    related: ['hotel-comp-set', 'google-business-profile-for-hotels', 'hotel-online-presence'],
  },

  {
    slug: 'google-business-profile-for-hotels',
    nav: 'Google Business Profile for hotels',
    title: 'Google Business Profile for hotels: what to fix | hotelgrader',
    description: 'Google Business Profile works differently for hotels. What you can change, what you can’t, where the prices come from, and a free check of your hotel’s listing.',
    h1: 'Google Business Profile for hotels: what you control',
    intro: 'A hotel’s Google listing carries prices, a star class and amenities that other businesses don’t have, and some of the usual fields aren’t yours to edit. Here is what to work on.',
    parts: ['profiles', 'media'],
    sections: [
      {
        head: 'What a hotel can and can’t change',
        list: [
          ['Yours to manage', 'Phone number, website link, amenities, check-in and check-out times, photos, and your replies to reviews.'],
          ['Posts: updates and events only', 'Google doesn’t let hotels create offer posts, or posts that mention deals or discounts.'],
          ['Opening hours: not editable', 'Google treats hotels as open 24 hours to their guests. Ignore any audit that marks you down for it.'],
          ['Star class: ask Google', 'If your class is wrong or missing, contact Google support. You can’t type it in.'],
          ['Prices and booking links: set elsewhere', 'They come from Hotel Ads and free booking links, usually through your booking engine or channel provider.'],
        ],
      },
      {
        head: 'Check your listing in ten minutes',
        steps: [
          ['Search your hotel on Google Maps.', 'If it says “Own this business?”, the profile is unclaimed and you can’t reply to reviews. Claim it first.'],
          ['Call the number shown.', 'It should ring your front desk. If it is a call center or a tracking line, make sure you know whose.'],
          ['Tap the website link.', 'It should open your own site, on this hotel’s page if you are one of several.'],
          ['Look at the first ten photos.', 'A guest should see a room, a bathroom, the outside and a shared space. Guests can add photos too, so what leads may not be yours.'],
          ['Open the prices.', 'Is your own site in the list, or only OTAs?'],
          ['Read the amenities line by line.', 'Pool, parking, breakfast, pets. A wrong answer here becomes an argument at the front desk.'],
        ],
      },
      {
        head: 'Getting your own rate on the listing',
        body: [
          'Google’s free booking links show a hotel’s own booking site beside the OTAs, with no charge for clicks. Many hotels get them through the booking engine they already use, so the first step is one question to your provider: “Do you send our rates to Google, and is it switched on for us?”',
          'Once it is on, make sure the price matches. The [rate parity guide](/hotel-rate-parity/) shows how to compare fairly.',
        ],
      },
      {
        head: 'What the profile can’t fix',
        body: ['Where you land in Google’s hotel list also depends on things no profile edit changes, such as location, price and what guests say. Treat the profile as the minimum, then work on [reviews](/hotel-reputation/).'],
      },
    ],
    example: ['profiles.gbp-claimed', 'rates.direct-listed', 'media.coverage', 'media.quality'],
    faqs: [
      ['Do I need access to my profile to run the check?', 'No. We read what Google shows the public. We can tell whether a profile is claimed, and we can’t see its insights or settings.'],
      ['Is a Google Business Profile free for hotels?', 'Yes. The profile and free booking links cost nothing. Hotel Ads are the paid placement.'],
      ['Do you check that my amenities are right?', 'Not yet. We do compare your name, address, phone and check-in times across Google, Tripadvisor and your own site, and the report shows any that differ. That part isn’t graded. Only you can say whether the pool is heated.'],
    ],
    sources: [
      ['Google: manage hotel details on your Business Profile', 'https://support.google.com/business/answer/9177958'],
      ['Google: Business Profile playbook for hotels, 2026 (PDF)', 'https://services.google.com/fh/files/helpcenter/hotels_gbp_best_practices_playbook_2026.pdf'],
      ['Google: about hotel free booking links', 'https://support.google.com/hotelprices/answer/10472393?hl=en'],
    ],
    related: ['hotel-reputation', 'hotel-rate-parity', 'hotel-seo-audit'],
  },

  {
    slug: 'hotel-comp-set',
    nav: 'Hotel comp set',
    title: 'Hotel comp set: how to choose one | hotelgrader',
    description: 'How to choose a hotel competitive set: who belongs in it, how many hotels, and why your guests’ list may differ from yours. Get a public comp set for any hotel, free.',
    h1: 'Hotel comp set: how to choose the hotels you’re measured against',
    intro: 'A competitive set, or comp set, is the short list of hotels a guest would book if they didn’t book yours. Pick hotels you admire and every number looks bad. Pick hotels you beat and every number looks fine. Neither helps you set a rate.',
    parts: [],
    sections: [
      {
        head: 'Who belongs in a comp set',
        list: [
          ['Similar price', 'Guests shop in a range. A hotel at twice your rate is a different trip.'],
          ['Similar class', 'Within about one star of yours.'],
          ['Close enough to swap', 'In a city that may be a few blocks. In a rural area it can be a half-hour drive.'],
          ['The same kind of stay', 'Resort against resort, extended stay against extended stay. A vacation rental may take a booking from you, but track it apart.'],
        ],
      },
      {
        head: 'Build yours in four steps',
        steps: [
          ['Start with the guest’s list.', 'Search “hotels in” your town for a real date and note who appears at your price.'],
          ['Ask your front desk.', 'Which hotels do guests mention at check-in, and where do you send people when you are full?'],
          ['Cut it to five to eight.', 'With three, one renovation distorts the average. With fifteen, you are measuring the town.'],
          ['Write down why each one is in.', 'Then review the list once a year, and whenever a hotel opens, closes, renovates or changes its flag.'],
        ],
      },
      {
        head: 'A public comp set and an STR comp set',
        body: [
          'STR, part of CoStar, compares confidential occupancy, ADR and RevPAR, so its sets follow rules that protect each hotel’s data. Its published guidelines ask for at least four participating hotels besides yours, with limits on how much of the room supply one hotel, brand or company can hold.',
          'A public comp set answers a different question: what a guest sees when your hotel sits beside the others. Many operators keep both. The hotels may not match.',
        ],
      },
      {
        head: 'How hotelgrader picks one',
        body: [
          'We read Google’s hotel listings around the hotel’s street address. Condos, apartments, hostels and vacation rentals come out. We start within 3 km in a city, 15 km in a resort area or 40 km elsewhere, and look further only when too few hotels qualify.',
          'The hotels left are ranked on price (35%), distance (25%), type and positioning (25%) and amenities (15%). We aim for five to eight and need at least three. If we have to widen the search to get there, the confidence label drops.',
          'The report lists the closest five with the reason each was picked, and ranks you in the full set on rating, review count and price. If a hotel doesn’t belong, tell us from the report, free.',
        ],
      },
    ],
    example: ['reputation.vs-compset', 'reputation.volume'],
    showSet: true,
    faqs: [
      ['Does the report show my competitors’ occupancy or RevPAR?', 'No. Those are private. It shows public ratings, review counts and rates for the same night.'],
      ['Can I run a report on a competitor?', 'Yes. Type any hotel’s name. The report uses only what the public can see.'],
      ['Does the comp set affect my grade?', 'A little. It feeds three checks: your rating, your review count and your Instagram following against the set. If we can’t find three fair matches, those aren’t scored. The Instagram check also needs a known following for at least three of the hotels.'],
    ],
    sources: [
      ['CoStar: STR competitive set guidelines', 'https://www.costar.com/products/str-benchmark/resources/guidelines/competitive-set-guidelines'],
    ],
    related: ['hotel-rate-parity', 'hotel-reputation', 'hotel-online-presence'],
  },

  {
    slug: 'hotel-marketing-audit',
    nav: 'Hotel marketing audit',
    title: 'Hotel marketing audit: what to check yourself | hotelgrader',
    description: 'A hotel marketing audit has a public half and a private half. What anyone can check from outside, what only you can pull, and which questions to ask your agency.',
    h1: 'Hotel marketing audit: the public half and the private half',
    intro: 'Half of a hotel marketing audit can be done by a stranger with a browser. The other half sits in your PMS, your ad accounts and your email tool. Do the public half first. It’s quicker, and there’s little sense in paying to send guests to a booking button that doesn’t work.',
    parts: ['social'],
    sections: [
      {
        head: 'The public half',
        body: ['This is your [online presence](/hotel-online-presence/): what a guest meets before they book. It’s the part hotelgrader grades.'],
        list: [
          ['Rates', 'Is your own price shown beside the OTAs, and is anyone selling below it? See [rate parity](/hotel-rate-parity/).'],
          ['Website', 'Does the booking path work on a phone? See the [website audit](/hotel-website-audit/).'],
          ['Search', 'Do you come first for your own name? See the [SEO audit](/hotel-seo-audit/).'],
          ['Reviews', 'How do you compare with the hotels beside you? See [online reputation](/hotel-reputation/).'],
          ['Social and photos', 'Are the profiles current, do they link to your site, and do the photos show what a guest wants to see?'],
        ],
      },
      {
        head: 'The private half',
        body: ['Pull these for the last twelve months, by month. Nobody outside the hotel can see them, and we don’t grade them.'],
        steps: [
          ['Bookings and revenue by channel.', 'Direct, each OTA, phone, group, corporate. Room nights as well as dollars.'],
          ['What each channel costs.', 'Commission, ad spend, agency fees and booking engine fees, divided by the revenue they brought in.'],
          ['Paid search on your own name.', 'Split it out. A good return on your own name can hide a poor one everywhere else.'],
          ['Email.', 'List size, how many guests gave you a real address, and the bookings each campaign produced.'],
          ['Repeat guests.', 'The share of stays from people who had stayed before, and how they booked the second time.'],
          ['Cancellations by channel.', 'A channel that books well and cancels heavily is worth less than it looks.'],
        ],
      },
      {
        head: 'Questions for your agency',
        list: [
          ['Who owns the accounts?', 'Google Ads, Analytics, Search Console, the Business Profile and the domain should be in the hotel’s name.'],
          ['What did you change last month?', 'A list of changes. A dashboard doesn’t answer this.'],
          ['Which bookings would we have had anyway?', 'Ask how name searches and returning guests are counted.'],
          ['What would you stop?', 'A partner who can’t name one thing to cut hasn’t looked.'],
        ],
      },
      {
        head: 'Turn it into a plan',
        body: ['Put both halves in one list with four columns: problem, who can fix it, days of work, and what it costs to leave alone. Do the small jobs that touch the booking path first. Pick no more than three larger ones a quarter.'],
      },
    ],
    example: ['discovery.brand-rank', 'social.current', 'social.links-home', 'contact.signup'],
    faqs: [
      ['Does hotelgrader grade my advertising?', 'No. The report shows whether public ad libraries list ads for you. It can’t see spend or return, so ads carry no points.'],
      ['How often should a hotel run a marketing audit?', 'The full version once a year, before budgets are set. Repeat the public half each quarter.'],
      ['Should an agency run the audit?', 'They can, but an agency grading its own work has a stake in the answer. Run the public half yourself first and compare notes.'],
    ],
    related: ['hotel-online-presence', 'hotel-website-audit', 'hotel-seo-audit'],
  },
];

/** The day the outside facts and sources above were last read. */
export const CHECKED = '2026-12-27';

/** The day the guides were last edited. Change it with the words. */
export const UPDATED = '2026-12-28';

export const guideBySlug = Object.fromEntries(GUIDES.map((g) => [g.slug, g]));
