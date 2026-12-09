# Page bundles: whole pages as JSON

A **page bundle** is a JSON file with pages in it: each page's article and everything known about it,
every fact dated and cited. Decaynet exports pages as bundles and imports bundles back in, on the same
site or another.

Bundles are made to be written by a script or a research agent with **very little context**:

- Everything is referred to **by name**: a link's other end is `"Broadway"`, a condition `"Abandoned"`,
  a tag `"Restaurant"`, a fact `"Floors"`, a source its title. Ids and slugs work too, but are never needed.
- Dates are written **the way people write them**: `1926`, `1926-05`, `May 1926`, `1920s`,
  `19th century`, `c. 1926`.
- Pages are **matched before anything is made**, and a fact that's already there **isn't added again**,
  so the same file can be imported twice without making duplicates.
- **Preview first** (a dry run changes nothing). An import can be undone as a whole.

Machine-readable: the format as **JSON Schema 2020-12** ([bundle.schema.json](bundle.schema.json), served at
`/api/schema/bundle.json`), and the API as **OpenAPI 3.1** ([openapi.json](openapi.json), `/api/openapi.json`).
A site's own schema, at `/api/schema/bundle.json`, has **its vocabulary in it**: its kinds, conditions, link types,
facts (each with its value type), tags, banner templates, event and district types and article statuses are lists
to choose from, so an editor autocompletes them and a validator catches `"kind": "buliding"` or `"floors": "three"`.
Put `"$schema": "https://your-site/api/schema/bundle.json"` at the top of a bundle and VS Code checks it as you type.
`?vocab=0` gives the plain schema (the file here), for any site. Each site's **Data & API** page (`/developers`, linked
in the footer) shows all of it for people: every field, the vocabulary as tables, and an example.
Setting up a research agent or a script: [agents.md](agents.md). Every endpoint: [api.md](api.md).

