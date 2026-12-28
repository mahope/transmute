/**
 * Product contract check.
 *
 * The Stripe contract fixes Transmute Desktop Pro's commercial constants, and
 * this repository is the only public place where they are quoted. This script
 * keeps README, docs/ and the site from drifting away from that contract, and
 * keeps the claims they make verifiable: only the official Payment Link, no
 * price or machine count invented per page, no link to a private repository,
 * no reference to a workflow that does not exist, and one version for npm, the
 * CLI and the site.
 *
 * It is part of `npm test`. Fix tools/product-contract.json or the page, not
 * this script, when it fails — unless the contract itself changed, which is
 * Mads' decision and not the loop's.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** The contract of record. Changing a value here requires Mads' decision. */
const LOCKED = {
  product_key: 'transmute-desktop',
  product_name: 'Transmute Desktop Pro',
  amount: 19,
  currency: 'USD',
  billing: 'one_time',
  machines: 3,
  payment_link: 'https://buy.stripe.com/eVqbJ0dvdbaW55cgN9bMQ02',
  licence_api: 'https://mahope.tools/api/license/',
  licence_cache_days: 7,
  order_email: 'orders@mahoje.dk',
  donation_link: 'https://donate.stripe.com/7sYeVcbn50wieFM8gDbMQ0c',
  site_url: 'https://transmute.run',
  seller: 'Mahope',
  cvr: '39413892',
  support_email: 'support@transmute.run',
};

/** The first desktop build that activates against licence_api; older ones ask a server that is gone. */
const FIRST_SELLABLE = '0.2.1';

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, en: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, syv: 7, otte: 8, ni: 9, ti: 10 };
const COUNT = `(?:\\d+|${Object.keys(NUMBER_WORDS).join('|')})`;
const SECRET_PATTERN = /\b(?:sk|rk|pk|whsec)_[A-Za-z0-9]{8,}|\bBearer\s+[A-Za-z0-9._-]{12,}/;
// \b is ASCII-only in JavaScript, so it fires between "d" and "år" in "dårlig" and a Danish
// page saying a licence server had "en dårlig eftermiddag" would be read as a recurring-billing
// claim. The Danish half therefore uses explicit Unicode letter lookarounds instead.
const WORD_BEFORE = '(?<![\\p{L}\\p{N}_])';
const WORD_AFTER = '(?![\\p{L}\\p{N}_])';
const RECURRING_CLAIM = new RegExp(`${WORD_BEFORE}(?:per month|monthly|per year|yearly|annually|subscription fee|per month or year)${WORD_AFTER}|${WORD_BEFORE}(?:pr\\. måned|månedlig|per år|årlig)${WORD_AFTER}`, 'iu');
/** The names the private repository's release build gives its files; a link to any other name is a 404. */
const DESKTOP_FILES = {
  macos_arm64_dmg: 'Transmute-Desktop-{version}-macos-arm64.dmg',
  macos_arm64_zip: 'Transmute-Desktop-{version}-macos-arm64.zip',
  macos_x64_dmg: 'Transmute-Desktop-{version}-macos-x64.dmg',
  macos_x64_zip: 'Transmute-Desktop-{version}-macos-x64.zip',
  windows_exe: 'Transmute-Desktop-{version}-windows-x64.exe',
  windows_msi: 'Transmute-Desktop-{version}-windows-x64.msi',
  sha256sums: 'SHA256SUMS',
};

/** Anything that promises a desktop build this repository does not publish. */
const PUBLIC_DOWNLOAD_CLAIM = /github\.com\/mahope\/transmute\/releases/i;
const DESKTOP_LABEL = /desktop[-\s]?app|desktopapp|macos,? windows/i;
const PRIVATE_REPO = /github\.com\/mahope\/(?:transmute-desktop|paid-products)|mahope\/(?:transmute-desktop|paid-products)\b/i;

/** The files that write the public pages, where a stale claim reaches everyone. */
const GENERATORS = ['tools/site_chrome.py', 'tools/make_og.py'];

/**
 * The tools that name the site's own address: the generator that writes the
 * canonical into every page, the checker that decides whether the site is
 * deployed, and the ones that fetch the live site. None of them is read by the
 * checks below, so before this list was bound to the contract a domain change
 * left the gate green.
 *
 * `layout_check.py` was on this list and is not: measuring it showed no code of
 * its names the site — it serves site/ from an ephemeral 127.0.0.1 port and takes
 * `--base` from the caller — so a rule it cannot fail is a rule that only costs a
 * reader. Its usage line did name the address in prose and now says
 * `[--base URL]`, like the others. The selftests stay out for the other reason:
 * their fixtures pin the address on purpose, because a checker proved against a
 * derived value proves nothing.
 */
const SITE_TOOLS = [
  'tools/site_chrome.py',
  'tools/make_og.py',
  'tools/seo_check.py',
  'tools/verify_live.py',
  'tools/check_deploy_freshness.py',
];

/** The pages' own statements of where they live, in the attributes SEO reads. */
const PAGE_ADDRESS = /(?:rel="canonical"\s+href|property="og:url"\s+content)="([^"]+)"/g;

const failures = [];
let checks = 0;

function check(name, fn) {
  checks += 1;
  try {
    fn();
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

/** The SPDX id a `license` field names, so it can be looked for in LICENSE. */
function licenseId(value) {
  return String(value ?? '').replace(/^\(|\)$/g, '').split(/\s+OR\s+/)[0].trim();
}

function escapeFor(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collect(dir, extensions) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collect(path, extensions));
    } else if (extensions.some(extension => entry.name.endsWith(extension))) {
      files.push(path);
    }
  }
  return files;
}

function label(text) {
  return relative(root, text).split('\\').join('/');
}

/**
 * The files that are both committed and covered by a .gitignore rule, which is
 * the one state neither tool wants: ignored files are meant to stay out of the
 * index, and indexed files are meant to be readable. `git ls-files -c -i` asks
 * git for the intersection directly rather than asking this script to reimplement
 * gitignore. Returns null outside a repository, where there is no index to read.
 */
function committedAndIgnored() {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-c', '-i', '--exclude-standard'], {
      encoding: 'utf8',
      // git writes its own complaint to stderr when there is no repository, and
      // `npm test` runs this script in a temporary directory that has none.
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * The files under site/ that exist here but that .gitignore keeps out of every
 * commit. Wrangler's own cache is the one thing there that is meant to be ignored.
 * Returns null outside a repository.
 */
function ignoredSiteFiles() {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-o', '-i', '--exclude-standard', '--', 'site'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter((line) => line && !/(?:^|\/)(?:\.wrangler\/|\.DS_Store$)/.test(line));
  } catch {
    return null;
  }
}

const scriptPath = fileURLToPath(import.meta.url);
const root = resolve(dirname(scriptPath), '..');

const contract = JSON.parse(readFileSync(join(root, 'tools', 'product-contract.json'), 'utf8'));
const pro = contract.desktop_pro ?? {};
const release = contract.desktop_release ?? {};
const onSale = release.purchasable === true;
/** The desktop builds the site may link, as tools/site_chrome.py writes them. */
const downloads = Object.values(release.files ?? {})
  .map(name => `${release.download_base}${name}`.replaceAll('{version}', release.version));
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** Every public file that quotes a commercial claim. */
const claimed = [
  join(root, 'README.md'),
  ...collect(join(root, 'docs'), ['.md']),
  ...collect(join(root, 'site'), ['.html', '.txt']),
];

const failuresByFile = new Map();
function fail(file, message) {
  const list = failuresByFile.get(file) ?? [];
  list.push(message);
  failuresByFile.set(file, list);
}

console.log('\n📜 Transmute Product Contract\n');

check('product-contract.json states the locked commercial constants', () => {
  for (const [key, value] of Object.entries(LOCKED)) {
    const actual = key in contract ? contract[key] : pro[key];
    assert(actual === value, `${key} is ${JSON.stringify(actual)}, the contract says ${JSON.stringify(value)}`);
  }
  assert(pro.source_repository_private === true, 'desktop_pro.source_repository_private must be true: the desktop app is built from a private repository');
  assert(Number.isInteger(pro.free_tier_transformations_per_launch) && pro.free_tier_transformations_per_launch > 0, 'desktop_pro.free_tier_transformations_per_launch must be a positive number, so the free tier is stated in one place');
});

check('product-contract.json holds no secrets', () => {
  for (const file of [join(root, 'tools', 'product-contract.json')]) {
    const source = readFileSync(file, 'utf8');
    assert(SECRET_PATTERN.test(source) === false, 'the contract file looks like it contains a key');
  }
  for (const [key, value] of Object.entries({ ...contract, ...pro })) {
    if (typeof value === 'string' && /https?:/.test(value)) {
      assert(/^https:\/\/[a-z0-9.-]+(?:\/[^\s]*)?$/i.test(value), `${key} is not a plain https url: ${value}`);
    }
  }
});

for (const file of claimed) {
  const text = readFileSync(file, 'utf8');
  const name = label(file);

  check(`${name}: quotes only the official Stripe links`, () => {
    for (const [url] of text.matchAll(/https:\/\/(?:buy|donate)\.stripe\.com\/[A-Za-z0-9]+/g)) {
      const allowed = [pro.payment_link, contract.donation_link];
      assert(allowed.includes(url), `unknown Stripe link ${url}`);
    }
  });

  check(`${name}: quotes the locked price`, () => {
    for (const [, amount] of text.matchAll(/(\d+)\s*(?:USD|US\$)\b/g)) {
      assert(Number(amount) === pro.amount, `price ${amount} ${pro.currency} does not match the contract (${pro.amount} ${pro.currency})`);
    }
    for (const [, amount, unit] of text.matchAll(/(\d+)\s*(EUR|DKK|kr\.?)\b/gi)) {
      assert(false, `hardcoded ${unit} price ${amount}: Stripe chooses the currency, so only ${pro.amount} ${pro.currency} is a product constant`);
    }
  });

  check(`${name}: quotes the locked machine count and free tier`, () => {
    for (const [, word, unit] of text.matchAll(new RegExp(`\\b(${COUNT})\\s+(machines|maskiner)\\b`, 'gi'))) {
      const count = NUMBER_WORDS[word.toLowerCase()] ?? Number(word);
      assert(count === pro.machines, `${word} ${unit} does not match the contract (${pro.machines} machines)`);
    }
    for (const [, word] of text.matchAll(new RegExp(`\\b(${COUNT})\\s+transformations? per launch\\b`, 'gi'))) {
      const count = NUMBER_WORDS[word.toLowerCase()] ?? Number(word);
      assert(count === pro.free_tier_transformations_per_launch, `free tier states ${word} transformations per launch, the contract says ${pro.free_tier_transformations_per_launch}`);
    }
    for (const [, word] of text.matchAll(new RegExp(`\\b(${COUNT})\\s+transformationer? pr\\. start\\b`, 'gi'))) {
      const count = NUMBER_WORDS[word.toLowerCase()] ?? Number(word);
      assert(count === pro.free_tier_transformations_per_launch, `free tier states ${word} transformationer pr. start, the contract says ${pro.free_tier_transformations_per_launch}`);
    }
  });

  check(`${name}: does not sell a subscription`, () => {
    const match = text.match(RECURRING_CLAIM);
    assert(match === null, `a recurring-billing claim slipped in: "${match?.[0]}"`);
  });

  check(`${name}: does not link the private repository`, () => {
    const match = text.match(PRIVATE_REPO);
    assert(match === null, `links a private repository: "${match?.[0]}"`);
  });

  if (file.endsWith('.md')) {
    check(`${name}: only badges for workflows that exist`, () => {
      for (const [, workflow] of text.matchAll(/workflows\/([A-Za-z0-9._-]+\.ya?ml)/g)) {
        const exists = existsSync(join(root, '.github', 'workflows', workflow));
        assert(exists, `references ${workflow}, which is not in .github/workflows/`);
      }
    });
  }

  if (file.endsWith('.html')) {
    check(`${name}: desktop links point at a page in this repository, not a build of a private one`, () => {
      for (const [, url, inner] of text.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
        if (url.startsWith('#')) {
          continue;
        }
        const plain = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!DESKTOP_LABEL.test(plain) || downloads.includes(url)) {
          continue;
        }
        if (PUBLIC_DOWNLOAD_CLAIM.test(url)) {
          fail(file, `"${plain}" points at this repository's releases, which do not contain the desktop app`);
          continue;
        }
        const allowed = contract.allowed_desktop_link_targets;
        assert(allowed.includes(url), `"${plain}" points at ${url}, which is not one of ${allowed.join(', ')}`);
      }
    });
  }
}

