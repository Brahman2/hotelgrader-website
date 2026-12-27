// Guest trust and site safety: turns the crawl's reading (scanner/security.mjs) into what the report says.
//
// Shown, and kept out of the grade, with one exception: a hotel whose own website or booking engine has no working
// secure connection loses BASIC_DEDUCTION points from the total for each. A check we couldn't make says so and costs
// nothing. None of this is a security audit, and nothing here says a hotel is secure.

/** Points off the total for each missing basic. The letter bands are five points wide, so this is one step: B+ to B. */
export const BASIC_DEDUCTION = 5;

const DAY = 864e5;
const niceDay = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const WHY = { expired: 'its security certificate has expired', 'wrong-name': 'its security certificate belongs to a different address', 'self-signed': 'its security certificate was made by the site itself, so browsers don’t trust it' };

/** Certificates renew themselves at different points in their life. Late is the last 15% of it, and never more than 14 days. */
function endsSoon({ from, expires }, when) {
  const left = Date.parse(expires) - Date.parse(when);
  const life = Date.parse(expires) - Date.parse(from);
  return left > 0 && left < Math.min(14 * DAY, life * 0.15);
}

/** One address: { earned, observed } for the check. earned 0 is the only thing that costs points. */
function connection(x, what, when) {
  const at = x.host.replace(/^www\./, '');
  if (x.state === 'none') return { earned: 0, observed: `${what} (${at}) has no secure connection, so browsers mark it “Not secure”.` };
  if (x.state === 'bad' && x.landsInsecure) return { earned: 0, observed: `${what} (${at}) has no working secure connection: ${WHY[x.why] ?? 'its security certificate isn’t valid'}.` };
  if (x.state === 'bad') return { earned: 0, observed: `${what} (${at}) shows guests a browser warning: ${WHY[x.why] ?? 'its security certificate isn’t valid'}${x.why === 'expired' && x.expires ? ` (on ${niceDay(x.expires)})` : ''}.` };
  if (x.state === 'optional') return { earned: 0.6, observed: `${what} (${at}) has a secure version, but guests can land on the insecure one. No points off.` };
  if (x.state === 'ok') {
    if (x.expires && endsSoon(x, when)) return { earned: 0.6, observed: `${what} (${at}) is secure, but its certificate runs out on ${niceDay(x.expires)}. Check that it renews by itself. No points off.` };
    return { earned: 1, observed: `${what} (${at}) opens over a secure connection.` };
  }
  return { earned: null, observed: `${what} didn’t give us a clear answer, so we couldn’t tell. Not scored.` };
}

/** The two checks that can cost points. `status: 'na'` when there is nothing separate to check. */
export function basics(security, when) {
  const none = { earned: null, observed: 'We couldn’t check this time. Not scored.' };
  const { site, engine } = security ?? {};
  return {
    site: site ? connection(site, 'Your website', when) : none,
    engine: !security ? none
      : !engine ? { earned: null, status: 'na', observed: 'No link to an outside booking engine was found, so there was nothing to check.' }
      : engine.state === 'same' ? { earned: null, status: 'na', observed: 'Your booking page is on your own website, so the check above covers it.' }
      : engine.state === 'unnamed' ? { earned: null, observed: `Your booking link opens ${engine.host}, which we don’t recognize as a booking engine, so this isn’t scored.` }
      : connection(engine, 'Your booking engine', when),
  };
}

/** The parts that never touch the grade, as rows for the report. */
export function safetyRows(security) {
  const rows = [];
  const add = (id, status, title, text, fix = '') => rows.push({ id, status, title, text, fix });
  const { insecure, email } = security ?? {};
  if (insecure) {
    if (insecure.form) add('page', 'fail', 'Everything on the page loads securely', 'A form on your home page sends what guests type over an insecure connection.', 'Ask your website provider to change the form’s address to https.');
    else if (insecure.count) add('page', 'partial', 'Everything on the page loads securely', `Your home page asks for ${insecure.count} ${insecure.count === 1 ? 'item' : 'items'} over an insecure connection. Browsers block some of these, so part of the page may not show.`, 'Ask your website provider to change those addresses to https.');
    else add('page', 'pass', 'Everything on the page loads securely', 'We found nothing on your home page that loads over an insecure connection.');
  }
  if (email) {
    const d = email.domain;
    const [s, st, sf] = {
      strict: ['pass', `${d} publishes a list of who may send its email (SPF).`],
      open: ['fail', `${d} has a sender list (SPF), but it doesn’t rule anyone out.`, 'Ask whoever runs your email to end the SPF record with ~all or -all.'],
      none: ['fail', `${d} has no public list of who may send its email (SPF).`, 'Ask whoever runs your email to add an SPF record.'],
      unknown: ['unknown', 'The lookup didn’t answer, so we couldn’t tell.'],
    }[email.spf];
    add('spf', s, `A list of who may send email from ${d}`, st, sf);
    const [m, mt, mf] = {
      enforced: ['pass', `${d} tells mail systems to reject or set aside email that fails its checks (DMARC).`],
      watching: ['partial', `${d} has a DMARC record, but it doesn’t ask mail systems to stop fakes.`, 'Once your real email passes, ask whoever runs your email to move the policy to quarantine, then reject.'],
      none: ['fail', `${d} doesn’t tell mail systems what to do with fake email sent in its name (DMARC). That makes it easier to pose as your hotel to a guest.`, 'Ask whoever runs your email to add a DMARC record. Start by monitoring, so real email isn’t blocked.'],
      unknown: ['unknown', 'The lookup didn’t answer, so we couldn’t tell.'],
    }[email.dmarc];
    add('dmarc', m, `Fake email from ${d} gets stopped`, mt, mf);
  }
  return rows;
}