Contents: [Quick start](#quick-start) · [A bundle](#a-bundle) · [A page](#a-page) ·
[Facts and dates](#dates-confidence-and-sources) · [How pages are matched](#how-pages-are-matched) ·
[Importing again](#importing-again-and-replacing) · [From a program](#from-a-program) ·
[For research agents](#for-research-agents) · [CSV](#csv) · [The report](#the-report)

---

## Quick start

1. **Import › Pages (JSON)** (`/import/pages`, needs the *bulk edit* and *edit content* permissions).
2. Paste a bundle, or choose or drop one file or several (*Load the example* fills in a complete one). Several JSON or JSON-lines files are combined into one bundle:
   - **pages:** listed together, and a page that's in two files becomes one.
   - **sources:** the same source in two files (by title) becomes one; two different sources that use the same key are told apart, and the facts citing them follow.
   - **CSV:** a facts CSV goes in on its own.
3. **Preview.** The report says, for each page, which existing page it matched (and how), or that it's new,
   and what it would add. Nothing has changed yet.
4. **Import it.** It's listed under *Recent page imports*; a moderator can **Undo** it.

The smallest useful bundle:

```json
{ "pages": [
  { "name": "Palace Theater", "kind": "building", "from": "1925",
    "conditions": [{ "status": "abandoned", "from": "1980s" }],
    "links": [{ "predicate": "located on", "target": "Broadway" }] }
]}
```

## A bundle

```json
{
  "sources": [
    { "key": "polk-1925", "title": "Polk's Gary City Directory, 1925", "kind": "directory", "published": "1925" }
  ],
  "pages": [ … ]
}
```

A bare list of pages (`[ {…}, {…} ]`), a single page (`{ "name": … }`) and JSON lines (one page a
line) are read too.

**Sources** are found in the library first (by id, then by URL, then by title and author) and only added
if they aren't there. Facts cite one by its `key`, its title, or a library source's id. In an article,
`[cite:polk-1925]` or `[cite:polk-1925|p. 214]` cites a source of the bundle.

| Field | |
|---|---|
| `key` | what facts in this bundle call it (default: its title) |
| `title` *(required)* | |
| `kind` | `book`, `newspaper`, `periodical`, `website`, `archive`, `map`, `photograph`, `public_record`, `oral_history`, `directory`, `film`, `other` |
| `author`, `publisher`, `published` (a date), `url`, `archive_url`, `repository`, `call_number`, `notes` | |

## A page

Only `name` is required (or the `id` or `slug` of a page that exists). A **new** page also needs a `kind`
(or set *Kind for new pages* on the import).

| Field | Also read as | |
|---|---|---|
| `name` | `title` | its name now. A page found by its `id` or `slug` is renamed to it (its slug, and so its address and links, stay the same); a page found by name or an outside id keeps its own, and this one is added as another name |
| `kind` | `type` | `building`, `organization`, `person`, `street`, `space`, `event`… (see `/api/vocabulary`) |
| `slug`, `id` | | an existing page exactly |
| `summary` | `description`, `lede` | one line; filled in on a page that has none |
| `from`, `until` | `start`/`end`, `built`/`demolished`, `founded`/`dissolved`, `born`/`died` | its lifespan. On a page that exists, each end you give replaces the page's (a correction: `"built": "1909"` where it said 1910); an end you leave out is kept. The preview says *lifespan updated*, and undoing the import puts the old dates back |
| `confidence` | | of the lifespan |
| `aka` | `also_known_as`, `other_names`, `formerly` | other names: used to find the page, and kept as names |
| `private` | | `true`: hidden from the public until published |
| `new` | | `true`: make it a new page without looking for it by name (an id, slug or external id still finds it) |
| `event_type` | | for an event: `fire`, `opening`, `demolition`… |
| `district_type` | | for a district: `city`, `historic_district`, `neighborhood`, `ward`, `subdivision` (or the type's name, *Historic district*); see `district_types` in `/api/vocabulary`. Setting it on a district that has another replaces it, and undoing the import puts the old one back |
| `article` | `body`, `text` | markdown, or `{ "body", "status", "mode", "edit_summary" }` |
| `names` | | `[{ "name", "type", "language", …dates }]`; `type` is `official`, `common`, `historic`, `alternate`, `nickname` |
| `conditions` | `statuses`, `status` | `[{ "status": "Abandoned", "description": "Roof collapsed", …dates }]`, or just `"abandoned"` |
| `facts` | `attributes` | `{ "floors": 3, "architect": "Rapp and Rapp" }`, or `[{ "key", "value", …dates }]` |
| `addresses` | `address` | `["512 Broadway"]`, or `[{ "raw", "house_number", "street", "unit", "postal_code", …dates }]` |
| `links` | `relations`, `relationships` | `[{ "predicate": "occupies", "target": "Hotel Gary", …dates }]` (below) |
| `shapes` | `geometry` | `[{ "role": "footprint", "geometry": { GeoJSON in lon/lat }, …dates }]`; `geometry` can also be KML text (a `<Placemark>` or a whole `<kml>` file) |
| `tags` | `categories` | `["Restaurant", "soul-food"]`, or `[{ "tag", …dates }]` |
| `external_ids` | `wikidata` | `{ "wikidata": "Q42", "nrhp": "78000123" }` or `[{ "source", "id", "url" }]`. Any source with a short name (`wikidata`, `osm`, `nrhp`, `loc`; "Find A Grave" is kept as `find-a-grave`); Wikidata and OpenStreetMap ids also find the page |
| `banners` | | `["stub", { "template": "unsourced", "note": "the 1950s" }]`, or one of its own: `{ "tone", "icon", "title", "body", "links_title", "links" }` |
| `replace` | | sections to replace rather than add to (see [Importing again](#importing-again-and-replacing)) |

**The article.** `mode` is `replace` (the default: a new revision, so the old text stays in the
history), `append` (added at the end) or `if_empty` (only if the page has no text yet). `status` is an
article status (`draft`, `good`…). It can place banners, like `{{stub}}` or `{{unsourced|the 1950s}}`
on a line of its own, and link pages, like `[[broadway]]` or `[[broadway|the street]]`.

**Links** join this page to another. `predicate` is a link type, by id or label, either way round:
`occupies`, `lived at`, `is on`, `is in`, `was designed by`, `owns`, `worked for`… `target` is the
other page: a page in this bundle, an existing page (by name, slug or id), or, when its kind is
known, a new one (the link type's kind, or `target_kind`). `"direction": "in"` makes the other page
the subject ("Gary Theater Company *owns* this"). `qualifiers` is an object of extras (`{ "office": "Mayor" }`).

## Dates, confidence and sources

Every fact (a name, condition, fact, address, link, shape or tag) can carry:

| Field | Also read as | |
|---|---|---|
| `from` | `start`, `since`, `opened` | when it became true |
| `until` | `end`, `closed` | when it stopped (leave it out if it still is) |
| `in` | `year`, `listed`, `seen` | one year it was true (a directory listing): from and until that year |
| `confidence` | | `confirmed`, `probable`, `approximate`, `speculative`, `disputed`; `c. 1926` means approximate |
| `source` | | a source's key, title or id |
| `source_detail` | `page`, `citation` | where in it: `p. 214`, `frame 12` |
| `note` | | |

A fact that says no source is cited to the import's default source (if one is picked), and one that
says no confidence gets the import's default.

## How pages are matched

Before anything is made, each page is looked for, in this order:

1. its `id`, then its `slug`;
2. an external id (Wikidata, OpenStreetMap…), or a Wikidata fact with that id;
3. its name, or any of its `aka`, against every name a page has had, with a compatible kind (a
   building, site or parcel can be the same place; a street is never a building).

Names are compared loosely: case, punctuation and a leading *The* don't matter; *Theatre* is *Theater*,
*Centre* is *Center*, *Fifth* is *5th*, *Ave.* is *Avenue*, and *&* is *and*.

**In Import › Pages, the preview asks** about every page it couldn't place (no kind or one the site
doesn't have, several candidates, only a similar name): pick a kind to make it a new page (one kind for
all the pages without one, at once), pick the existing page it is, or leave it out. Your choices go with
the next preview and the import. From a program, send them as `choices` (see [agents.md](agents.md)).

**Overwrite** (a box on each page the preview found, or picked as an existing page): ticked, the import
swaps the page's records for the bundle's instead of adding to them. In each section the page gives
(names, conditions, facts, addresses, links, shapes, tags, banners; `"facts": []` gives none) the old
records go and the bundle's take their place, and its name, summary and lifespan are the bundle's. A
section the page leaves out is kept as it is, and the article is the bundle's either way. Undo puts it
all back. *Overwrite pages it finds*, by the box for the bundle, sets how those boxes start (it's
remembered, and doesn't change boxes already showing); *all* / *none* above the preview ticks them at once.
In a bundle, the same is `"replace": ["identity", "names", …]` on a page.

- **Two pages match equally:** the page is left out, and both are listed, to say which (give its `slug`).
- **None matches, but one has a very similar name** (*Palace Theatre Building* and *Palace Theater*):
  the page is left out and the candidates are listed. Give the slug if it's one of them, or add
  `"new": true` if it really is a different one.
- **None matches:** it's made (unless *Make pages that aren't found* is off).

Pages that are the same page within the bundle (the same id, slug, external id, or name and kind of
place) are merged into one first.

**Something wrong with one fact** (a broken shape, an id another page already has) skips that fact,
with a warning; the rest of the page goes in.

## Several bundles at once

From a program, send `{"bundles": [bundle, bundle, …]}` as the bundle; they're combined the same
way as several files on the import page.

## Importing again, and replacing

A fact already on the page isn't added again. A fact with the same value whose time overlaps or
touches one the page has, or either one undated, is that fact, however its dates are written. A shape
counts as the same within about 20 cm. So **importing the same file twice changes nothing**, and a
bundle can be run repeatedly as research goes on, each time adding what's new.

When the bundle knows more about a fact the page already has, the page's record takes it instead of
getting a second copy. The preview counts these as *merged*, and undoing the import puts the old record
back:
- **an end it didn't have:** *active from 1923*, then *active 1923–1950*
- **a finer date for the same time:** *1970s*, then *1975*; *1923*, then *May 1923*
- **a wider span:** the earlier start and the later end
- **dates for an undated record**
- **a citation, page reference, note or description it lacked**

The page's dates are only ever widened or refined, never cleared. An end nobody stated isn't taken as
"forever", so spans that don't touch stay separate records: *active 1923–…* and *active again
1990–2000*. To make a section exactly what the bundle says, replace it (below).

To make a page exactly what the bundle says, list sections in `replace`: `names`, `conditions`,
`facts`, `addresses`, `links` (from this page), `shapes`, `tags`, `banners`, or `identity` (its name,
summary and lifespan). The page's rows of those sections are removed first, then the bundle's are
added; Undo puts them back. Removing facts follows the usual rules (moderators, or the people who added them).

## From a program

Programs use the same endpoints as the site, with a token instead of the browser's session:

```sh
# a token for a user with the bulk edit and edit content permissions (it lasts an hour);
# SUPABASE_URL and ANON_KEY are the site's public Supabase URL and anon key
curl -s -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON_KEY" -H "content-type: application/json" \
  -d '{"email": "agent@example.org", "password": "…"}'          # → { "access_token": … }

# what this site calls things, and an example bundle (no token needed)
curl -s https://history.example.org/api/vocabulary

# preview, then import
curl -s -X POST "https://history.example.org/api/import?dry_run=1" \
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data @bundle.json
curl -s -X POST "https://history.example.org/api/import" \
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data @bundle.json

# export (format=json, facts.csv or pages.csv; by slugs, ids, kind, tag, q, limit)
curl -s "https://history.example.org/api/bundle?slugs=hotel-gary,palace-theater" -H "Authorization: Bearer $TOKEN"
```

`POST /api/import` takes a bundle, or `{ "bundle": …, "options": { … }, "dry_run": true }`, or the facts
CSV (`content-type: text/csv`). Options (also as query parameters):

| Option | Default | |
|---|---|---|
| `dry_run` | `false` | work it out, change nothing |
| `create` | `true` | make pages that aren't found |
| `match_names` | `true` | find pages by name (off: only by id, slug, external id) |
| `rename` | `true` | a page found by its `id` or `slug` takes the `name` given; its slug (its address) stays. Off: a new name is added as another name |
| `private` | the site's setting | new pages are private |
| `confidence` | `probable` | for facts that don't say |
| `source` | none | cite this source (title or id) on facts that don't say |
| `default_kind` | none | for new pages that don't say |
| `label` | none | shown in the list of imports |

**Big bundles go in in parts.** The database gives each request a few seconds (8 on Supabase), and
how many pages fit depends on the database and the pages, so a bundle is imported in parts sized as
it goes:
- **The first part** is 25 pages. Each one after is sized from how long the last took (aiming at
  2.5 seconds, at most 100 pages or about 2,000 facts).
- **A part that runs out of time** changes nothing: it's halved and tried again, and later parts aim lower.
  Only a single page that can't finish on its own stops the import, and the error names it.
- **Each part** is its own import batch, labelled *(part 2)*. A bundle that fits in one is a single
  batch, as before.
- **Links between pages in different parts** are made last, once both pages exist.
- **Sources:** each part carries only the sources its pages cite (an exported bundle has every source its pages cite, often hundreds), and existing ones are found by id, link or title through indexes.
- **Pages with similar names in the same bundle** are never held back as possible duplicates of each other.
- **The report** covers the whole bundle, and the import page's *Undo the whole import* takes back every part. `POST /api/import` returns them all as `batch_ids`.
- **If a part fails,** the parts before it stay in, and the error says how many.
- **Past a few thousand pages,** send several requests: a page in a later request is matched to the one an earlier request made.

## For research agents

The full guide (accounts, tokens, the loop, keeping pages up to date, examples in Python and
JavaScript) is [agents.md](agents.md). In short:

1. `GET /api/vocabulary` once: the kinds, conditions, link types, facts and tags this site has (use
   their labels or ids; anything else is reported and skipped, not invented), and the banner templates.
2. For each subject, write one page: its `name` and `kind`, a `summary`, its lifespan, and an
   `article` in markdown with `[cite:key]` citations. Then put every dated claim in the structured
   fields (`conditions`, `facts`, `addresses`, `links`, `names`, `tags`), each with its `source`.
   Put each source once in `sources`, with a `key`.
3. Refer to other pages by the name a reader would use. If you know a page's slug, use it.
4. Mark what you're unsure of with `confidence` (`approximate`, `speculative`), and give a page the
   `researched-by-agent` banner so people know to check it.
5. **Always dry-run first**, then read the report: fix pages marked *which page?* or *a page like it
   exists* (give the slug, or `"new": true`), and errors. Then import.
6. To keep a page up to date, export it (`GET /api/bundle?slugs=…`), edit, and import again: what's
   unchanged is skipped.

## CSV

Two CSVs come out of an export:

- **Pages** (`format=pages.csv`): one row a page (name, kind, lifespan, its condition and address
  now, a point on the map, other names, tags, Wikidata, article status, link). For a spreadsheet or a
  GIS; it isn't read back in.
- **Facts** (`format=facts.csv`): everything in the bundle, one row a fact. It imports back in
  (Import › Pages takes a CSV file too), so it's the way to edit many facts in a spreadsheet.

The facts CSV's columns:

| Column | |
|---|---|
| `page` | the page's slug (or name, for a new page); rows with the same `page` are one page |
| `name`, `kind` | the page's (on a `name` row, the name) |
| `section` | `page`, `article`, `name`, `condition`, `fact`, `address`, `link`, `shape`, `tag`, `external_id`, `banner`, `event_type`, `district_type` |
| `field` | name type · fact key · link type · shape role · external id source · banner template · article status · unit (address) |
| `value` | the name, condition, fact value, address, `out`/`in` (link), GeoJSON (shape), tag, id, article text |
| `target` | the other page (link) · the street (address) · URL (external id) |
| `from`, `until`, `confidence`, `source`, `source_detail`, `note` | as above |
| `description` | the page's summary (`page` row) · a condition's description · a link's qualifiers (JSON) |

For a directory's worth of businesses at addresses, the [spreadsheet import](../CSVs.md) is simpler.

## The report

A preview and an import return the same report:

```json
{
  "batch_id": "…",            // null for a preview
  "preview": true,
  "problems": [],             // what couldn't be read in the bundle (a date, a confidence…)
  "totals": { "created": 1, "matched": 1, "ambiguous": 0, "similar": 0, "not_found": 0, "errors": 0,
              "facts_added": 13, "facts_already": 3, "linked_new_pages": 1 },
  "new_sources": [ { "key": "polk-1925", "id": "…", "title": "…" } ],
  "pages": [
    { "name": "Palace Theater", "action": "matched", "matched_by": "name", "slug": "palace-theater",
      "counts": { "conditions": { "added": 2, "already": 1 }, "links": { "added": 1, "new_pages": 1 } },
      "warnings": ["Made a new organization page \"Rapp and Rapp\" to link to.", "No tag \"theater\"."] }
  ]
}
```

`action` is `created`, `matched`, `ambiguous` (several pages could be it: `candidates`), `similar`
(only a very similar name: `candidates`), `not_found` (with `create` off) or `error` (`error`).