// Eleven of the seventeen indexable pages — every guide and the cheat sheet,
// which is where a visitor arrives from a search result — carried the paid
// product in the shared footer and nowhere else. That is chrome, identical on
// every page, so a reader who lands on one guide and wants the app is told
// where to look without being told anything about whether it is worth it.
// Measured by tools/measure_t105.py, which counts body links and reports the
// footer separately for exactly that reason.
//
// The rule asks one question per page: does the body give a reader a way
// through? A page that is not a place someone decides to buy is exempt and has
// to say so here, so adding an exempt page is a visible decision rather than a
// gap in a count. Privacy and terms pages are exempt because nobody arrives
// from a search result intending to buy on them, and a buy button in a privacy
// policy is the ontrængende case the product rules rule out.
const PRO_PATH_EXEMPT = [
  { match: /terms\/|refund\//, why: 'terms and refunds are what a buyer checks, and both link each other and the seller, not a button' },
  { match: /desktop\//, why: 'the sales page itself, whose button the sale-state rule below asks for' },
  { match: /privacy/, why: 'a privacy page is not where a reader decides to buy, and selling there would be pushy' },
  { match: /404\.html$/, why: 'an error page has no reader to sell to' },
  { match: /search\//, why: 'search results are a list, not a landing page' },
  { match: /support\//, why: 'the support page is where the buy button lives' },
];

check('every page a reader lands on gives them a way to the paid product', () => {
  const buying = new Set([
    pro.payment_link,
    '/desktop/', '/da/desktop/',
    '/support/', '/support/#buying-pro', '/da/support/', '/da/support/#kob-pro',
    '/#desktop', '/da/#desktop',
  ]);
  let measured = 0;

  for (const file of claimed) {
    if (!file.endsWith('.html')) continue;
    const rel = file.slice(root.length + 1).replace(/\\/g, '/');
    if (/noindex/.test(readFileSync(file, 'utf8'))) continue;
    const exempt = PRO_PATH_EXEMPT.find(e => e.match.test(rel));
    if (exempt) continue;
    measured += 1;

    // The footer is stripped before the question is asked. Counting it made
    // this check report that every page was fine, which was true and useless:
    // chrome is the same on all of them and is not where the reader is.
    const body = readFileSync(file, 'utf8')
      .replace(/<header\b[\s\S]*?<\/header>/g, '')
      .replace(/<footer\b[\s\S]*?<\/footer>/g, '');

    const paths = [...body.matchAll(/<a\b[^>]*href="([^"]+)"/g)]
      .map(([, href]) => href)
      .filter(href => buying.has(href));
    assert(paths.length > 0,
      `${rel} gives a reader no way to the paid product outside the shared footer; the guides and the cheat sheet are where visitors arrive from a search result, so that is where the path has to be`);
  }

  assert(measured >= 11,
    `only ${measured} pages are held to this rule, which is fewer than the eleven that were measured as missing a path; the rule has stopped covering the pages it was written for`);
});

// The rule above is a set of strings, and a set of strings cannot see where it
// lands. Measured by tools/measure_t112.py on this repository: of the thirteen
// pages it holds, twelve pointed at a page in their own language and **one — the
// Danish front page — pointed at the English support page**, so a reader who had
// decided to buy was handed the price in a language they did not ask for, at the
// one step that states it. The same measurement found that the set above also
// accepted `/da/support/#buying-pro`, a path that leads nowhere: the Danish
// support page calls that section `kob-pro`, so whitelisting the English anchor
// credited a page for a door that is not there and would have passed a fix that
// simply translated the anchor name.
//
// So this asks the question the string set could not: not "is one of these paths
// present" but "does the page it opens declare the same language as the page it
// is written in". The payment link is off this site and has one language, so it
// is exempt by being off-site rather than by being named here.
const PRO_PATHS = new Set([
  pro.payment_link,
  '/desktop/', '/da/desktop/',
  '/support/', '/support/#buying-pro', '/da/support/', '/da/support/#kob-pro',
  '/#desktop', '/da/#desktop',
]);

/** The language a page declares in its own `<html lang>`, or null if it has none. */
function pageLang(text) {
  return /<html[^>]*\blang="([^"]+)"/.exec(text)?.[1] ?? null;
}

/** The site-relative file a path such as `/da/support/#kob-pro` opens. */
function pageForPath(path) {
  const rel = path.replace(/^\//, '');
  const file = rel === '' || rel.endsWith('/') ? join(root, 'site', rel, 'index.html') : null;
  return file && existsSync(file) ? file : null;
}

check('the path to the paid product lands in the language the page is written in', () => {
  const langs = new Map();
  for (const file of collect(join(root, 'site'), ['.html'])) {
    langs.set(file, pageLang(readFileSync(file, 'utf8')));
  }

  let measured = 0;
  for (const [file, lang] of langs) {
    const rel = label(file);
    if (!lang || /noindex/.test(readFileSync(file, 'utf8'))) continue;
    if (PRO_PATH_EXEMPT.find(e => e.match.test(rel))) continue;
    measured += 1;

    const body = readFileSync(file, 'utf8')
      .replace(/<header\b[\s\S]*?<\/header>/g, '')
      .replace(/<footer\b[\s\S]*?<\/footer>/g, '');

    for (const [, href] of body.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
      if (!PRO_PATHS.has(href)) continue;
      const path = href.split('#')[0];
      // The payment link is Stripe's, has no `lang` to compare, and cannot be
      // written in two languages.
      if (!path.startsWith('/')) continue;
      const target = pageForPath(path);
      assert(target, `${rel} sends a reader to ${href}, which is not a page of this site`);
      const lands = pageLang(readFileSync(target, 'utf8'));
      assert(lands === lang,
        `${rel} is written in "${lang}" but its path to the paid product, ${href}, is a "${lands}" page; a reader who has decided to buy is handed the price in another language`);
    }
  }

  assert(measured >= 11,
    `only ${measured} pages are held to this rule, which is fewer than the thirteen that were measured; the rule has stopped covering the pages it was written for`);
});

check('every path the paid-product rule accepts leads somewhere', () => {
  for (const href of PRO_PATHS) {
    const [path, fragment] = href.split('#');
    if (!path.startsWith('/')) continue;
    const target = pageForPath(path);
    assert(target, `the rule accepts ${href}, which is not a page of this site; a whitelisted path that leads nowhere credits a page for a door that is not there`);
    if (!fragment) continue;
    const ids = readFileSync(target, 'utf8').match(/\bid="([^"]+)"/g) ?? [];
    assert(ids.includes(`id="${fragment}"`),
      `the rule accepts ${href}, but the page it opens has no id="${fragment}"; the Danish support page calls that section "kob-pro", so the English anchor name leads nowhere`);
  }
});

// Whether Desktop Pro can be bought is one flag, desktop_release.purchasable, and
// tools/site_chrome.py writes every button, notice and download link from it. A
// flag that is flipped without running the generator leaves the pages selling
// something the contract says is closed, or the other way round, so this compares
// the published bytes with the flag in both directions.
const SALE_PAGES = [
  ['site/index.html', '/'], ['site/desktop/index.html', '/'], ['site/support/index.html', '/'],
  ['site/da/index.html', '/da/'], ['site/da/desktop/index.html', '/da/'], ['site/da/support/index.html', '/da/'],
];
const REGENERATE = 'run python3 tools/site_chrome.py after changing desktop_release';

check('desktop_release describes a build that can be sold', () => {
  assert(typeof release.purchasable === 'boolean', 'desktop_release.purchasable must be true or false');
  assert(/^\d+\.\d+\.\d+$/.test(String(release.version)), `desktop_release.version is not a release version: ${release.version}`);
  const order = v => v.split('.').reduce((n, part) => n * 1000 + Number(part), 0);
  assert(!onSale || order(release.version) >= order(FIRST_SELLABLE),
    `desktop_release puts version ${release.version} on sale, but builds before ${FIRST_SELLABLE} cannot activate a key bought today`);
  const base = `${String(contract.cli?.repository)}/releases/download/`;
  assert(release.download_base === `${base}desktop-v{version}/`, `desktop_release.download_base must be ${base}desktop-v{version}/, the tag desktop builds are published under`);
  for (const key of new Set([...Object.keys(DESKTOP_FILES), ...Object.keys(release.files ?? {})])) {
    // A release leaves the .msi out when the build could not test installing it.
    if (key === 'windows_msi' && release.files?.[key] === undefined) continue;
    assert(release.files?.[key] === DESKTOP_FILES[key], `desktop_release.files.${key} is ${release.files?.[key]}, but the desktop build is named ${DESKTOP_FILES[key]}`);
  }
  for (const system of ['macos', 'windows']) {
    assert(typeof release.signed?.[system] === 'boolean', `desktop_release.signed.${system} must be true or false, because the page tells buyers how to open an unsigned app`);
  }
  const known = ['purchasable', 'version', 'download_base', 'files', 'signed'];
  for (const key of Object.keys(release)) assert(known.includes(key), `contract.desktop_release.${key} is a claim no rule can contradict`);
});

check('the pages sell Desktop Pro exactly when the contract says it is on sale', () => {
  for (const file of claimed) {
    const text = readFileSync(file, 'utf8');
    assert(onSale || !text.includes(pro.payment_link), `${label(file)} links the checkout, but desktop_release.purchasable is false; ${REGENERATE}`);
    for (const [url] of text.matchAll(/https:\/\/github\.com\/[^\s"'<>)]*\/releases\/download\/[^\s"'<>),]*[^\s"'<>),.]/g)) {
      assert(onSale && downloads.includes(url), `${label(file)} links the build ${url}, which is not one desktop_release puts on sale; ${REGENERATE}`);
    }
  }
  for (const [page, home] of SALE_PAGES) {
    const body = readFileSync(join(root, page), 'utf8').replace(/<footer\b[\s\S]*?<\/footer>/g, '');
    const cta = /<!-- desktop:cta -->([\s\S]*?)<!-- \/desktop:cta -->/.exec(body)?.[1] ?? '';
    assert(cta.includes(onSale ? `href="${pro.payment_link}" data-product="${pro.product_key}"` : `mailto:${contract.support_email}`),
      `${page} has no ${onSale ? 'buy button' : 'notice that Desktop is on its way back, with the support address'}; ${REGENERATE}`);
    for (const path of ['terms/', 'refund/']) {
      assert(cta.includes(`href="${home}${path}"`), `${page} does not link ${home}${path} beside the buy button`);
    }
  }
  for (const page of ['site/desktop/index.html', 'site/da/desktop/index.html']) {
    const text = readFileSync(join(root, page), 'utf8');
    for (const url of onSale ? downloads : []) assert(text.includes(`href="${url}"`), `${page} does not link ${url}; ${REGENERATE}`);
  }
  for (const page of ['site/index.html', 'site/da/index.html']) {
    const text = readFileSync(join(root, page), 'utf8');
    for (const url of onSale ? downloads.filter(name => /\.(?:dmg|exe)$/.test(name)) : []) {
      assert(text.includes(`href="${url}"`), `${page} does not link ${url}; ${REGENERATE}`);
    }
  }
});

check('every page names the seller, and the legal pages do so in their text', () => {
  const seller = `${contract.seller}, CVR ${contract.cvr}`;
  for (const file of collect(join(root, 'site'), ['.html'])) {
    if (label(file) === 'site/try.html') continue;
    const text = readFileSync(file, 'utf8');
    const footer = /<footer\b[\s\S]*?<\/footer>/.exec(text)?.[0] ?? '';
    assert(footer.includes(seller), `${label(file)} does not name ${seller} in its footer`);
    if (/\/(?:terms|refund|privacy)\//.test(label(file))) {
      assert(text.replace(footer, '').includes(seller), `${label(file)} does not name ${seller} in its own text`);
      assert(text.includes(`mailto:${contract.support_email}`), `${label(file)} does not give ${contract.support_email}`);
    }
  }
});

check('npm, the CLI and the site agree on the version', () => {
  const version = packageJson.version;
  assert(/^\d+\.\d+\.\d+$/.test(version), `package.json version is not a release version: ${version}`);
  const pages = collect(join(root, 'site'), ['.html']);
  let seen = 0;
  for (const page of pages) {
    for (const [, claim] of readFileSync(page, 'utf8').matchAll(/"softwareVersion":\s*"([^"]+)"/g)) {
      seen += 1;
      assert(claim === version, `${label(page)} claims softwareVersion ${claim}, package.json is ${version}`);
    }
  }
  assert(seen > 0, 'no site page declares a softwareVersion, so the version check has nothing to compare');
  const cli = readFileSync(join(root, 'src', 'cli.js'), 'utf8');
  assert(cli.includes("require('../package.json')"), 'src/cli.js must read its version from package.json instead of hardcoding it');
  const contractVersion = /^\d+\.\d+\.\d+$/.test(String(contract.version ?? '')) ? contract.version : null;
  assert(contractVersion === null || contractVersion === version, `tools/product-contract.json pins version ${contractVersion}, package.json is ${version}`);
});

