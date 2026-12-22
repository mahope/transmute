# Transmute

[![CI](https://github.com/mahope/transmute/actions/workflows/ci.yml/badge.svg)](https://github.com/mahope/transmute/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/badge/install-npx%20%40mahope%2Ftransmute-CB3837)](https://github.com/mahope/transmute#install--run)

Cross-platform CLI data transformer — JSON, CSV, YAML, XML. Filter, sort, map, pick, omit, unique and convert between formats. Zero dependencies, runs anywhere Node.js runs (macOS, Windows, Linux).

**Transmute Desktop** is a separate, closed-source app for macOS and
Windows that runs the same engine with a visual pipeline builder. Its source is
not in this repository. Pro is a $19 one-time licence for up to
3 machines; [transmute.run/desktop](https://transmute.run/desktop/) has the
download, the price and whether it is on sale right now.
The CLI in this repository is free and unlimited, with no key and no limits.

## Install / run

```bash
npx @mahope/transmute people.csv --output json
```

`people.csv` is your file, so make one first — this is the one every example
below was written against:

```bash
cat > people.csv <<'CSV'
name,age,zip,active,city
Alice,30,0074,true,Aarhus
Bob,25,2100,false,Odense
Carla,41,8000,true,Aarhus
Daniel,25,2100,true,Odense
CSV
```

If the file is not there, Transmute says so and stops with exit 3:

```bash
npx @mahope/transmute data.csv --output json
```

```
Error: File not found: data.csv
```

Or clone and run locally:

```bash
git clone https://github.com/mahope/transmute.git
cd transmute
npm link        # makes `transmute` available globally
```

## Usage

```bash
transmute <file> [options]
cat <file> | transmute [options]
```

Options:

- `-f, --format <type>` — input format: json, csv, yaml, xml (auto-detected)
- `-p, --pipe <json>` — transformation pipeline as a JSON array
- `-o, --output <type>` — output format: json, csv, yaml, xml, table, sql (default: table)
- `--out <file>` — write the output to a file instead of stdout (needs `--output`)
- `--table <name>` — table name for SQL output (default `my_table`, needs `-o sql`)
- `--delimiter <d>` — CSV/TSV field delimiter: `,` `;` `tab` or `|` (detected
  from the header line when omitted, so Excel's Danish `;` export works)
- `-v, --version`, `-h, --help`

Each option is given once, and an option that cannot do its job is a usage
error rather than a silent no-op: `--out` needs `--output` (`--out out.json`
alone used to print a preview and write no file at all), `--table` needs
`--output sql`, and `--delimiter` needs a CSV input, since the CSV writer always
writes a comma.

CSV is read per RFC 4180: a quoted field may contain the delimiter, escaped
quotes and line breaks, and whitespace inside quotes is kept as data.

Exit codes: `0` success, `1` the transformation failed, `2` usage error, `3`
input error (missing or unparseable file). Errors go to stderr; stdout stays
empty on failure, so redirects never leave half-written files behind.

**Full reference: [the CLI reference in the repository](https://github.com/mahope/transmute/blob/main/docs/cli.md)** — every operation with a fixture
and its exact output, the coercion rules, and script examples. The examples
are executed by `npm test`, so the docs cannot drift from the code.

## Examples

```bash
# CSV → JSON with type coercion (numbers stay numbers)
transmute people.csv -o json

# Filter and sort in one pass
transmute people.csv --pipe '[{"op":"filter","expr":"item.age > 26"},{"op":"sort","by":"age","dir":"desc"}]' -o csv

# YAML → JSON from stdin
cat config.yaml | transmute --format yaml --output json

# JSON → XML
echo '{"a":1}' | transmute --output xml
```

## Pipeline operations

| Op | Example |
|----|---------|
| filter | `{"op":"filter","expr":"item.age > 18"}` |
| map | `{"op":"map","expr":"({...item, active: true})"}` |
| pick | `{"op":"pick","fields":["name","email"]}` |
| omit | `{"op":"omit","fields":["password"]}` |
| sort | `{"op":"sort","by":"name","dir":"asc"}` |
| unique | `{"op":"unique","by":"email"}` |
| group | `{"op":"group","by":"city"}` |
| add | `{"op":"add","fields":{"total":"item.price * item.qty"}}` |
| join | `{"op":"join","on":"id","keep":"left","with":[...]}` |
| rename | `{"op":"rename","mapping":{"qty":"quantity"}}` |
| flatten | `{"op":"flatten","field":"items"}` |
| head / tail / count | `{"op":"head","n":5}` · `{"op":"count"}` |

## Tests

```bash
npm test        # engine unit tests, real CLI runs, and CLI-vs-browser conformance
npm run check:site
```

`npm test` also asserts that the CLI engine and the browser engine on
transmute.run produce identical output for every documented example, and that
`docs/cli.md` still matches what the code does.

## Why Transmute?

- **Private by default** — everything runs locally, your data never touches a server
- **Zero dependencies** — one Node.js file, no install bloat
- **Pipelines** — chain filter → map → sort → convert in a single pass
- **Cross-platform** — macOS, Windows, Linux

## Releasing

`npm run release -- patch` (or `minor`/`major`, or an explicit `x.y.z`) bumps the
version, commits and pushes the tag. CI publishes to npm and creates the GitHub release.

The release refuses to run, with a message naming the reason, when the working
tree is dirty, when `HEAD` is not on the default branch, or when `package.json`'s
version no longer describes `src/` — the last one is what `npm run check:release`
reports, and a tag is never pushed for a version that does not describe the code
it ships. An explicit version that `package.json` already carries is tagged as it
is, so a hand-written bump does not have to be repeated.

Nothing here publishes, tags or releases by itself: the loop cannot run
`npm run release`, and a version tag only publishes from a commit on `main`.

## Publishing the site

transmute.run is a static site in `site/`, and nothing in this repository
publishes it by itself. `npm run deploy:site` is the one command that does:

```
git checkout main && git pull
CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… npm run deploy:site
```

It refuses, naming the reason, when `HEAD` is not the default branch, when the
working tree is dirty, or when the credentials are missing — a branch or a
laptop is not something to publish. Afterwards it runs `npm run check:deploy`,
which compares the live files against `main`; a 200 on its own proves nothing.

There is deliberately no deploy workflow. `npm test` fails if any workflow under
`.github/workflows/` can publish, under any trigger, so the site can only go out
when a person runs the command above.

## Putting Desktop on sale, or taking it off

`desktop_release` in `tools/product-contract.json` decides what the site says
about Transmute Desktop: the buy buttons, the download links and the advice on
opening an unsigned app are all written from it.

- `purchasable`: `true` shows the payment link and the downloads, `false` shows
  "Desktop is back in a few days" and the support address.
- `version`: the build the download links fetch, from `download_base` and
  `files`. The release tag is `desktop-v<version>`, because the plain `v…` tags
  belong to the npm package; a `desktop-v` tag starts no workflow here.
- `files`: the names the desktop build gives its files, `SHA256SUMS` included.
  `npm test` fails on any other name.
- `signed`: set `macos` or `windows` to `true` once that build is signed.

Change it, run `python3 tools/site_chrome.py` (Python 3.12 or newer) and commit
the pages it rewrites. `npm test` fails if the pages and the contract disagree,
or if a version before 0.2.1 is put on sale: those builds cannot activate a key.

To open the sale, first publish the files under `desktop-v<version>` in this
repository's releases, not marked as the latest release (that is the CLI's
place). Then change the one line `"purchasable": false,` to
`"purchasable": true,`, run the generator, commit and deploy the site.

## License

MIT (CLI and engine). Transmute Desktop Pro is sold separately via Stripe; its
licence is activated through the Mahope licence server at `mahope.tools`.

Like the project? [Support open source](https://donate.stripe.com/7sYeVcbn50wieFM8gDbMQ0c).

## Open source and Pro

The CLI in this repository is open source (MIT) and always free. Transmute
Desktop is a paid, closed-source app, built from a private repository: see
[transmute.run/desktop](https://transmute.run/desktop/) for the app and
[transmute.run/support](https://transmute.run/support/) for help with a key.
The seller is Mahope, CVR 39413892, Denmark:
[terms](https://transmute.run/terms/), [refunds](https://transmute.run/refund/).
