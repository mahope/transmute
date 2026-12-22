/**
 * Visitor statistics: the self-hosted Umami on stats.mahoje.dk, and nothing else.
 *
 * Judged on the bytes that are published and on the behaviour of the one file we ship:
 *   - every page of the site carries exactly one tracker tag with this site's website id
 *     and domain, plus the events file, and the sandboxed playground frame carries none;
 *   - the tracker tag names umamiBeforeSend, which is defined by a first-party file loaded
 *     before it (the CSP allows no inline script) and cuts the query string down to utm_* and ref;
 *   - the CSP lets that tag load and send, and names no other analytics host;
 *   - site/site-events.js sends "Outbound Link: Click", "File Download" and
 *     "Form: Submission" under the names the imported history uses, waits up to 15 s for
 *     the tracker (Umami has no queue before it has loaded) and never throws;
 *   - it also tags every buy.stripe.com link with the campaign the visitor came from and
 *     sends "checkout-klik" when one is clicked.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = join(root, 'site');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ❌ ${name}: ${error.message}`);
  }
}

function pages(dir = siteDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pages(path);
    return entry.name.endsWith('.html') ? [path] : [];
  });
}

const WEBSITE_ID = 'bd7f9717-13a6-4800-8be8-c01d6a1d0dce';
const TAG = /<script\b[^>]*\bsrc="https:\/\/stats\.mahoje\.dk\/s\.js"[^>]*><\/script>/g;
const EVENTS = /<script\b[^>]*\bsrc="\/site-events\.js\?v=[0-9a-f]{8}"[^>]*><\/script>/g;
const SCRUB = /<script\b[^>]*\bsrc="\/query-scrub\.js\?v=[0-9a-f]{8}"[^>]*><\/script>/g;
// The playground frame runs untrusted expressions under its own CSP and has no tracker.
const NO_TRACKER = new Set(['try.html']);

test('every page carries one Umami tag with this site\'s website id and domain, the scrubber before it, and the events file after it', () => {
  const all = pages();
  assert.ok(all.length >= 20, `only ${all.length} pages found`);
  for (const file of all) {
    const name = relative(siteDir, file).split('\\').join('/');
    const html = readFileSync(file, 'utf8');
    const tags = html.match(TAG) ?? [];
    const events = html.match(EVENTS) ?? [];
    const scrubs = html.match(SCRUB) ?? [];
    if (NO_TRACKER.has(name)) {
      assert.equal(tags.length + events.length + scrubs.length, 0, `${name} must not carry the tracker`);
      continue;
    }
    assert.equal(tags.length, 1, `${name}: ${tags.length} tracker tags`);
    assert.match(tags[0], new RegExp(`data-website-id="${WEBSITE_ID}"`), name);
    assert.match(tags[0], /data-domains="transmute\.run,www\.transmute\.run"/, name);
    assert.match(tags[0], /data-before-send="umamiBeforeSend"/, name);
    assert.match(tags[0], /\bdefer\b/, name);
    assert.equal(scrubs.length, 1, `${name}: ${scrubs.length} scrubber tags`);
    assert.equal(events.length, 1, `${name}: ${events.length} events tags`);
    assert.ok(html.indexOf(scrubs[0]) < html.indexOf(tags[0]), `${name}: the scrubber must come before s.js`);
    assert.ok(html.indexOf(tags[0]) < html.indexOf(events[0]), `${name}: the events file must come after s.js`);
    assert.ok(!/<script>[^<]*umamiBeforeSend/.test(html), `${name}: inline script is not allowed by the CSP`);
  }
});

test('the script tags are versioned with the hash of the files they point at', async () => {
  const { createHash } = await import('node:crypto');
  const html = readFileSync(join(siteDir, 'index.html'), 'utf8');
  for (const file of ['site-events.js', 'query-scrub.js']) {
    const digest = createHash('md5').update(readFileSync(join(siteDir, file))).digest('hex').slice(0, 8);
    assert.ok(html.includes(`/${file}?v=${digest}`), `index.html points at a stale ${file}`);
  }
});

test('the CSP allows the tracker to load and to send, names no other analytics host and no inline script', () => {
  const headers = readFileSync(join(siteDir, '_headers'), 'utf8');
  const csp = headers.split('\n').find((line) => /^\s*Content-Security-Policy: default-src 'self'/.test(line));
  assert.ok(csp, 'no site-wide CSP');
  const directive = (name) => (csp.match(new RegExp(`${name} ([^;]*)`)) ?? [])[1]?.split(' ') ?? [];
  assert.ok(directive('script-src').includes('https://stats.mahoje.dk'), 'script-src');
  assert.ok(directive('connect-src').includes('https://stats.mahoje.dk'), 'connect-src');
  assert.ok(!directive('script-src').includes("'unsafe-inline'"), 'the scrubber is a file because script-src allows no inline script');
  const hosts = [...directive('script-src'), ...directive('connect-src')].filter((s) => s.startsWith('https://'));
  assert.deepEqual([...new Set(hosts)].sort(), ['https://cdn.jsdelivr.net', 'https://mahope.tools', 'https://stats.mahoje.dk']);
});

// --- site/query-scrub.js: what leaves the browser -------------------------------------------

test('umamiBeforeSend keeps only utm_* and ref, reduces the referrer to a path or origin + path, and drops a repeated pageview', () => {
  const ctx = { window: {}, location: { origin: 'https://transmute.run' }, URL, URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(siteDir, 'query-scrub.js'), 'utf8'), ctx);
  const run = (payload) => {
    const out = ctx.window.umamiBeforeSend('pageview', payload);
    return out === false ? false : JSON.parse(JSON.stringify(out));
  };
  assert.deepEqual(run({ url: 'https://transmute.run/guides/csv-to-sql/?code=abc&utm_source=x&REF=y#h', referrer: 'https://example.org/a/b?token=1#z', title: 't' }),
    { url: '/guides/csv-to-sql/?utm_source=x&REF=y', referrer: 'https://example.org/a/b', title: 't' });
  assert.equal(run({ url: 'https://transmute.run/search/?q=secret' }).url, '/search/');
  // Same-site referrers arrive as a bare path: query removed, origin not repeated.
  assert.deepEqual(run({ url: '/x?code=1', referrer: '/prev?code=2' }), { url: '/x', referrer: '/prev' });
  assert.equal(run({ url: '/y', referrer: 'https://transmute.run/a?t=1' }).referrer, '/a');
  // replaceState with a new query on the same path is not a new pageview; events always go through.
  assert.equal(run({ url: '/z?a=1' }).url, '/z');
  assert.equal(run({ url: '/z?a=2' }), false);
  assert.equal(run({ url: '/z', name: 'File Download' }).name, 'File Download');
  assert.equal(run({ url: '/z', name: 'File Download' }).name, 'File Download');
});

// --- site/site-events.js, run in a vm against a hand-made DOM -----------------------------

const source = readFileSync(join(siteDir, 'site-events.js'), 'utf8');

function world({ umami = true, throws = false, host = 'transmute.run', path = '/', search = '', links = [] } = {}) {
  const listeners = {};
  const calls = [];
  const timers = [];
  let now = 1000;
  const win = {
    umami: umami ? { track: (...a) => { if (throws) throw new Error('boom'); calls.push(a); } } : undefined,
  };
  const ctx = {
    window: win,
    location: { host, pathname: path, search },
    URL,
    URLSearchParams,
    document: { querySelectorAll: () => links, addEventListener: (type, fn, capture) => { (listeners[type] ||= []).push({ fn, capture }); } },
    Date: { now: () => now },
    setTimeout: (fn) => timers.push(fn),
  };
  // Any touch of browser storage is recorded. The storage holds an old campaign,
  // so a read would also show on the link.
  const touched = [];
  const storage = { getItem: () => '{"utm_source":"stored"}', setItem: () => {} };
  for (const obj of [ctx, win]) for (const name of ['sessionStorage', 'localStorage']) {
    Object.defineProperty(obj, name, { get: () => { touched.push(name); return storage; } });
  }
  Object.defineProperty(ctx.document, 'cookie', { get: () => { touched.push('cookie'); return ''; }, set: () => { touched.push('cookie'); } });
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return {
    calls, listeners, win, touched, location: ctx.location,
    fire: (type, event) => (listeners[type] || []).forEach((l) => l.fn({ type, button: 0, ...event })),
    wind: (ms) => { now += ms; return timers.splice(0).map((t) => t()).length; },
  };
}

// Values made inside the vm have another Object prototype; compare them as plain data.
const plain = (x) => JSON.parse(JSON.stringify(x));
const link = (href, host) => ({ tagName: 'A', href, host, parentNode: null });

test('events file listens for click, auxclick and submit in the capture phase', () => {
  const w = world();
  assert.ok(['click', 'auxclick', 'submit'].every((t) => w.listeners[t]?.length === 1 && w.listeners[t][0].capture === true));
});

test('a link to another host is "Outbound Link: Click" with the full href, also from a child of the link', () => {
  const w = world();
  w.fire('click', { target: link('https://github.com/mahope/transmute?tab=readme', 'github.com') });
  w.fire('click', { target: { tagName: 'SPAN', parentNode: link('https://npmjs.com/x', 'npmjs.com') } });
  assert.deepEqual(plain(w.calls), [
    ['Outbound Link: Click', { url: 'https://github.com/mahope/transmute?tab=readme' }],
    ['Outbound Link: Click', { url: 'https://npmjs.com/x' }],
  ]);
});

test('a link to a file on this host is "File Download" without the query; pages and mailto send nothing', () => {
  const w = world();
  w.fire('click', { target: link('https://transmute.run/cheatsheet.pdf?v=2', 'transmute.run') });
  w.fire('click', { target: link('https://transmute.run/guides/csv-to-sql/', 'transmute.run') });
  w.fire('click', { target: { tagName: 'A', href: 'mailto:a@b.dk', host: '', parentNode: null } });
  assert.deepEqual(plain(w.calls), [['File Download', { url: 'https://transmute.run/cheatsheet.pdf' }]]);
});

test('an external file is one outbound click, and only the middle button counts on auxclick', () => {
  const w = world();
  w.fire('click', { target: link('https://cdn.example.org/a.zip', 'cdn.example.org') });
  w.fire('auxclick', { button: 2, target: link('https://example.org/', 'example.org') });
  w.fire('auxclick', { button: 1, target: link('https://example.org/', 'example.org') });
  assert.deepEqual(w.calls.map((c) => c[0]), ['Outbound Link: Click', 'Outbound Link: Click']);
});

test('only a valid (or novalidate) form is "Form: Submission", and it has no props', () => {
  const w = world();
  const form = (valid, novalidate) => ({ target: { hasAttribute: (n) => n === 'novalidate' && novalidate, checkValidity: () => valid } });
  w.fire('submit', form(false, false));
  w.fire('submit', form(true, false));
  w.fire('submit', form(false, true));
  assert.deepEqual(plain(w.calls), [['Form: Submission'], ['Form: Submission']]);
});

test('before the tracker has loaded the event is kept and sent once; after 15 s it is dropped', () => {
  const early = world({ umami: false });
  early.fire('click', { target: link('https://example.org/', 'example.org') });
  assert.equal(early.wind(500), 1);
  assert.equal(early.calls.length, 0);
  early.win.umami = { track: (...a) => early.calls.push(a) };
  early.wind(500);
  early.wind(5000);
  assert.deepEqual(plain(early.calls), [['Outbound Link: Click', { url: 'https://example.org/' }]]);

  const never = world({ umami: false });
  never.fire('click', { target: link('https://example.org/', 'example.org') });
  let rounds = 0;
  while (never.wind(500) > 0 && rounds < 100) rounds++;
  assert.ok(rounds >= 28 && rounds <= 32, `rounds: ${rounds}`);
});

test('a throwing tracker or an event without a target never throws', () => {
  const w = world({ throws: true });
  assert.doesNotThrow(() => {
    w.fire('click', { target: link('https://example.org/', 'example.org') });
    w.fire('click', { target: null });
    w.fire('submit', { target: null });
  });
});

const BUY = 'https://buy.stripe.com/eVqbJ0dvdbaW55cgN9bMQ02';
const buy = () => ({ ...link(BUY, 'buy.stripe.com'), getAttribute: (n) => (n === 'data-product' ? 'transmute-desktop' : null) });
const query = (a) => Object.fromEntries(new URL(a.href).searchParams);

test('a buy link carries the campaign of this page, no other parameter, and nothing is stored', () => {
  const a = buy();
  const w = world({ path: '/da/desktop/', search: '?utm_source=news.letter&utm_medium=email&utm_campaign=jul%2026&code=secret', links: [a] });
  w.fire('click', { target: a });
  assert.equal(a.href.split('?')[0], BUY);
  assert.deepEqual(query(a), {
    utm_source: 'news.letter', utm_medium: 'email', utm_campaign: 'jul 26',
    client_reference_id: 'transmute_da-desktop_news-letter',
  });
  assert.deepEqual(w.touched, []);
});

test('a buy link on a page without a campaign says direct, whatever an earlier page had', () => {
  world({ search: '?utm_source=earlier', links: [buy()] });
  const a = buy();
  const w = world({ links: [a] });
  assert.deepEqual(query(a), { client_reference_id: 'transmute_home_direct' });
  assert.deepEqual(w.touched, []);
});

test('the URL is read again at the click, and old tags do not stay on the link', () => {
  const a = buy();
  const w = world({ search: '?utm_source=before', links: [a] });
  w.location.search = '?utm_medium=now';
  w.fire('click', { target: a });
  assert.deepEqual(query(a), { utm_medium: 'now', client_reference_id: 'transmute_home_direct' });
});

test('client_reference_id is always one Stripe accepts', () => {
  // Two links, because the cut to 200 characters would hide the illegal ones behind a long path.
  const illegal = buy();
  world({ path: '/desktop/', search: '?utm_source=%C3%A6%20%26%3Cb%3E', links: [illegal] });
  assert.equal(query(illegal).client_reference_id, 'transmute_desktop_-b-');
  const long = buy();
  world({ path: `/${'long/'.repeat(60)}`, search: '?utm_source=x', links: [long] });
  assert.match(query(long).client_reference_id, /^[A-Za-z0-9_-]{200}$/);
});

test('a click on a buy link sends checkout-klik with product and source, and the outbound click without the query', () => {
  const a = buy();
  const w = world({ path: '/desktop/', search: '?utm_source=hn', links: [a] });
  w.fire('click', { target: a });
  assert.deepEqual(plain(w.calls), [
    ['checkout-klik', { product: 'transmute-desktop', source: 'hn', page: 'desktop' }],
    ['Outbound Link: Click', { url: BUY }],
  ]);
});

console.log(`\n  umami: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