check("the contract's claims about this repository are what the committed code says", () => {
  // Measured 2026-09-26, on this repository, before these rules existed.
  //
  //   1. Rewriting `name` in package.json *and* package-lock.json — so the tree
  //      agreed with itself — left all 174 checks green while thirty public files
  //      still told users `npm i -g @mahope/transmute`. The package a stranger
  //      installs is the one claim here nobody had bound to the code.
  //   2. `tools/product-contract.json`'s own `cli` block was read by no rule at
  //      all: a wrong package name, `GPL-3.0` as the licence and a foreign
  //      repository URL, all three wrong together, produced zero failures.
  //
  // Same failure form as T52's version lie: the lock compared claims with claims,
  // so a claim that drifts together with the thing it describes cannot be seen.
  // These are the rules that cannot be satisfied by agreeing with yourself.
  const cli = contract.cli ?? {};
  for (const key of ['package', 'license', 'repository']) {
    assert(key in cli, `contract.cli.${key} is gone, so the contract of record no longer states what this repository is`);
  }

  assert(cli.package === packageJson.name,
    `contract.cli.package is ${JSON.stringify(cli.package)}, the published package.json is ${JSON.stringify(packageJson.name)}`);
  assert(cli.license === packageJson.license,
    `contract.cli.license is ${JSON.stringify(cli.license)}, package.json declares ${JSON.stringify(packageJson.license)}`);

  const licenceFile = readFileSync(join(root, 'LICENSE'), 'utf8').split('\n', 1)[0];
  assert(new RegExp(`\\b${escapeFor(licenseId(packageJson.license))}\\b`).test(licenceFile),
    `package.json declares the licence ${JSON.stringify(licenseId(packageJson.license))}, but LICENSE starts "${licenceFile}"`);

  const repository = String(packageJson.repository?.url ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
  assert(cli.repository === repository,
    `contract.cli.repository is ${JSON.stringify(cli.repository)}, package.json's repository is ${JSON.stringify(repository)}`);
});

check('every public file quotes the package npm actually publishes', () => {
  // The measured failure above: package.json and the lockfile renamed together,
  // thirty install instructions left behind, gate green. The install line is the
  // promise, and it is only true if it names the committed package.
  const published = packageJson.name;
  for (const file of claimed) {
    // Any scope, not just ours: a package renamed to a scope we do not own is
    // exactly the case this rule exists for. The trailing strip keeps a
    // sentence-ending dot in "…/package/@mahope/transmute." out of the name.
    for (const [, raw] of readFileSync(file, 'utf8').matchAll(/(@[a-z][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)/gi)) {
      const name = raw.replace(/[._-]+$/, '');
      assert(name === published,
        `${label(file)} tells readers to install ${name}, but npm serves this repository as ${published}`);
    }
  }
});

check('the site generators take the package and the repository from package.json', () => {
  // Measured 2026-09-26, on this repository, before this rule: pointing the
  // generator's three npm links at a package that does not exist left all 178
  // checks green. The rule above reads the *rendered* pages, and the generator is
  // what writes them, so a stale template is invisible until somebody
  // regenerates the site — and then one stale literal reaches every page, the
  // nav, the footer and the JSON-LD at once. In make_og.py the same literal is
  // drawn into a PNG, which no text rule can read at all.
  const repository = String(packageJson.repository?.url ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
  for (const file of GENERATORS) {
    const path = join(root, file);
    const source = readFileSync(path, 'utf8');
    assert(/package\.json/.test(source),
      `${label(path)} must read package.json, so the package name has one source and not two`);
    for (const [, raw] of source.matchAll(/(@[a-z][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)/gi)) {
      const name = raw.replace(/[._-]+$/, '');
      assert(name === packageJson.name,
        `${label(path)} installs ${name}, but npm serves this repository as ${packageJson.name}; derive it from package.json`);
    }
    for (const [raw] of source.matchAll(/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+/g)) {
      assert(raw === repository,
        `${label(path)} points at ${raw}, but package.json's repository is ${repository}`);
    }
  }
});

check('every page states the address the contract locks, and no other', () => {
  // Measured 2026-09-27, on this repository, before this rule. Pointing the
  // canonical of one page at a domain that does not exist left all 180 checks
  // green. The site's own address is the one claim here that no rule could
  // contradict: nineteen pages state it, a sitemap lists it, and a canonical
  // pointing somewhere else is the failure a search engine acts on — silently,
  // and long after the commit that caused it.
  const locked = String(contract.site_url ?? '').replace(/\/+$/, '');
  assert(/^https:\/\/[^\s/]+$/.test(locked),
    `contract.site_url is ${JSON.stringify(contract.site_url)}, which is not a bare https origin`);

  for (const file of collect(join(root, 'site'), ['.html', '.txt', '.xml'])) {
    for (const [, url] of readFileSync(file, 'utf8').matchAll(PAGE_ADDRESS)) {
      assert(url.startsWith(`${locked}/`),
        `${label(file)} states its address as ${url}, but the contract locks the site to ${locked}`);
    }
    // A sitemap is a list of addresses, written as <loc>, and it is what a
    // crawler reads first — so a page that drifts is still submitted correctly.
    for (const [, url] of readFileSync(file, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)) {
      assert(url.startsWith(`${locked}/`),
        `${label(file)} lists ${url}, but the contract locks the site to ${locked}`);
    }
  }
});

// The files a reader, a crawler or a language model reaches the site through,
// and the ones the rules above did not follow into: the HTML rules read rendered
// pages, and nothing read the addresses these files publish. Measured
// 2026-09-29 with tools/measure_t114.py, on this repository: the addresses all
// resolved and every guide was listed, which is why this is a check and not a
// repair. What the measurement found instead was in the prose — see the next
// check.
//
// Only these four are *required to exist*: they are the site's entry points, and
// a site that lost one of them has lost a way in. Which files are *followed* is
// a different question and is answered by walking, below — the list here is the
// one thing this repository has learned not to grow.
const ADDRESS_FILES = ['llms.txt', 'llms-full.txt', 'robots.txt', 'sitemap.xml'];

/**
 * Every file a reader can be handed that is not part of the build: the two
 * public documents, and everything the site publishes.
 *
 * Bounded by category rather than by walking the repository, because a walk
 * finds the build environment: `.venv-site/` holds a Playwright install with its
 * own `storage-state.md`, which names a section twice and is nobody's document.
 * The implementation plan is left out for a different reason — it is a log of
 * 120 iterations, its repeated headings are how the log reads, and no reader is
 * ever sent to it. A new document under `docs/` is covered the day it is written.
 */
function published() {
  const plan = `${sep}IMPLEMENTATION_PLAN.md`;
  const files = [
    // collect() walks from an absolute directory and returns absolute paths;
    // the root listing gives names, so they are joined before the two meet.
    ...readdirSync(root).filter(name => name.endsWith('.md')).map(name => join(root, name)),
    ...collect(join(root, 'docs'), ['.md']),
    ...collect(join(root, 'site'), ['.html', '.txt', '.xml']),
  ];
  return files.filter(path => !path.endsWith(plan));
}

function addressToFile(url, locked) {
  const path = url.split('#')[0].split('?')[0].slice(locked.length);
  if (!path || path === '/') return 'index.html';
  const relative = path.replace(/^\/+|\/+$/g, '');
  // /try/ is try.html and /cheatsheet/ is cheatsheet/index.html, so the shape
  // of the address does not say which one a page lives as.
  if (existsSync(join(root, 'site', relative + '.html'))) return relative + '.html';
  if (relative.endsWith('/')) return join(relative, 'index.html');
  if (!/\.[a-z0-9]+$/i.test(relative)) return join(relative, 'index.html');
  return relative;
}

check('the four files the site is reached through exist, and every address any published file gives resolves here', () => {
  const locked = String(contract.site_url ?? '').replace(/\/+$/, '');

  for (const name of ADDRESS_FILES) {
    const file = join(root, 'site', name);
    assert(existsSync(file), `site/${name} is gone, and it is a file the site publishes`);
  }

  // Which files are followed is asked of the tree rather than of a list, because
  // a list is green the moment the site starts publishing somewhere new, or the
  // day the README grows an address. Measured 2026-09-29 with
  // tools/measure_t120.py: `site/` was followed and four other published files
  // were not — the two Markdown files a reader is most likely to be holding, the
  // site's own security.txt, and this repository's implementation plan, which is
  // left out as a log rather than followed as a document.
  for (const file of published()) {
    const name = label(file);
    const text = readFileSync(file, 'utf8');
    const addresses = new Set([
      ...text.matchAll(new RegExp(`${escapeFor(locked)}[^\\s)\\]\"'><]*[A-Za-z0-9/]`, 'g')),
      ...text.matchAll(/<loc>([^<]+)<\/loc>/g),
    ].map((match) => match[0].replace(/^<loc>|<\/loc>$/g, '')));

    for (const url of addresses) {
      assert(url.startsWith(`${locked}/`) || url === locked,
        `${name} publishes ${url}, which is not on the locked site ${locked}`);
      const rel = addressToFile(url, locked);
      assert(existsSync(join(root, 'site', rel)),
        `${name} publishes ${url}, but site/${rel} does not exist`);
    }
  }

  // The other half: a page that exists and is not listed is invisible to a
  // crawler, which no address check can see because the address is the thing
  // that is missing. noindex pages are left out on purpose — a search page is
  // a list of other pages, and submitting it is what gets a site a "no results
  // for" page indexed.
  const listed = new Set(
    [...readFileSync(join(root, 'site', 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map((match) => addressToFile(match[1], locked)),
  );
  for (const page of collect(join(root, 'site'), ['index.html'])) {
    if (/noindex/.test(readFileSync(page, 'utf8'))) continue;
    const rel = relative(join(root, 'site'), page).split('\\').join('/');
    assert(listed.has(rel), `site/${rel} is indexable but sitemap.xml does not list it`);
  }
});

// The address check above follows every address a published file gives. It
// cannot see that a file gives the same one twice, because resolving
// `https://transmute.run/support/` twice succeeds twice.
//
// Measured 2026-09-29 with tools/measure_t120.py: README.md carried its
// `## Publishing the site` section twice, eighteen lines apart, byte for byte
// identical — and the commit that wrote it (6e30434, the deploy command) has
// been on GitHub and npmjs.com since the 27th, because the rules read the
// README for what it *claims* and for the addresses it gives, and no rule read
// what it is *shaped* like. A reader sees the same section twice under the same
// heading, and the outline of the document has two entries with one name.
//
// Two needles, because the two accidents are different. A heading appears twice
// when a section is appended to a document that already had it. A block of lines
// appears twice when one section is written twice — including the case where
// the second copy got a different heading, which the first needle cannot see and
// which is what most copy-paste accidents turn into once the two copies are
// days apart. Both are asked of the same documents, so a document that is fixed
// in one way is held to the other.
//
// Fenced code is stripped first. A `#` in a shell example is a comment, not a
// section, and the lines inside a fence are an example, not a paragraph printed
// twice — reading either as prose is a false positive that would teach everyone
// to ignore this rule, which is the way a gate dies.
const FENCE = /^\s*(?:```|~~~)/;
const HEADING_LINE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** GitHub's heading slugs, so a name is compared the way a reader's link is. */
function headingSlug(text) {
  return String(text).replace(/[`*_[\]()]/g, '').trim().toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-');
}

/** The document with every fenced block removed, so prose can be read as prose. */
function unfenced(text) {
  const out = [];
  let fence = null;
  for (const line of text.split('\n')) {
    const marker = FENCE.exec(line);
    if (fence) {
      if (marker && line.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (marker) {
      fence = line.trim().slice(0, 3);
      continue;
    }
    out.push(line);
  }
  return out;
}

check('a published document does not name the same section twice', () => {
  for (const file of published()) {
    if (!file.endsWith('.md')) continue;
    const name = label(file);
    const seen = new Map();
    for (const [index, line] of unfenced(readFileSync(file, 'utf8')).entries()) {
      const match = HEADING_LINE.exec(line);
      if (!match) continue;
      const slug = headingSlug(match[2]);
      const first = seen.get(slug);
      assert(first === undefined,
        `${name} names the section ${JSON.stringify(match[2].trim())} twice, at lines ${first + 1} and ${index + 1}, so a reader sees the same heading twice in the outline`);
      seen.set(slug, index);
    }
  }
});

check('a published document does not print the same block of lines twice', () => {
  // Four lines is the floor, and it is a floor rather than a needle: a two-line
  // repeat is a divider, and a document about repeating tables will have those
  // on purpose. Four consecutive lines that are not a table rule or a fence is a
  // sentence, and a sentence printed twice is a section written twice.
  for (const file of published()) {
    if (!file.endsWith('.md')) continue;
    const name = label(file);
    const runs = [];
    let current = [];
    for (const line of unfenced(readFileSync(file, 'utf8'))) {
      const bare = line.trim();
      if (bare && !['|', '```', '---', '==='].includes(bare)) current.push(line.trimEnd());
      else {
        if (current.length >= 4) runs.push(current.join('\n'));
        current = [];
      }
    }
    if (current.length >= 4) runs.push(current.join('\n'));
    const firstSeen = new Map();
    for (const [index, run] of runs.entries()) {
      const first = firstSeen.get(run);
      assert(first === undefined,
        `${name} prints the same ${run.split('\n').length} lines twice, starting ${JSON.stringify(run.split('\n')[0].slice(0, 60))} — the second copy is at block ${index + 1}, the first at block ${first + 1}`);
      firstSeen.set(run, index);
    }
  }
});

// The two rules above open with `if (!file.endsWith('.md')) continue;`. That
// guard was written for a Markdown reason — `#` is a comment inside a fence —
// and it carried over to the twenty-one published HTML pages, which is where the
// readers of this site arrive. Nothing asked any of them what shape they are.
//
// Measured 2026-09-29 with tools/measure_t121.py: 21 pages, 222 ids, 206
// headings, and exactly one defect, on the page a reader visits with the most
// intent — site/cheatsheet/index.html held the name `count` twice, on its
// `<section id="count">` and on the `<h3>` inside it. The twenty-four other
// reference sections put the operation's argument in the heading's name
// (`-expr`, `-n`, `-fields`), and `count` takes no argument, so the twenty-fifth
// is the one where the two names were written the same and only a question could
// tell. An id is what `#count` resolves to, so the second one is unreachable and
// the heading's own anchor is a name nothing can hold.
//
// The fix was in tools/site_chrome.py, which stamped heading names without
// knowing the names the page already carried. The heading check is left out on
// purpose: two sections may honestly share a *title* and still be two sections,
// which is a confusing outline rather than a broken link. A name is not a title.
const ID_ATTR = /\sid="([^"]+)"/g;
const IN_PAGE = /href="#([^"]+)"/g;

check('a published page holds no name twice, and every name it links to is one it holds', () => {
  for (const file of published()) {
    if (!file.endsWith('.html')) continue;
    const name = label(file);
    const text = readFileSync(file, 'utf8');
    const held = new Map();
    for (const match of text.matchAll(ID_ATTR)) {
      const id = match[1];
      const line = text.slice(0, match.index).split('\n').length;
      const first = held.get(id);
      assert(first === undefined,
        `${name} gives the name ${JSON.stringify(id)} to two elements, at lines ${first + 1} and ${line}, so only the first of them is a name a link can reach`);
      held.set(id, line);
    }
    // The other half, and the reason the first half is worth asking: a page may
    // name everything once and still link to something it never wrote. Measured
    // clean on all 21 pages, and covered the day a page links to itself.
    //
    // `match[1]`, not `[frag]`. The iterator yields the whole match first and the
    // groups after it, so destructuring takes `href="#main"` where the name is
    // `main` — and the rule then fails on a page whose link is perfectly good,
    // which is how a needle that cannot tell a match from a group teaches
    // everyone to ignore it.
    for (const match of text.matchAll(IN_PAGE)) {
      const frag = match[1];
      assert(held.has(frag),
        `${name} links to #${frag}, which it does not hold a name for, so the link goes nowhere on the page`);
    }
  }
});

// Every rule above asks a *reader* a question, and a reader arrives on a page:
// they are given HTML and they can follow a link. robots.txt names a third kind
// of reader, in a comment the site writes on purpose —
// `# Guidance for language models: https://transmute.run/llms.txt` — and that
// reader never arrives anywhere. It is handed one URL and answers from the
// text, so a link is not an answer to it: it will not open `/support/` and read
// the price off it.
//
// Measured 2026-09-29 with tools/measure_t115.py, on this repository, before
// this rule. The file robots.txt names as model guidance named Desktop Pro and
// "three machines" and stated no price and no payment link, while
// `llms-full.txt` — the file nothing points at — carried all four. So the one
// file written to be answered from could not answer, and the file that could
// answer was the one nothing was sent to.
//
// So this asks the question the HTML rules cannot: not "does the page have a
// way through" but "can the file the site hands a language model state the
// price and activate a key on its own". The file is read out of robots.txt
// rather than named here, because a list of filenames is a rule that is green
// the moment the pointer moves somewhere else — and the pointer is the thing
// that decides who gets the file at all.
//
// T117 measured the reach of that rule and it was smaller than it looked: the
// rule asked the one file robots.txt names, and `llms-full.txt` — the file the
// llmstxt.org convention says is the whole text, linked from llms.txt as
// "Full reference in one file" — had 0 of the 5 parts of the call while stating
// the price. A model handed the full file could quote the price and could not
// activate anything. So the reach is now the convention, not the one pointer:
// every `llms*.txt` the site publishes has to answer, and the pointer still
// decides which file is the entry. Both are read from the site, so adding
// `llms-de.txt` is covered the day it is published rather than the day someone
// remembers to add it here.
const MODEL_GUIDANCE = /^\s*#\s*guidance for language models:\s*(\S+)\s*$/im;

/** The llmstxt.org convention: /llms.txt is the index, /llms-full.txt the whole text. */
const MODEL_CONVENTION = /^llms[A-Za-z0-9-]*\.txt$/;

check('every file the site hands a language model can quote the price and activate a key on its own', () => {
  const locked = String(contract.site_url ?? '').replace(/\/+$/, '');
  const robots = readFileSync(join(root, 'site', 'robots.txt'), 'utf8');
  const named = MODEL_GUIDANCE.exec(robots)?.[1];
  assert(named,
    'site/robots.txt names no file as guidance for language models, so a model that is told to read this site is told nothing about how to use it');
  assert(named.startsWith(`${locked}/`),
    `site/robots.txt points language models at ${named}, which is not on the locked site ${locked}`);

  const rel = named.slice(locked.length).replace(/^\/+/, '');
  const entry = join(root, 'site', rel);
  assert(existsSync(entry),
    `site/robots.txt points language models at ${named}, but site/${rel} does not exist; the file the site sends models to is the whole answer`);

  // Everything the site publishes under the convention, plus whatever the
  // pointer names — so a site that renames llms.txt is covered by the pointer
  // and a site that adds llms-de.txt is covered by the convention.
  const files = readdirSync(join(root, 'site'))
    .filter((name) => MODEL_CONVENTION.test(name))
    .map((name) => join(root, 'site', name));
  if (!files.some((file) => file === entry)) files.push(entry);

  for (const file of files) {
    const where = `site/${relative(join(root, 'site'), file).split('\\').join('/')}`;
    const text = readFileSync(file, 'utf8');

    assert(!onSale || text.includes(pro.payment_link),
      `${where} is a file the site publishes for language models and states no payment link, so it cannot be answered from; a model will not open /support/ and read the price off it`);
    assert(onSale || text.includes(contract.support_email),
      `${where} is a file the site publishes for language models and does not say that Desktop Pro is off sale, with ${contract.support_email} to ask; a model would send a buyer to a button that is not there`);
    assert(new RegExp(`\\b${pro.amount}\\s*(?:${pro.currency}|US\\$)`, 'i').test(text),
      `${where} is a file the site publishes for language models and states no price; the contract locks it at ${pro.amount} ${pro.currency}`);

    // The machine count is the third fact, because a price without it is half an
    // answer: 19 USD is cheap per machine and expensive per seat, and a model
    // recommending this for a team needs to know which one it is quoting.
    const machines = new RegExp(`\\b(?:${pro.machines}|${Object.entries(NUMBER_WORDS).filter(([, n]) => n === pro.machines).map(([w]) => w).join('|')})\\s+(?:machines|maskiner)\\b`, 'gi');
    assert(machines.test(text),
      `${where} is a file the site publishes for language models and states no machine count; the contract locks it at ${pro.machines}`);

    // The product key is the fourth, and it is the one that costs a sale. A model
    // that has been handed a key and asked to activate it has to send `product`,
    // and the API answers a wrong value with 403 and nothing else — the reader
    // cannot tell a typo from a key they did not buy, and cannot look the value
    // up because a model that was handed one URL does not follow links.
    assert(text.includes(pro.product_key),
      `${where} is a file the site publishes for language models and states no product key, so a model asked to activate a key has to guess the \`product\` field and a wrong guess is a 403 that names no remedy; the contract locks it at ${pro.product_key}`);

    // And with it, the address the call goes to. The product key is only useful
    // next to the endpoint that consumes it; neither fact answers the question on
    // its own, so locking one without the other locks half an answer.
    assert(text.includes(pro.licence_api),
      `${where} is a file the site publishes for language models and states no licence API address, so the product key it names has nowhere to be sent; the contract locks it at ${pro.licence_api}`);

    // And the two field names the body needs, because the address and the product
    // key are the envelope, not the letter: a reader that cannot spell the fields
    // cannot send them. `llms-full.txt` had 0 of 5 parts of the call — the address,
    // the three call names, both field names and the key — while stating the
    // price, which is the half that was already there.
    for (const field of ['license_key', 'device_id']) {
      assert(text.includes(field),
        `${where} is a file the site publishes for language models and names no \`${field}\` field, so the call it documents cannot be made; a POST with the wrong field name activates nothing and says nothing about why`);
    }
  }
});

// The rule above holds the files written for language models to a file they can
// be handed whole. It cannot see a person, because a person is handed a page
// with somewhere to look on it. Measured by tools/measure_t118.py: four of the
// twenty-three public files say a key bought for another product is refused —
// `llms.txt`, `llms-full.txt` and the two support pages. The two written for
// models name the product. **The two written for people did not**, and those are
// the ones a buyer holding a wrong key is actually reading.
//
// This is the one licence failure a reader cannot fix alone. The key is right,
// the app is right, and the server answers that the key belongs to something
// else without saying what the right thing is. Every Mahope tool uses that same
// server and that same 32-character key, so two keys bought on the same afternoon
// are the same shape and the receipt is the only thing that tells them apart.
//
// So the trigger is the refusal itself rather than a list of files, and a file
// earns this rule only by naming the failure. The front page and the README
// mention keys in order to promise the CLI needs none, and a page that does not
// describe a 403 owes no remedy for one — the two questions are asked of two
// different readers, and scoring a file against both makes the wrong files look
// broken while hiding the one that is. English and Danish, because the sentence
// is a sentence and a rule that only knew the English one would have been green
// on half the site.
const WRONG_PRODUCT_REFUSAL =
  /(?:licence key|license key|licensn[øo]gle|key|nøgle|nøglen)[^.]*?(?:different|another)[^.]*?product[^.]*?(?:refused|refuses|afvises|avvises)|(?:et andet produkt|et andet)[^.]*?afvises/i;

check('a file that says a key is refused for another product says which product this one is', () => {
  // The same five parts of the call the model rule asks for, because the answer
  // is the same answer: the address and the product value are the envelope, the
  // two field names are the letter, and a POST missing any one of them activates
  // nothing and says nothing about why.
  const envelope = [
    [pro.licence_api, 'licence API address'],
    ['activate', 'call that activates'],
    ['license_key', '`license_key` field'],
    ['device_id', '`device_id` field'],
    [pro.product_key, 'product key'],
  ];

  let named = 0;
  for (const file of claimed) {
    // The buy button carries the product key in an attribute no reader sees.
    const text = readFileSync(file, 'utf8').replace(/ data-product="[^"]*"/g, '');
    if (!WRONG_PRODUCT_REFUSAL.test(text)) continue;
    named += 1;
    for (const [needle, what] of envelope) {
      assert(text.includes(needle),
        `${label(file)} tells a reader that a key bought for another product is refused, but states no ${what} ("${needle}"); a 403 is the one licence failure a reader cannot fix alone, and this site already answers it in llms.txt — just not on the page the reader is on`);
    }
  }

  assert(named >= 4,
    `only ${named} files name the failure, which is fewer than the four that were measured; the rule has stopped covering the files it was written for`);
});

// The rule above was written for one failure, and its own note ended by naming
// the three it does not cover. Measured by tools/measure_t119.py: the support
// page describes four licence failures, and three of them are answered in the
// same block that names them — a wrong product gets the product value, a full
// set of machines gets "deactivate one", a server having a bad afternoon gets
// the seven days. **The fourth — a key that was cancelled or ran out of time —
// was named on both support pages and answered nowhere, not even three sections
// away.** The site diagnosed it and stopped, in the same sentence as a failure
// it treats completely.
//
// That is a purchase-flow error, not a documentation gap. A subscriber whose
// term ran out has paid for this product and holds a key the server refuses;
// nothing on the site tells them that the way back is to buy again, and the
// reader has no way to tell that from a key they never bought.
//
// So the question generalises from the failure to the *block*. A block that
// names a licence failure must say what to do about it, and what to do differs
// per failure: the envelope for a wrong product, a new purchase for a dead
// key, a freed slot for a full set, the days already paid for when the server
// is down. The block is the unit because a reader standing in a troubleshooting
// list does not scroll to the buying section — and a file-level question would
// be answered by the support page's own button, which is three sections up.
//
// Neither needle is a list of files, and neither is a list of pages: the trigger
// is the sentence that names the failure, read off whatever the site publishes,
// in both languages. The floor per failure is what was measured when the rule
// was written, so deleting the sentences cannot make the rule go quiet.
const LICENCE_FAILURES = [
  {
    code: 'WRONG',
    what: 'a key bought for another product (403)',
    needle: new RegExp(
      `(?:licence key|license key|licensn[øo]gle|key|n[øo]gle|nøglen)[^.\\n]{0,160}?` +
      `(?:different|another)[^.\\n]{0,160}?` +
      `(?:product|one of them|af dem)?[^.\\n]{0,160}?` +
      `(?:refused|refuses|afvises|avvises)|(?:et andet produkt|et andet)[^.\\n]{0,160}?afvises`,
      'i'),
    remedy: [[
      'names the product, or the receipt that does',
      new RegExp(`${pro.product_key}|#what-the-app-sends|#hvad-appen-sender|receipt|kvittering`, 'i'),
    ]],
    floor: 4,
  },
  {
    code: 'DEAD',
    what: 'a key that was cancelled or ran out of time (403)',
    // A key, in either order: a guide that says "no more hiding cancelled orders
    // in Excel filters" is about a spreadsheet, not a licence. The wider
    // population this rule reads — every claimed file, not the nine the measure
    // looked at — found that on the first run.
    needle: new RegExp(
      `(?:key|licens|n[øo]gle)[^.\\n]{0,160}?` +
      `(?:cancelled|canceled|revoked|expired|run out of time|annulleret|udl[øo]bet|udl[øo]ber)` +
      `|(?:cancelled|canceled|revoked|expired|annulleret|udl[øo]bet|udl[øo]ber)` +
      `[^.\\n]{0,160}?(?:key|licens|n[øo]gle)`,
      'i'),
    remedy: [
      [
        'says the way back is a new purchase',
        new RegExp(
          `(?:buy(?:ing|s)? (?:it |again|a new )|a new purchase|new key|re-?purchase` +
          `|k[øo]b(?:e)? (?:igen|den igen|ny)|nyt k[øo]b|ny n[øo]gle|genk[øo]b)`,
          'i'),
      ],
      [
        'and gives a door to the button',
        /#buying-pro|#kob-pro|buy\.stripe\.com|support\/#buying|support\/#kob/i,
      ],
    ],
    floor: 2,
  },
  {
    code: 'SLOTS',
    what: 'all three machines already in use (409)',
    needle: new RegExp(
      `(?:(?:licence|license|licens|machine|device|slot|maskin|enhed)[^.\\n]{0,160}?` +
      `(?:already in use|bruger allerede))` +
      `|(?:already uses a licen[cs]e|all three slots|tre pladser|device limit|enhedsgr[æa]nse)`,
      'i'),
    remedy: [['says how a slot is freed', /deactivate|release the slot|free the slot|sl[øo]s en plads|deaktiv/i]],
    floor: 2,
  },
  {
    code: 'SERVER',
    what: 'the licence server is briefly unavailable (503)',
    needle: new RegExp(
      `(?:licence server|license server|licensserver|serveren|server)[^.\\n]{0,160}?` +
      `(?:down|unreachable|unavailable|utilg[æa]ngelig|nede|bad afternoon|dårlig|503)` +
      `|(?:licence server|license server|licensserver)[^.\\n]{0,160}?503`,
      'i'),
    // The two languages promise the same thing in different words; a needle that
    // knew only one of them would measure the translation instead of the answer.
    remedy: [[
      'says what the reader keeps while the server is down',
      /(?:seven days|7 days|syv dage|free tier|gratisniveau|gratisn[iı]v|cached|cache|stays in the free|forbliver i det gratis|keeps the features|beholder de funktioner)/i,
    ]],
    floor: 4,
  },
];

const BLOCK_TAG = /<\/(?:p|li|h[1-6]|td|div)>|^\s*[-*]\s+/gim;
const TOC_BLOCK = /<aside class="toc-side"[\s\S]*?<\/aside>/gi;
const HEADING_BLOCK = /^\s*<h[1-6][\s>]/i;

/** The blocks a reader scrolls past: a paragraph, a list item, a heading with
 *  the text under it. A table of contents is a list of labels rather than
 *  statements, so it is not one of them. */
function readerBlocks(text) {
  const parts = text.replace(TOC_BLOCK, ' ').split(BLOCK_TAG).filter((b) => b.trim());
  const folded = [];
  let heading = '';
  for (const part of parts) {
    if (HEADING_BLOCK.test(part)) {
      heading = part;
      continue;
    }
    folded.push(heading + part);
    heading = '';
  }
  if (heading) folded.push(heading);
  return folded;
}

check('a block that names a licence failure says what to do about it', () => {
  const counts = new Map(LICENCE_FAILURES.map((f) => [f.code, 0]));

  for (const file of claimed) {
    const text = readFileSync(file, 'utf8');
    for (const block of readerBlocks(text)) {
      for (const failure of LICENCE_FAILURES) {
        const sentence = failure.needle.exec(block);
        if (!sentence) continue;
        counts.set(failure.code, counts.get(failure.code) + 1);
        for (const [what, remedy] of failure.remedy) {
          assert(remedy.test(block),
            `${label(file)} tells a reader about ${failure.what}, but in the same breath does not say ${what}; ` +
            `a reader standing in the troubleshooting list does not scroll to the buying section, and the server has already said what is wrong — what is missing is what to do about it`);
        }
      }
    }
  }

  for (const failure of LICENCE_FAILURES) {
    const seen = counts.get(failure.code);
    assert(seen >= failure.floor,
      `only ${seen} block(s) name ${failure.what}, which is fewer than the ${failure.floor} measured when this rule was written; ` +
      `the rule has stopped covering the failures it was written for`);
  }
});

// Ten iterations of YAML work — T75 through T92 — each of them measured against
// PyYAML and each of them merged, and `docs/cli.md` still told every reader that
// anchors, aliases and multi-line strings are not supported. The sentence was
// written when the reader was three parsers old and nobody had bound prose to
// the parser the way the price is bound to Stripe: a claim that is only true
// when nothing changes.
//
// The rule asks the engine, not the document. Each shape is read through the
// committed `run()`, and only a shape the engine really reads may not be denied
// anywhere in the public prose — so adding support for a shape cannot leave a
// sentence behind that says the opposite, and a sentence that denies a shape
// nobody implemented is still allowed to exist.
const engine = createRequire(import.meta.url)('../src/engine.js');

/**
 * One shape, and the two ways a sentence can deny it.
 *
 * A denial has to sit next to the name it denies: "not anchors", "Not supported:
 * anchors", "anchors are not supported". A bare "no" is left out because "no
 * network calls" and "no dependencies" are true of every shape. An `unless` is
 * a named exemption with a reason, like the one on the rule about the paid
 * product above: adding a shape is a visible decision and not a gap in a count.
 */
const YAML_SHAPES = [
  {
    name: 'anchors and aliases',
    yaml: 'defaults: &d\n  retries: 3\ncopy: *d\n',
    words: 'anchors?\\b|\\balias(?:es)?\\b',
  },
  {
    name: 'the << merge key',
    yaml: 'base: &b\n  a: 1\nchild:\n  <<: *b\n  b: 2\n',
    words: '<<',
  },
  {
    name: 'block scalars',
    yaml: 'v: |\n  a\n  b\n',
    words: 'block scalars?\\b|multi-?line (?:string|value)',
  },
  {
    name: 'flow collections',
    yaml: 'v: {a: 1, b: [2, 3]}\n',
    words: 'flow (?:collection|mapping|sequence|node)',
    unless: /escapes? invalid|hand-building/,
  },
  {
    name: 'nesting at any depth',
    yaml: 'a:\n  b:\n    c:\n      - 1\n      - 2\n',
    words: 'deeply nested|nesting|nested mappings|at any depth',
  },
  {
    name: 'tags on values',
    yaml: 'a: !!str 7\n',
    words: 'tags?\\b',
    // A tag on a key is kept whole and says so; that is a true statement about
    // a different thing than a tag on a value, and an unknown tag is kept too.
    unless: /in a (?:key|field name)|resolve[s]? tags?\b|tag prefix/i,
  },
];

const SUPPORT_DENIAL = /\b(?:not supported|unsupported|no support for|(?:does|do|does not|do not)\\s+support)\\b/i;

check('no page denies a YAML shape the engine reads', () => {
  const readable = YAML_SHAPES.filter((shape) => {
    try {
      const out = engine.run(shape.yaml, 'yaml', [], 'json');
      return Array.isArray(out.data) && out.data.length > 0;
    } catch {
      return false;
    }
  });
  assert(readable.length > 0, 'no YAML shape at all could be read, so this rule would pass by saying nothing');

  for (const file of claimed) {
    const text = readFileSync(file, 'utf8');
    // A sentence ends at a full stop, a newline or a closing block tag: a
    // cheat-sheet page is one long line of markup, and without the last of
    // those the whole section reads as one sentence and any denial anywhere in
    // it condemns every shape on the page.
    for (const sentence of text.split(/(?<=[.!?])\n?|(?=<\/(?:p|li|h2|h3|dd|td)>)/)) {
      for (const shape of readable) {
        const names = new RegExp(shape.words, 'i');
        if (!names.test(sentence)) continue;
        if (shape.unless?.test(sentence)) continue;
        // A negation right in front of the name ("not anchors", "Not supported:
        // multi-line strings") and a support denial behind it ("anchors are not
        // supported") are the two wordings a writer actually reaches for.
        const before = new RegExp(`\\b(?:not|never|without|un)\\s+(?:supported:?\\s*)?(?:\\w+\\s+)?(?:${shape.words})`, 'i');
        const after = new RegExp(`(?:${shape.words})[\\w\\s,'\u2019/&-]{0,40}?\\bnot\\s+(?:supported|read|handled|parsed|implemented|resolved|understood)\\b`, 'i');
        if (before.test(sentence) || after.test(sentence)) {
          fail(file, `denies ${shape.name} with "${sentence.trim().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)}", which the engine reads`);
        }
      }
    }
  }
});

check('the tools that name the site take the address from the contract', () => {
  // The other half of the measurement above: pointing all five checkers and the
  // generator at a domain that does not exist was equally invisible, because the
  // rules read the rendered pages, not the code that fetches and writes them.
  // `check_deploy_freshness.py` is the sharp one — it decides whether the site is
  // deployed, so a wrong address there reports a verdict about a site nobody
  // serves, and does it every run without saying so. In make_og.py the address
  // is drawn into a PNG, which no text rule can read at all.
  const locked = String(contract.site_url ?? '');
  for (const file of SITE_TOOLS) {
    const path = join(root, file);
    const source = readFileSync(path, 'utf8');
    assert(!source.includes(locked),
      `${label(path)} writes the site address ${locked} out in full; take it from tools/product-contract.json, so the address has one source and not two`);
    assert(/product-contract\.json/.test(source),
      `${label(path)} must read tools/product-contract.json, or deleting the address above leaves no source at all`);
  }
});

check('every address the product hands a user is absolute', () => {
  // Measured 2026-09-27, on the packed tarball of this repository, before this
  // rule. `transmute people.csv` — the default path, and the first command the
  // README shows — ended in `Docs: docs/cli.md`, and the tarball is five files
  // with no docs directory among them. Every user who installed the CLI was
  // handed a path to a file that was not on their machine, and a relative path
  // resolves against the directory they happened to be standing in, so it never
  // did. The same link in the README works on GitHub and 404s on npmjs.com,
  // which renders that README against the package URL rather than the tree.
  //
  // The address is derived from the `repository` field the package already
  // carries, so there is no second constant to keep in step: `cli.repository` is
  // locked above and read by its own rules, and a rule here checks that the
  // surfaces state the address that field derives.
  const repo = String(contract.cli?.repository ?? '').replace(/\/+$/, '');
  assert(/^https:\/\/github\.com\/[^\s/]+\/[^\s/]+$/.test(repo),
    `contract.cli.repository is ${JSON.stringify(contract.cli?.repository)}, which is not a bare https GitHub repository`);
  const docs = `${repo}/blob/main/docs/cli.md`;

  // A markdown link with a relative target is the exact shape of the npm 404:
  // correct in a clone, dead everywhere the README is actually read. Prose that
  // merely names the file is left alone — a contributor in a cloned tree can
  // find docs/cli.md, and that sentence is telling them so.
  for (const [, , target] of readFileSync(join(root, 'README.md'), 'utf8')
    .matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
    assert(/^(?:https?:|#|mailto:)/.test(target),
      `README.md links to the relative path ${target}, which resolves against the directory the reader is in — npmjs.com renders this README and that link 404s; use ${docs}`);
  }

  // The CLI is shipped code, so it may not restate the address either: it derives
  // it, and the derivation has to survive someone deleting the source it reads.
  // The shape is matched rather than the word, because a comment that explains
  // the derivation mentions `repository` too — and that satisfied a substring
  // test while the binding it described had been deleted.
  const cli = readFileSync(join(root, 'src', 'cli.js'), 'utf8');
  const binds = new RegExp(`const\\s*\\{[^}]*\\brepository\\b[^}]*\\}\\s*=\\s*require\\('\\.\\./package\\.json'\\)`);
  assert(binds.test(cli),
    'src/cli.js must bind `repository` from package.json, or deleting that field leaves no source for the docs address at all');
  assert(!cli.includes(docs),
    `src/cli.js writes the docs address ${docs} out in full; derive it from the repository field in package.json, so the address has one source and not two`);
  // And the derivation has to produce the address the other surfaces state, or
  // the two halves drift apart without either one noticing.
  assert(docs.endsWith('/docs/cli.md') && new RegExp(`DOCS_URL\\s*=[^;]*repository`).test(cli),
    `src/cli.js must derive the docs address from package.json's repository field, which gives ${docs}`);
  // Deriving it is not the same as printing it. A footer that went back to the
  // bare path while the derivation sat unused above it kept every one of these
  // assertions true and reintroduced the exact bug this rule was written for, so
  // the line the user reads has to be built from the derived value itself.
  const footer = cli.match(/console\.log\((.*Docs:.*)\);/);
  assert(footer && /\$\{DOCS_URL\}/.test(footer[1]),
    `the preview footer in src/cli.js must print the derived address as \`Docs: \${DOCS_URL}\`, so the path a user follows is the one that exists; use ${docs}`);
  assert(!/href="docs\/cli\.md"/.test(cli), 'src/cli.js links the relative path docs/cli.md, which is dead for anyone outside a clone');

  // The browser cheat sheet already linked the one address that works, and it is
  // held to it here so the three surfaces cannot disagree.
  const cheatsheet = join(root, 'site', 'cheatsheet', 'index.html');
  if (existsSync(cheatsheet)) {
    const source = readFileSync(cheatsheet, 'utf8');
    assert(source.includes(docs),
      `site/cheatsheet/index.html does not link the full reference at ${docs}`);
    assert(!/href="docs\/cli\.md"/.test(source),
      'site/cheatsheet/index.html links the relative path docs/cli.md, which is dead on the site; use the absolute address');
  }
});

check('the paid product is named the way the contract locks it', () => {
  // product_name was in the contract of record and no rule could contradict it, so
  // a page was free to invent "Transmute Desktop Premium" and sell a tier that
  // does not exist. Only a capitalised word after the product is a tier claim;
  // "Transmute Desktop is the paid app" is prose, not a second product.
  const locked = pro.product_name;
  for (const file of claimed) {
    for (const [, raw] of readFileSync(file, 'utf8').matchAll(/Transmute Desktop\s+([A-Z][\w.+-]*)/g)) {
      const tier = raw.replace(/[.,:;!?]+$/, '');
      assert(locked.endsWith(` ${tier}`),
        `${label(file)} calls the paid product "Transmute Desktop ${tier}", but the contract locks it as "${locked}"`);
    }
  }
});

check('every claim in the contract is one a rule can contradict', () => {
  // A claim nothing reads is a claim nothing can catch, and this file had three of
  // them. So the contract may not grow a key that no rule below is able to
  // contradict: add it to LOCKED (Mads' Stripe contract) with a rule that reads
  // it, or derive it from committed code under `cli`.

  // desktop_release has its own rule, which refuses a key it does not know.
  const containers = new Set(['cli', 'desktop_pro', 'desktop_release']);
  const read = new Set([
    ...Object.keys(LOCKED),
    'free_tier_transformations_per_launch',
    'source_repository_private',
  ]);
  for (const [key, value] of Object.entries(contract)) {
    if (containers.has(key)) {
      assert(value && typeof value === 'object' && !Array.isArray(value), `contract.${key} must be an object of claims`);
      continue;
    }
    if (key === '$comment' || key === 'allowed_desktop_link_targets') {
      continue;
    }
    assert(read.has(key), `contract.${key} is a claim no rule can contradict: add it to LOCKED with a rule that reads it, or derive it from committed code under cli`);
  }
  for (const key of Object.keys(pro)) {
    assert(read.has(key), `contract.desktop_pro.${key} is a claim no rule can contradict: add it to LOCKED with a rule that reads it, or derive it from committed code under cli`);
  }
});

check('only a version that describes the code and sits on the default branch can be published', () => {
  // Three of these were measured missing on 2026-09-26: the release script
  // tagged a feature branch, `npm run release -- <committed version>` died in an
  // npm error, and nothing asked whether the version still described src/ — which
  // is how 39 commits of fixes reached no user behind 0.2.1. See
  // tools/release_guard.mjs and test/release.test.mjs.
  const script = readFileSync(join(root, 'scripts', 'release.mjs'), 'utf8');
  assert(script.includes('inspectRelease'), 'scripts/release.mjs no longer asks tools/release_guard.mjs whether the release may happen, so the three guards are gone');

  const publish = readFileSync(join(root, '.github', 'workflows', 'publish.yml'), 'utf8');
  assert(/merge-base --is-ancestor/.test(publish), 'publish.yml publishes any v* tag whose number matches package.json, so a tag on an unmerged branch reaches npm and cannot be taken back');
  assert(/fetch-depth:\s*0/.test(publish), 'publish.yml checks out a shallow clone, which cannot answer whether the tagged commit is on the default branch');

  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert(readme.includes('npm run check:release'), 'README.md no longer mentions npm run check:release, so the drift report has no documented place in the checklist');
});

check('the Danish support page says what the English one says', () => {
  const en = readFileSync(join(root, 'site', 'support', 'index.html'), 'utf8');
  const da = readFileSync(join(root, 'site', 'da', 'support', 'index.html'), 'utf8');
  const sections = text => [...text.matchAll(/<h[23] id="([^"]+)"/g)].map(m => m[1].length);
  const stripe = text => [...new Set([...text.matchAll(/https:\/\/(?:buy|donate)\.stripe\.com\/[A-Za-z0-9]+/g)].map(m => m[0]))].sort();
  assert(sections(da).length === sections(en).length,
    `the Danish support page has ${sections(da).length} sections, the English one has ${sections(en).length}: a section must be translated, not dropped`);
  assert(stripe(da).join() === stripe(en).join(),
    `the Danish support page links ${stripe(da).join(', ')}, the English one links ${stripe(en).join(', ')}: both languages must sell and donate through the same links`);
  const machines = text => [...new Set([...text.matchAll(new RegExp(`\\b(?:${COUNT}|\\d+)\\s+(?:machines|maskiner)`, 'gi'))]
    .map(m => NUMBER_WORDS[m[0].split(/\s+/)[0].toLowerCase()] ?? Number(m[0].split(/\s+/)[0])))].sort();
  assert(machines(da).join() === machines(en).join() && machines(en).length > 0,
    `the Danish support page quotes the machine limit as ${machines(da).join(', ') || '(never)'}, the English one as ${machines(en).join(', ') || '(never)'}: both must state the same limit`);
  const words = text => text.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  assert(words(da) >= Math.round(words(en) * 0.6),
    `the Danish support page has ${words(da)} words against ${words(en)} in the English one, so it reads as a stub rather than a translation`);
  for (const page of [['site/support/index.html', en], ['site/da/support/index.html', da]]) {
    assert(page[1].includes(`<link rel="alternate" hreflang="${page[1] === da ? 'en' : 'da'}"`), `${page[0]} has no hreflang link to its translated counterpart`);
  }
});

check('the privacy pages say where the fonts come from, and the stylesheet proves it', () => {
  // The measurement that wrote this rule, on this repository on 2026-09-27:
  // both privacy pages told the reader that the IBM Plex typefaces are loaded
  // from Google Fonts, so that Google sees every visit. They are not. site/style.css
  // declares all three @font-face blocks with a local `url(/fonts/…woff2)`, the
  // three files sit in site/fonts/, and not one page or stylesheet in the site
  // mentions a font host. So the page was not merely stale, it was describing a
  // third party that never receives a byte — and a privacy page that is wrong
  // about what leaves your browser is worse than one that says nothing.
  //
  // The rule is a rule and not a comment: it reads the committed stylesheet, so
  // the day someone puts Google Fonts back, this fails and the page text has to
  // be rewritten in the same commit rather than left to contradict it.
  const THIRD_PARTY_FONTS = /fonts\.(?:googleapis|gstatic)\.com|@import\s+url\(\s*['"]?https?:/i;
  const css = readFileSync(join(root, 'site', 'style.css'), 'utf8');
  assert(!THIRD_PARTY_FONTS.test(css),
    'site/style.css loads fonts from a third-party host, so the privacy pages must say so again');

  const pages = ['site/privacy/index.html', 'site/da/privacy/index.html'];
  for (const path of pages) {
    const text = readFileSync(join(root, path), 'utf8');
    const section = text.match(/<h2 id="(?:fonts|skrifttyper)">[\s\S]*?<\/p>/i);
    assert(section, `${path} has no fonts section, so the claim this rule checks is not on the page`);
    assert(!THIRD_PARTY_FONTS.test(section[0]),
      `${path} says the fonts come from a third-party host, but no host is named in site/style.css`);
    assert(/served from this site|serveres fra dette site/.test(section[0]),
      `${path} does not say the fonts are served from this site`);
  }

  // Every font the stylesheet promises is a file in the repository, so "served
  // from this site" is a statement about something that exists and not a promise.
  const faces = [...css.matchAll(/@font-face\s*\{[\s\S]*?\}/g)];
  assert(faces.length > 0, 'site/style.css declares no @font-face, so the privacy pages promise fonts that no rule supplies');
  for (const face of faces) {
    const source = face[0].match(/url\(([^)]+)\)/);
    assert(source, 'an @font-face in site/style.css names no source file');
    const file = source[1].replace(/^['"]|['"]$/g, '').replace(/^\//, '');
    assert(existsSync(join(root, 'site', file)),
      `site/style.css points at ${file}, which is not in the repository: the privacy pages cannot promise a font the site does not ship`);
  }
});

// A desktop build is published here under desktop-v<version>. publish.yml and
// homebrew-bump.yml act on tags, so a wider pattern ("*", "**v*") or a trigger on
// releases would send a desktop tag to npm or Homebrew.
check('a desktop-v tag starts no workflow', () => {
  const workflows = join(root, '.github', 'workflows');
  for (const name of readdirSync(workflows).filter(entry => /\.ya?ml$/.test(entry))) {
    const source = readFileSync(join(workflows, name), 'utf8').replace(/^\s*#.*\n/gm, '');
    const on = /^on:\n((?:[ \t].*\n|\n)+)/m.exec(source)?.[1];
    assert(on, `${name} does not write its triggers as an "on:" block, so this check cannot read whether a desktop-v tag starts it`);
    assert(!/^ {2}(?:release|create):/m.test(on), `${name} runs when any tag or release is created, a desktop-v one included`);
    const push = /^ {2}push:.*\n((?: {4}.*\n|\n)*)/m.exec(on);
    if (!push) continue;
    assert(/^ {4}(?:branches|tags):/m.test(push[1]), `${name} runs on every push, tags included; name its branches or tags`);
    const tags = /^ {4}tags:[ \t]*(.*)\n((?: {6}.*\n)*)/m.exec(push[1]);
    if (!tags) continue;
    const patterns = `${tags[1]}\n${tags[2]}`.match(/[^\s"',[\]]+/g)?.filter(word => word !== '-') ?? [];
    assert(patterns.length > 0 && patterns.every(pattern => pattern.startsWith('v')),
      `${name} runs on the tags ${patterns.join(', ')}; only patterns that start with v are sure to leave a desktop-v tag alone`);
  }
});

check('the desktop app is not built or published from this repository', () => {
  for (const path of ['desktop', 'src-tauri', 'Cargo.toml', 'Cargo.lock', 'tauri.conf.json']) {
    assert(!existsSync(join(root, path)), `${path} is back in the public repository; the desktop app is built from the private repository`);
  }
  const published = ['src', 'README.md', 'LICENSE'];
  assert(statSync(join(root, 'src')).isDirectory(), 'src/ must ship with the npm package');
  const files = packageJson.files ?? [];
  for (const entry of files) {
    const candidate = join(root, entry.replace(/\/$/, ''));
    assert(existsSync(candidate), `package.json lists ${entry} in files, but it does not exist`);
  }
  for (const entry of files) {
    assert(!entry.includes('desktop') && !entry.includes('tauri'), `package.json would ship ${entry}; paid code does not belong in the public package`);
  }
  assert(published.includes('src'), 'the CLI is the published package');
});

check('no committed file is one the repository ignores', () => {
  // The measurement that wrote this rule, on this repository on 2026-09-27
  // before it existed: seven tools/__pycache__/*.cpython-314.pyc files had been
  // committed on 8/9, a month before .gitignore learned to ignore __pycache__/.
  // A .gitignore rule only governs files git is not already tracking, so adding
  // it changed nothing for them and they stayed. Nothing can load them — the
  // magic number in all seven is 3627 (CPython 3.14), while the interpreter this
  // repository installs is 3571 (3.13) — and four of the seven are two days
  // older than the .py file they were compiled from, so they are not even a
  // stale copy of the code next to them.
  const committed = committedAndIgnored();
  if (committed !== null) {
    assert(
      committed.length === 0,
      `${committed.length} file(s) are committed although .gitignore excludes them: ${committed.join(', ')}. ` +
        'gitignore does not untrack a file that is already in the index, and an unreadable build artefact that follows every diff of its directory is worse than no file — run `git rm --cached` on them.',
    );
  }
  const gitignore = existsSync(join(root, '.gitignore')) ? readFileSync(join(root, '.gitignore'), 'utf8') : null;
  assert(gitignore !== null, '.gitignore is missing, so build output and Python bytecode can be committed by the next `git add -A`');
  assert(
    /^__pycache__\/$/m.test(gitignore),
    '.gitignore does not ignore __pycache__/, so every run of the Python site tools leaves bytecode behind that the next `git add -A` can pick up',
  );
});

check('no file of the site is one the repository ignores', () => {
  // `desktop/` in .gitignore was meant for the private app's folder and also
  // matched site/desktop/ and site/da/desktop/. Every check was green on the
  // machine that had the pages, and `git status` said nothing about them.
  const ignored = ignoredSiteFiles();
  if (ignored !== null) {
    assert(
      ignored.length === 0,
      `${ignored.length} file(s) under site/ are ignored by .gitignore and will be missing from every clone: ${ignored.join(', ')}. ` +
        'Anchor the rule to the repository root with a leading slash, and commit the files.',
    );
  }
});

check('the checked-in lockfile is present, honest and reproducible', () => {
  const lockPath = join(root, 'package-lock.json');
  assert(existsSync(lockPath), 'package-lock.json is not committed, so CI cannot install reproducibly');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  assert(lock.name === packageJson.name, `lockfile is for ${lock.name}, package.json is ${packageJson.name}`);
  assert(lock.version === packageJson.version, `lockfile pins ${lock.version}, package.json is ${packageJson.version}. Run npm install --package-lock-only and commit it.`);
  assert(lock.lockfileVersion === 3, `lockfileVersion is ${lock.lockfileVersion}; npm ci here needs 3`);
  const rootEntry = lock.packages?.[''] ?? {};
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const names = Object.keys(rootEntry[field] ?? packageJson[field] ?? {});
    assert(names.length === 0, `package.json declares ${field} (${names.join(', ')}); README advertises zero dependencies, and a published dependency is a supply-chain promise`);
  }
  const resolved = Object.keys(lock.packages ?? {}).filter(path => path !== '');
  assert(resolved.length === 0, `lockfile resolves ${resolved.length} package(s); README advertises zero dependencies`);
  const workflows = join(root, '.github', 'workflows');
  for (const entry of readdirSync(workflows, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) {
      continue;
    }
    const source = readFileSync(join(workflows, entry.name), 'utf8');
    for (const [, command] of source.matchAll(/^\s*(?:-\s*run:\s*|run\s*\|\s*)?(npm (?:install|i)\b.*)$/gm)) {
      assert(!/npm (?:install|i)\b/.test(command), `${entry.name} runs "${command.trim()}"; install from the committed lockfile with npm ci so CI and npm see the same tree`);
    }
  }
});

check('the declared runtime is the runtime CI actually tests', () => {
  // Node's even majors are LTS lines and odd majors are non-LTS, so an odd
  // major is end-of-life within months of release. A release must never be
  // gated or published from one. The floor is Node 22 because Node 20 left
  // support in April 2026; raise it here and in the docs together.
  const floor = 22;
  const engines = String(packageJson.engines?.node ?? '');
  const declared = engines.match(/^>=\s*(\d+)/);
  assert(declared, `engines.node is "${engines || '(unset)'}"; declare the supported floor as ">=${floor}" so the build server cannot silently pick a runtime nobody tests`);
  assert(Number(declared[1]) === floor, `engines.node allows Node ${declared[1]}, but the supported floor is ${floor} (Node 20 reached end of life in April 2026)`);

  const nvmrc = join(root, '.nvmrc');
  assert(existsSync(nvmrc), '.nvmrc is missing, so a build server picks the Node version at random');
  const pinned = readFileSync(nvmrc, 'utf8').trim();
  assert(/^\d+$/.test(pinned), `.nvmrc is "${pinned}"; pin one major, not a range or a comment`);

  const workflows = join(root, '.github', 'workflows');
  const sources = new Map();
  for (const entry of readdirSync(workflows, { withFileTypes: true })) {
    if (entry.isFile() && /\.ya?ml$/.test(entry.name)) {
      sources.set(entry.name, readFileSync(join(workflows, entry.name), 'utf8'));
    }
  }
  const ci = sources.get('ci.yml') ?? '';
  const matrix = ci.match(/node:\s*\[([\d,\s]+)\]/);
  assert(matrix, 'ci.yml has no "node: [...]" matrix, so the supported runtimes are not tested on every release');
  const tested = matrix[1].split(',').map(value => value.trim()).filter(Boolean);
  assert(tested.length > 0, 'ci.yml tests no Node version');
  for (const major of tested) {
    assert(Number(major) >= floor, `ci.yml tests Node ${major}, which is below the supported floor of ${floor} and end-of-life`);
    assert(Number(major) % 2 === 0, `ci.yml tests Node ${major}, an odd non-LTS major that is end-of-life within months of release; gate on LTS lines only`);
  }
  assert(tested.includes(String(floor)), `ci.yml tests ${tested.join(', ')} but not the declared floor ${floor}; engines promises a runtime nothing tests`);
  assert(tested.includes(pinned), `.nvmrc pins Node ${pinned}, which no ci.yml leg tests; a build server would run an untested runtime`);

  for (const [name, source] of sources) {
    for (const [, version] of source.matchAll(/node-version:\s*['"]?(\d+)\b/g)) {
      assert(tested.includes(version), `${name} pins node-version ${version}, which the ci.yml matrix (${tested.join(', ')}) does not test`);
    }
  }

  for (const file of claimed) {
    for (const [, claim] of readFileSync(file, 'utf8').matchAll(/Node\.?js?\s+(\d+)\s*(?:or (?:newer|higher)|eller nyere|\+)/gi)) {
      assert(Number(claim) === floor, `${label(file)} tells readers it needs Node ${claim} or newer, but the supported floor is ${floor}`);
    }
  }
});

check('no workflow pins an action major GitHub has deprecated', () => {
  // GitHub deprecates old action majors, then quietly runs them on a newer Node
  // runtime than they were written for, and the job fails with a warning
  // nobody reads. T10 therefore walks one major per commit so a breaking major
  // can be rolled back alone; raise each floor here in the same commit as the
  // bump it locks in, and never lower one.
  //
  // Raising a floor does not stop the workflows from drifting apart again:
  // site-gate.yml sat on checkout v7 while ci.yml and publish.yml were walked
  // through v5 and v6, so each was above the floor and no gate complained. The
  // check therefore also requires one major per action across all workflows.
  const floors = {
    'actions/checkout': 7,
    'actions/setup-node': 7,
    'actions/setup-python': 7,
  };
  const workflows = join(root, '.github', 'workflows');
  const seen = new Map();
  const pinnedIn = new Map();
  for (const entry of readdirSync(workflows, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) {
      continue;
    }
    const source = readFileSync(join(workflows, entry.name), 'utf8');
    for (const [, action, ref] of source.matchAll(/uses:\s*['"]?([\w.-]+\/[\w.-]+)@([\w.-]+)['"]?/g)) {
      if (!(action in floors)) {
        continue;
      }
      if (/^[0-9a-f]{40}$/.test(ref)) {
        continue;
      }
      const major = ref.match(/^v(\d+)$/);
      assert(major, `${entry.name} pins ${action}@${ref}; pin a major tag (v7) or a full commit SHA, not a branch or a range`);
      const pinned = Number(major[1]);
      assert(pinned >= floors[action], `${entry.name} pins ${action}@${ref}; GitHub has deprecated everything below v${floors[action]}`);
      if (!pinnedIn.has(action)) {
        pinnedIn.set(action, new Map());
      }
      pinnedIn.get(action).set(pinned, (pinnedIn.get(action).get(pinned) ?? new Set()).add(entry.name));
      seen.set(action, pinned);
    }
  }
  for (const [action, perMajor] of pinnedIn) {
    if (perMajor.size < 2) {
      continue;
    }
    const written = [...perMajor.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([major, names]) => `v${major} in ${[...names].sort().join(', ')}`)
      .join(' and ');
    assert(false, `workflows disagree on ${action}: ${written}. They run from the same runner with the same credentials, so a split pin means the checkout one workflow gets is not the checkout the other was reviewed against. Bump every workflow to one major in the same commit.`);
  }
  for (const [action, floor] of Object.entries(floors)) {
    assert(seen.has(action), `no workflow uses ${action}, so the v${floor} floor is asserted against nothing; remove the entry or pin the action`);
  }
});

check('every workflow runs on one pinned, non-deprecated runner image', () => {
  // ubuntu-latest is a floating label. GitHub moves it to Ubuntu 26.04 in a
  // rollout starting 19 October 2026 and finishing 19 November 2026
  // (actions/runner-images#14748), and the Ubuntu 22.04 images are already in
  // deprecation with brownouts scheduled from March 2027 (#14254). A workflow
  // on the floating label therefore changes operating system with no commit in
  // this repository and no rollback point, so every job pins its image here.
  const newest = 'ubuntu-26.04';

  // Playwright carries a hardcoded apt-package list per Ubuntu major in
  // packages/playwright-core/src/server/registry/nativeDeps.ts. Version
  // 1.60.0 lists 18.04, 20.04, 22.04 and 24.04 only. hostPlatform.ts maps
  // Ubuntu 26.04 to "ubuntu26.04-x64" with isOfficiallySupportedPlatform
  // false, and installDependenciesLinux then prints "Cannot install
  // dependencies for ubuntu26.04-x64" and returns without failing. So
  // TRANSMUTE_PLAYWRIGHT_DEPS=1 would quietly install nothing and the site
  // gate would run Chromium against unverified system libraries. A workflow
  // that installs Playwright must therefore stay on an image the locked
  // Playwright knows. Add a version's Ubuntu list only after that gate has
  // actually run green on the image.
  const playwrightUbuntu = {
    '1.60.0': ['20.04', '22.04', '24.04'],
  };

  const requirements = readFileSync(join(root, 'tools', 'site-requirements.txt'), 'utf8');
  const locked = requirements.match(/^playwright==([^\s\\]+)/m);
  assert(locked, 'tools/site-requirements.txt does not pin playwright, so the site gate has no known runner requirement');
  const supported = playwrightUbuntu[locked[1]];
  assert(supported, `playwright is pinned to ${locked[1]}, which has no entry in the ubuntu list this check knows. Verify the site gate on a newer image, then add ${locked[1]}'s supported Ubuntu versions here.`);

  const workflows = join(root, '.github', 'workflows');
  let jobs = 0;
  for (const entry of readdirSync(workflows, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) {
      continue;
    }
    const source = readFileSync(join(workflows, entry.name), 'utf8');
    const usesPlaywright = /\bcheck:site\b/.test(source);
    for (const [, image] of source.matchAll(/^[ \t]*runs-on:[ \t]*['"]?([\w.-]+)/gm)) {
      jobs += 1;
      const version = image.match(/^ubuntu-(\d+\.\d+)$/);
      assert(version, `${entry.name} runs on "${image}"; pin an explicit image (${newest}) so an image migration shows up as a commit instead of appearing overnight`);
      if (usesPlaywright) {
        assert(
          supported.includes(version[1]),
          `${entry.name} runs ${source.includes('check:site') ? 'the site gate' : 'Playwright'} on ${image}, but playwright ${locked[1]} has no dependency list for Ubuntu ${version[1]} — it would install no system libraries at all and fail later inside Chromium. Use one of ubuntu-${supported.join(', ubuntu-')}.`,
        );
      } else {
        assert(image === newest, `${entry.name} runs on ${image}; it does not install Playwright, so pin the newest image (${newest}) and move to a new one on purpose.`);
      }
    }
  }
  assert(jobs > 0, 'no workflow declares runs-on, so the runner pin is asserted against nothing');
});

check('no workflow inherits implicit dependency caching from setup-node', () => {
  // setup-node v5 started caching on its own as soon as package.json declared a
  // package manager, and v6 widened the trigger: either devEngines.packageManager
  // or the top-level packageManager field naming npm now switches caching on.
  // v6.5.0 and v7 answer it with the package-manager-cache input, and v7's own
  // README examples set it to false. So every step says it out loud rather than
  // relying on package.json staying silent: a `packageManager` field added to the
  // manifest later then changes nothing, and the opt-out cannot be lost in a
  // future pin bump the way an absent field can.
  const workflows = join(root, '.github', 'workflows');
  for (const entry of readdirSync(workflows, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) {
      continue;
    }
    const source = readFileSync(join(workflows, entry.name), 'utf8');
    const lines = source.split('\n');
    lines.forEach((line, index) => {
      if (!/uses:\s*['"]?actions\/setup-node@/.test(line)) {
        return;
      }
      const indent = line.length - line.trimStart().length;
      const nextStep = new RegExp(`^\\s{${indent}}-\\s`);
      const block = [line];
      for (let next = index + 1; next < lines.length && !nextStep.test(lines[next]); next += 1) {
        block.push(lines[next]);
      }
      const step = block.join('\n');
      const decided = /package-manager-cache:\s*(?:['"]?false['"]?|false)/.test(step) || /\bcache:\s*\S/.test(step);
      assert(
        decided,
        `${entry.name} uses actions/setup-node without saying what caching should do. Add "package-manager-cache: false" to its with: block, or an explicit "cache:" input, so a packageManager field added to package.json later cannot switch npm caching on silently.`,
      );
    });
  }

  const declared = [packageJson.packageManager, packageJson.devEngines?.packageManager].filter(Boolean);
  assert(
    declared.length === 0,
    `package.json declares package manager "${declared.join('", "')}"; actions/setup-node caches npm for it. Either drop the field, or review the cache keys the opt-out above is hiding.`,
  );
});

// T122 bound the reference's own commands to the suite: each documented command
// is read off the page and run, so a block that is not what the tool prints
// turns the gate red. The commands it could bind are the ones naming a file
// this repository ships, and the rest — `people.csv`, `customers.csv`,
// `orders.json` — were excluded with a comment in the test, because they are
// written for the reader's own data.
//
// The exclusion is the finding, and it is a reader's first minute with the tool.
// Measured 2026-09-29 with tools/measure_t123.py, three tables kept apart:
//
//   INPUT    54 documented commands name a file they read; 38 name a fixture
//            here and are bound by the suite, 16 name a file only the reader
//            has and were bound by nothing at all.
//   ANSWER   `Error: File not found:` — the tool's own answer — appeared in 0
//            of 28 public files.
//   PROMISE  the page claimed "every command on this page" is run by
//            test/cli.test.mjs, and named no exception.
//
// So the first command on the page, `npx @mahope/transmute people.csv --output
// json`, gave a reader on a fresh machine one line and exit 3, out of a page
// that writes out every other error verbatim. The exit-code table named "File
// missing" as a cause and never showed it.
//
// The first rule below asks the file the question, not the block: a document
// that names an input it does not ship has to show what the tool prints when
// that input is not there. The needle is the tool's own sentence and the file it
// names has to be one this repository does not have, so a page cannot satisfy
// this by pasting the answer for a fixture. The second rule asks the promise:
// coverage a document claims has to say what it skips, because the alternative
// is a claim that is only true by silence.
const DOCUMENTED_COMMAND = /^(?:transmute|npx @mahope\/transmute|node src\/cli\.js) /;
// The engine's refusal, transcribed from src/cli.js's missing-file branch. The
// conformance suite runs the example it belongs to, so the wording on the page
// is measured against the tool rather than trusted.
const MISSING_FILE = /^Error: File not found: (\S+)$/gm;
const COVERAGE_CLAIM = /every command on this page|all (?:of )?the (?:commands|examples)/i;
const NAMES_A_SKIP = /your own file|file you (?:have|bring)|the reader's own|file nobody has|not in this repository|cannot be run|not run by|no fixture|shipped fixture|only (?:the )?commands that/i;

check('a document that names an input it does not ship shows what the tool prints without it', () => {
  let asked = 0;
  for (const file of published()) {
    if (!/\.md$/.test(file) && !/\.txt$/.test(file)) continue;
    const name = label(file);
    const text = readFileSync(file, 'utf8');
    const shipped = new Set();
    let unshipped = 0;
    for (const block of text.matchAll(/```bash\n([\s\S]*?)```/g)) {
      for (const line of block[1].split('\n')) {
        if (!DOCUMENTED_COMMAND.test(line.trim())) continue;
        const positional = line.trim().replace(DOCUMENTED_COMMAND, '').split(/\s+/)[0] ?? '';
        if (!/\.(?:csv|tsv|json|jsonl|ndjson|ya?ml|xml|txt)$/i.test(positional)) continue;
        if (existsSync(join(root, positional.replace(/^["']|["']$/g, '')))) shipped.add(positional);
        else unshipped += 1;
      }
    }
    if (unshipped === 0) continue;
    asked += 1;
    // The answer has to name a file that is not here. A block that quotes the
    // tool's sentence for `test/fixtures/people.csv` is true and useless: the
    // reader's file is the one that is missing.
    const answers = [...text.matchAll(MISSING_FILE)]
      .map(match => match[1])
      .filter(file2 => !existsSync(join(root, file2)));
    assert(answers.length > 0,
      `${name} shows ${unshipped} command(s) reading a file this repository does not ship, and never shows what Transmute prints when that file is not there. The first command a reader runs is one of them, so write the answer out: run the command against a name that does not exist and paste the "Error: File not found:" line.`);
    void shipped;
  }
  assert(asked > 0,
    'no published file names an input it does not ship, so the rule above is asserted against nothing. If every example was repointed at a fixture here, delete this check and say so in the plan.');
});

check('a document that claims its examples are all run says which ones are not', () => {
  const HONESTY = /##\s*Keeping this page honest\b([\s\S]*)/g;
  for (const file of published()) {
    if (!/\.md$/.test(file)) continue;
    const name = label(file);
    const text = readFileSync(file, 'utf8');
    for (const section of text.matchAll(HONESTY)) {
      // Line wrapping first: the claim sits in a numbered list, and the page
      // wraps at 80 columns, so "every command on this" and "page" are two
      // lines. A needle that cannot see a wrapped phrase finds nothing, and
      // "found nothing" is what a measurement says when it is the needle that
      // is wrong.
      const sentences = section[1].replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) {
        if (!COVERAGE_CLAIM.test(sentence)) continue;
        assert(NAMES_A_SKIP.test(sentence),
          `${name} claims "${sentence.trim().slice(0, 90)}…" and names no exception. The suite cannot run the commands that read a file the reader brings, so say which ones it skips and what holds them still — a claim that is only true by silence is the one a reader finds out about first.`);
      }
    }
  }
});

for (const [file, messages] of failuresByFile) {
  for (const message of messages) {
    failures.push(`${label(file)}: ${message}`);
  }
}

for (const failure of failures) {
  console.error(`  ❌ ${failure}`);
}

console.log(`\n📊 ${checks} checks, ${claimed.length} files, ${failures.length} failed\n`);
process.exit(failures.length > 0 ? 1 : 0);
