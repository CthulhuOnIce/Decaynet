# Decaynet for research agents and scripts

Decaynet can be filled by programs as well as people: a research agent that reads archives, a script
that turns a transcribed city directory into pages, a scheduled job that keeps pages up to date. This
guide is what such a program, or the person setting one up, needs to know.

The short version:

1. **Read the vocabulary** once: `GET /api/vocabulary` (what this site calls kinds, conditions, link
   types, facts, tags and banners).
2. **Write a page bundle**: JSON, one entry per page, with its article and every dated, cited fact,
   referring to everything **by name**. The format is [docs/bundles.md](bundles.md); the machine-readable
   schema is `GET /api/schema/bundle.json` ([docs/bundle.schema.json](bundle.schema.json)).
3. **Dry-run it**: `POST /api/import?dry_run=1`. Read the report; fix what it asks about.
4. **Import it**: `POST /api/import`. It can be undone as a whole.
5. **Run it again whenever you like**: what's already there is skipped.

The whole API is described in OpenAPI 3.1 at `GET /api/openapi.json` ([docs/openapi.json](openapi.json)),
with a readable reference in [docs/api.md](api.md).

Contents: [What it's for](#what-its-for) · [Setting up an agent](#setting-up-an-agent) ·
[Signing in](#signing-in) · [What the site calls things](#what-the-site-calls-things) ·
[Writing pages](#writing-pages) · [Not making duplicates](#not-making-duplicates) ·
[The loop](#the-loop) · [Keeping pages up to date](#keeping-pages-up-to-date) ·
[Marking agent work](#marking-agent-work) · [Limits](#limits) · [A brief to give an agent](#a-brief-to-give-an-agent) ·
[Example: Python](#example-python) · [Example: JavaScript](#example-javascript) · [Checklist for site admins](#checklist-for-site-admins)

---

## What it's for

| An agent can | With |
|---|---|
| Write whole pages: an article and everything known about the place, business, person or event | a page bundle (`POST /api/import`) |
| Add to pages that exist, without knowing their ids | matching by name, slug or Wikidata id |
| Record what changed and when: names, conditions (active → vacant → demolished), occupants, owners, addresses, shapes | dated facts in the bundle |
| Cite every claim | the bundle's `sources`, and `[cite:key]` in articles |
| Flag its work for people to check | the `researched-by-agent` banner, `confidence` |
| Read pages back, edit, and write them again | `GET /api/bundle` (the same format) |
| Find pages and places | `GET /api/search`, `/api/search/at`, `/api/snapshot`, `/api/entity/{id}` |

Everything an agent writes goes through the same rules as a person's: the database's row-level
security, the permission checks, the change log (every fact records who added it), private pages.

## Setting up an agent

1. **Make it an account** (sign up, or *Admin › Users*), e.g. `research-agent@yoursite.org`. A
   separate account keeps its work attributable: *Recent changes*, page histories and the list of
   imports show it.
2. **Give it a role** with the **bulk edit** (*Bulk map tools*) and **edit content** permissions
   (*Admin › Roles & permissions*). Nothing more is needed; it doesn't need to moderate.
3. Optionally, make what it creates **private** until a person has looked (`"private": true` on the
   import, or the site setting *new pages start private*).
4. Give it the site's address, the Supabase URL and the public **anon key** (both are public: they're
   in every page's JavaScript), and its email and password.

## Signing in

The API takes the browser's session cookie, or, for programs, **`Authorization: Bearer <access
token>`** on any `/api/*` request. The token comes from the site's Supabase auth:

```sh
curl -s -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON_KEY" -H "content-type: application/json" \
  -d '{"email": "research-agent@yoursite.org", "password": "…"}'
# → { "access_token": "eyJ…", "expires_in": 3600, "refresh_token": "…", … }
```

The token lasts an hour. Get a new one with the password again, or with the refresh token:
`POST $SUPABASE_URL/auth/v1/token?grant_type=refresh_token` with `{"refresh_token": "…"}`.

Reading needs no token (but sees only public pages); `/api/import` and `/api/crossing` need one.

## What the site calls things

Every site has its own vocabulary (an admin can change it), so don't guess: `GET /api/vocabulary`
returns, among others:

| Key | For | Example |
|---|---|---|
| `kinds` | a page's `kind` | `building`, `organization`, `person`, `street`, `space`, `event` |
| `conditions` | `conditions[].status` | `active`, `vacant`, `abandoned`, `demolished` |
| `link_types` | `links[].predicate`, with which kinds each joins | `occupies` (organization → building), `resides_at`, `located_on` |
| `facts` | `facts` keys, with value types | `floors` (number), `architect` (text), `website` (url) |
| `tags` | `tags`, with their facet and path | `movie-theater` (Business type › Entertainment › Movie theater) |
| `banners` | `banners` | `stub`, `unsourced`, `researched-by-agent` |
| `example` | a complete page bundle | |

Ids and labels both work (`"lived at"` is `resides_at`). Something the site doesn't have (an unknown
tag, condition, fact or link type) is **reported and skipped**, never invented: ask an admin to add it,
then import again.

## Writing pages

A page needs only a `name`; a new one also a `kind`. Then as much as is known, every fact with its
dates and source:

```json
{
  "sources": [{ "key": "polk-1925", "title": "Polk's Gary City Directory, 1925", "kind": "directory", "published": "1925" }],
  "pages": [{
    "name": "Palace Theater", "kind": "building", "from": "1925",
    "summary": "Movie palace on Broadway, opened in 1925 and closed in 1972.",
    "article": "The **Palace Theater** opened on [[broadway]] in 1925.[cite:polk-1925]\n\n## Decline\n\nIt closed in 1972.",
    "conditions": [{ "status": "active", "from": "1925", "until": "1972" }, { "status": "abandoned", "from": "1980s", "confidence": "approximate" }],
    "facts": { "floors": 3, "capacity": { "value": 2000, "source": "polk-1925" } },
    "addresses": [{ "raw": "791 Broadway", "from": "1925", "source": "polk-1925" }],
    "links": [{ "predicate": "located on", "target": "Broadway" }, { "predicate": "designed by", "target": "Rapp and Rapp", "target_kind": "organization" }],
    "tags": ["movie-theater"],
    "external_ids": { "wikidata": "Q00000000" },
    "banners": ["researched-by-agent"]
  }]
}
```

- **Dates** as people write them: `1926`, `1926-05`, `May 1926`, `1920s`, `19th century`, `c. 1926`
  (approximate). `"in": "1925"` is one year (a directory listing).
- **Links** name the other page; if it doesn't exist and its kind is known (from the link type, or
  `target_kind`), it's made. Put the other page in the same bundle to give it more than a name.
- **Articles** are markdown: `[[slug]]` links a page, `[cite:key]` cites a bundle source, `## Heading`
  builds the page's contents box, `{{banner|note}}` on its own line places a banner.
- **Shapes** are GeoJSON in longitude/latitude (WGS 84).
- Validate before sending, if you like: the schema is `GET /api/schema/bundle.json` (JSON Schema 2020-12).
  It has the site's vocabulary in it (its kinds, conditions, link types, facts with their value types, tags), so a
  typo in a field name, a kind or a tag shows up there. The importer is a little more forgiving (any case or
  spacing), and the dry run is the final word.

The full field reference is [docs/bundles.md](bundles.md).

## Not making duplicates

The importer is built to leave a page out rather than make a second copy:

- Each page is **matched** before anything is made: by `id`, `slug`, an external id (`wikidata`,
  `osm`…), then by **any name the page has had** (its `name` and `aka`), with a compatible kind.
- Names are compared **loosely**: case, punctuation and a leading *The* don't matter; *Theatre* =
  *Theater*, *Centre* = *Center*, *Fifth* = *5th*, *Ave.* = *Avenue*, *&* = *and*.
- **Two pages match**: left out (`"action": "ambiguous"`), with the candidates. **Only a very similar
  name** exists: left out (`"action": "similar"`), with the candidates. Answer with the right page's
  `slug`, or `"new": true` if it really is a different one.
- The **same page twice in one bundle** is merged.
- A **fact already on the page** isn't added again: the same value at an overlapping time, or undated. If your dates are better, the page's record takes them (an end it lacked, *1975* for *1970s*, a citation): *merged* in the report.

So: give pages the names a reader would use, add `aka` for other names you saw, and include a Wikidata
id when you know one.

## The loop

```
vocabulary ─▶ write bundle ─▶ dry run ─▶ read report ─┬─▶ fix and dry-run again
                                                      └─▶ import ─▶ (later) export, edit, import again
```

Read the report's `pages[]`:

| `action` | Means | Do |
|---|---|---|
| `matched` | an existing page (`matched_by`: id, slug, wikidata, name) | check it's the page you meant |
| `created` | a new page will be made | |
| `ambiguous` / `similar` | left out: `candidates` (and `given_kind`) | add the right `slug`, or `"new": true` |
| `error` with `"needs": "kind"` | no kind, or one the site doesn't have (`given_kind`) | give it a kind from the vocabulary |
| `error` | `error` says why (a locked article…) | fix it |

Instead of editing the bundle, a program can answer the report with **`choices`**, by each page's
`key` (`p0`, `p1`… from the report), in the same request body as the bundle:

```json
{ "bundle": { "pages": [ … ] }, "dry_run": true,
  "choices": { "p2": { "kind": "building" },        // make it a new page of this kind
               "p5": { "use": "palace-theater" },    // it's this existing page
               "p7": { "skip": true } } }            // leave it out
```

Keys come from the order of pages in the bundle, so send the same bundle with them.

…and each page's `warnings` (an unknown tag, a value that isn't a number, a page made to link to) and
the bundle's `problems` (a date that couldn't be read). `counts` says what was added and what was
already there.

## Keeping pages up to date

To find what needs work, ask `GET /api/query` ([docs/query.md](query.md)). For example:
- `where=kind is building AND condition (any time) is empty`
- `where=banners has researched-by-agent AND updated in the last 7 days`
- `where=uncited > 0`

Then fetch those pages as bundles.

Bundles are idempotent: import the same file twice and the second changes nothing. So an agent can
re-run its research and import everything it found each time; only what's new is added.

To change a page rather than add to it:

1. `GET /api/bundle?slugs=palace-theater` (the same format as an import).
2. Edit it.
3. Import it with `"replace": ["conditions", "links"]` on the page for the sections it should make
   exactly so (otherwise they're added to). A `from` or `until` you give corrects the page's
   lifespan by itself; `replace: ["identity"]` also overwrites the name and summary. The article is replaced by default (`"mode": "append"` or `"if_empty"` to change that);
   the old text stays in the page's history.

## Marking agent work

- Give pages it wrote the **`researched-by-agent`** banner ("This page was drafted by automated
  research… check the sources before relying on it"), and take it down when a person has checked
  (Edit facts › Banners).
- Say how sure it is: `"confidence": "approximate"` or `"speculative"` on facts it inferred.
- Cite everything: facts without a source show in the maintenance queues as unsourced.
- Give each import a `label` (`?label=Broadway%20theaters%20run%203`): it's shown in *Import › Pages*
  under *Recent page imports*, where a moderator can **undo** it whole.

## Limits

| | |
|---|---|
| Pages per import | no fixed limit: a bundle goes in as parts sized to the database's time limit (25 pages first, then sized from how long each took, up to 100; each its own import batch, undone together on the import page; the response lists `batch_ids`), with the links between parts made last. Past a few thousand pages, send several requests: later ones match the pages earlier ones made |
| Pages per export | 5,000 |
| Token lifetime | 1 hour |
| Article locked by a moderator | the page's import fails with an error; the rest go in |
| Removing facts (`replace`) | follows the usual rules: moderators, or whoever added them |

## A brief to give an agent

> You are adding to a history wiki of [region] built on Decaynet. Write what you find as a page
> bundle (JSON; the schema is at {site}/api/schema/bundle.json, the guide at docs/bundles.md).
>
> 1. First `GET {site}/api/vocabulary`. Use only its kinds, conditions, link types, facts and tags
>    (by id or label). If something you need isn't there, say so instead of inventing it.
> 2. One page per building, business, person or event. Give each a `name`, `kind`, `summary`, its
>    lifespan (`from`, `until`), an `article` in markdown, and put every dated claim in the
>    structured fields: `conditions`, `names`, `facts`, `addresses`, `links` (to other pages, by
>    name), `tags`.
> 3. Cite everything: list each source once in `sources` with a `key`; give each fact a `source` and
>    `source_detail`; cite in the article with `[cite:key]`. Use `confidence` for anything inferred.
> 4. Refer to other pages by the name a reader would use; give `aka` for other names you saw and
>    Wikidata ids when you know them. Never create a page you're not sure is new.
> 5. Add the `researched-by-agent` banner to every page you write.
> 6. `POST {site}/api/import?dry_run=1` with your bundle. Fix every page the report marks
>    `ambiguous`, `similar` or `error` (use the candidate's `slug`, or `"new": true` only if it's
>    truly different), and every warning that matters. Then `POST {site}/api/import`.
> 7. Report what was created and matched, with links (`{site}/e/{slug}`).

## Example: Python

```python
import json, os, requests

SITE, SUPABASE, ANON = os.environ["SITE"], os.environ["SUPABASE_URL"], os.environ["ANON_KEY"]

token = requests.post(
    f"{SUPABASE}/auth/v1/token?grant_type=password",
    headers={"apikey": ANON},
    json={"email": os.environ["AGENT_EMAIL"], "password": os.environ["AGENT_PASSWORD"]},
).json()["access_token"]
auth = {"Authorization": f"Bearer {token}"}

vocab = requests.get(f"{SITE}/api/vocabulary").json()
conditions = {c["id"] for c in vocab["conditions"]}

bundle = {"pages": [{
    "name": "Palace Theater", "kind": "building", "from": "1925",
    "conditions": [{"status": "abandoned", "from": "1980s", "confidence": "approximate"}],
    "banners": ["researched-by-agent"],
}]}

def run(dry):
    r = requests.post(f"{SITE}/api/import", params={"dry_run": int(dry), "label": "theaters run 1"},
                      headers=auth, json=bundle)
    r.raise_for_status()
    return r.json()

report = run(dry=True)
for p in report["pages"]:
    print(p["name"], p["action"], p.get("slug"), p.get("candidates"), p["warnings"])
if not any(p["action"] in ("ambiguous", "similar", "error") for p in report["pages"]):
    print(run(dry=False)["totals"])
```

## Example: JavaScript

```js
const { SITE, SUPABASE_URL, ANON_KEY, AGENT_EMAIL, AGENT_PASSWORD } = process.env;
const { access_token } = await (await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST', headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
  body: JSON.stringify({ email: AGENT_EMAIL, password: AGENT_PASSWORD })
})).json();

const importBundle = async (bundle, dry) => (await fetch(`${SITE}/api/import?dry_run=${dry ? 1 : 0}`, {
  method: 'POST', headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' },
  body: JSON.stringify(bundle)
})).json();

const bundle = { pages: [{ name: 'Palace Theater', kind: 'building', aka: ['The Palace'], tags: ['movie-theater'] }] };
const preview = await importBundle(bundle, true);
console.table(preview.pages.map((p) => ({ name: p.name, action: p.action, slug: p.slug, warnings: p.warnings.join('; ') })));
```

## Checklist for site admins

- [ ] An account per agent, with a role that has *bulk edit* and *edit content* only.
- [ ] Decide whether its new pages start private (*Admin › Site settings*, or `private` per import).
- [ ] Make sure the vocabulary has what it needs (*Admin › Vocabulary*, *Tags*); it won't invent any.
- [ ] Keep the `researched-by-agent` banner (*Admin › Banners*) and review pages that carry it.
- [ ] Watch *Import › Pages › Recent page imports*; undo any that went wrong.
