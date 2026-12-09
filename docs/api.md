# Decaynet HTTP API

The JSON endpoints a Decaynet site serves: the time-machine map's data, search, and whole pages in and
out. The same API, machine-readable: **OpenAPI 3.1** at `GET /api/openapi.json`
([openapi.json](openapi.json)); the page bundle as **JSON Schema 2020-12** at
`GET /api/schema/bundle.json`, with the site's vocabulary in it (`?vocab=0` for the plain one:
[bundle.schema.json](bundle.schema.json)). For people, the site's `/developers` page shows the same. For programs that write pages,
start with [agents.md](agents.md).

| Endpoint | | Signed in |
|---|---|---|
| [`GET /api/vocabulary`](#get-apivocabulary) | what the site calls things, and an example bundle | no |
| [`GET /api/bundle`](#get-apibundle) | export pages (JSON bundle, facts CSV, pages CSV) | no (to see private pages: yes) |
| [`POST /api/import`](#post-apiimport) | import pages (dry run first) | yes: bulk edit + edit content |
| [`GET /api/snapshot`](#get-apisnapshot) | everything on the map on a date (GeoJSON) | no |
| [`GET /api/entity/{id}`](#get-apientityid) | one page as of a date | no |
| [`GET /api/moments`](#get-apimoments) | events and dated media near a date | no |
| [`GET /api/search`](#get-apisearch) | pages by any name they've had | no |
| [`GET` / `POST /api/query`](#get--post-apiquery) | pages matching a query (AND / OR / NOT on any field) | no |
| [`GET /api/search/at`](#get-apisearchat) | what was there in a year, by the names and addresses of then | no |
| [`GET /api/geocode`](#get-apigeocode) | where an address is today (OpenStreetMap) | no |
| [`GET /api/crossing`](#get-apicrossing) | where two streets meet | yes |
| `GET /api/openapi.json` · `GET /api/schema/bundle.json` | these descriptions | no |
| `GET /healthz` | health check: `{ok, db, schema}` (503 if the database is down) | no |

## Basics

- **Authentication.** The browser's session cookie, or `Authorization: Bearer <access token>` on
  `/api/*` (a Supabase access token for a user: see [agents.md › Signing in](agents.md#signing-in)).
  Without either, requests read as a visitor: public pages only.
- **Permissions** are the site's (*Admin › Roles & permissions*) and are enforced by the database:
  an endpoint never shows or changes more than the user could on the site.
- **Errors** come back with a status and `{"message": "…"}` (or `{"error": "…"}` from
  `/api/import`): 400 for a bad request, 401 for not signed in, 403 for a missing permission, 404,
  500.
- **Caching.** Public reads may be cached briefly (`/api/vocabulary` 5 minutes); anything that
  depends on who's asking is `private, no-store`.
- **Dates** in queries are `YYYY-MM-DD` (map endpoints) or a year; in bundles, the forms people write
  (`1920s`, `May 1926`, `c. 1926`).
- **Coordinates** are longitude/latitude, WGS 84 (EPSG:4326); a `bbox` is `west,south,east,north`.

---

## Pages

### `GET /api/vocabulary`

What this site calls things, for writing bundles. Public.

```json
{
  "bundle_version": 1,
  "kinds":       [{ "id": "building", "label": "Building", "description": "…", "geometry_hint": "polygon" }],
  "conditions":  [{ "id": "abandoned", "label": "Abandoned", "description": "…", "is_extant": true }],
  "link_types":  [{ "id": "occupies", "label": "occupies", "inverse_label": "occupied by",
                    "subject_kinds": ["organization", "person"], "object_kinds": ["building", "space", "site"] }],
  "facts":       [{ "id": "floors", "label": "Floors", "value_type": "number", "unit": null, "applies_to": ["building"] }],
  "tags":        [{ "slug": "movie-theater", "label": "Movie theater", "facet": "business", "path": "Entertainment › Movie theater" }],
  "banners":     [{ "id": "stub", "label": "Stub", "description": "…", "tone": "notice" }],
  "event_types": […], "article_statuses": […], "name_types": […], "shape_roles": […],
  "external_id_sources": […], "source_kinds": […], "confidences": […], "replaceable_sections": […], "dates": […],
  "example": { "decaynet_bundle": 1, "sources": […], "pages": […] }
}
```

### `GET /api/bundle`

Export pages: every year of each, with the sources they cite.

| Parameter | | |
|---|---|---|
| `format` | `json` (default) · `facts.csv` · `pages.csv` | JSON and the facts CSV import back in |
| `slugs` (or `slug`), `ids` | comma-separated | particular pages |
| `kind` (or `kinds`) | comma-separated | |
| `tag` | a tag's slug | the tag and its sub-traits |
| `q` | text | name contains |
| `limit` | 1–5000 (default 5000) | |
| `download` | `0` | no `Content-Disposition` (shows in a browser) |

With no filter: every page the user can see. The JSON is a [page bundle](bundles.md) (each page with
`id` and `slug`, so it matches itself on import). `facts.csv` and `pages.csv` are described in
[bundles.md › CSV](bundles.md#csv).

```sh
curl -s "$SITE/api/bundle?kind=building&tag=movie-theater" -o theaters.json
curl -s "$SITE/api/bundle?slugs=hotel-gary&format=facts.csv" -o hotel-gary.csv
```

### `POST /api/import`

Import a page bundle. Needs the **bulk edit** and **edit content** permissions.

**Body**, one of:

- a bundle (`{"sources": […], "pages": […]}`), a list of pages, or one page (`application/json`);
- several bundles at once, `{"bundles": [bundle, bundle, …]}`: combined into one, with a page or
  source that's in two of them becoming one (also inside `{"bundle": …}`);
- `{"bundle": …, "options": {…}, "dry_run": true, "choices": {…}}` (`application/json`): `choices`
  settle pages a preview couldn't place, by their `key`: `{"kind": "building"}` (a new page of that
  kind), `{"use": "<slug>"}` (that existing page) or `{"skip": true}`; and `{"overwrite": true}` (with
  `use`, or alone for a page it found) replaces that page's records with the bundle's instead of adding
  to them, in each section the page gives (a section it leaves out is kept);
- the facts CSV (`text/csv`).

**Big bundles:** a bundle goes in as parts sized to finish inside the database's time limit (25 pages, then as many as the last part's time says fit, up to 100), each its own import batch; a part that runs out of time is halved and tried again. The response's `batch_ids` lists every part (`batch_id` is the first), and `parts` says how many there were.

**Options** (in `options`, or as query parameters):

| | Default | |
|---|---|---|
| `dry_run` | false | work everything out, change nothing |
| `create` | true | make pages that aren't found |
| `match_names` | true | find pages by name (off: only id, slug, external id) |
| `rename` | true | a page found by its `id` or `slug` takes the `name` given; its slug stays |
| `private` | the site's setting | new pages are private |
| `confidence` | `probable` | for facts that don't say |
| `source` | none | a library source (title or id) cited on facts that don't say |
| `default_kind` | none | for new pages that don't say |
| `label` | none | shown in the list of imports |

**Response**: the report (the same for a dry run, with `batch_id: null`):

```json
{
  "batch_id": "3c9e…", "preview": false, "problems": [],
  "totals": { "created": 1, "matched": 1, "ambiguous": 0, "similar": 0, "not_found": 0, "errors": 0,
              "facts_added": 13, "facts_already": 3, "linked_new_pages": 1 },
  "new_sources": [{ "key": "polk-1925", "id": "…", "title": "Polk's Gary City Directory, 1925" }],
  "pages": [{
    "key": "p0", "name": "The Palace Theatre", "action": "matched", "matched_by": "name",
    "entity_id": "…", "slug": "palace-theater", "page": "Palace Theater", "kind": "building",
    "counts": { "conditions": { "added": 2, "already": 1 }, "links": { "added": 1, "new_pages": 1 }, "article": { "written": 1 } },
    "warnings": ["Made a new organization page \"Rapp and Rapp\" to link to.", "No tag \"haunted places\"."]
  }]
}
```

`action` is `created`, `matched`, `ambiguous` or `similar` (left out; `candidates` lists the pages it
could be), `not_found` (with `create` off) or `error` (with `error`; `"needs": "kind"` when it only
lacks a kind the site has, with the `given_kind`). One item that can't be written is skipped with a
warning; the rest of its page still goes in. Pages are written in one
transaction: a page with an error is left out, the rest go in. An import is undone by a moderator under
*Import › Pages › Recent page imports*. How pages are matched, and everything a page can hold:
[bundles.md](bundles.md).

---

## Map

### `GET /api/snapshot`

Everything on the map on a date, as a GeoJSON FeatureCollection: each page standing then, with the
name, condition, colour, occupants and article status it had, and (unless `ghosts=0`) the outlines of
what was already gone.

| | | |
|---|---|---|
| `at` *(required)* | `YYYY-MM-DD` | |
| `kinds` | comma-separated | |
| `tag` | a tag's slug | |
| `ghosts` | `0` | leave out what was gone |
| `bbox` | `west,south,east,north` | |

### `GET /api/entity/{id}`

One page as of `at` (`YYYY-MM-DD`, default today): its name, condition, address, facts, links and
other names then, and its `phase` (`future`, `present`, `past`). What the map's side panel shows.

### `GET /api/moments`

Events and dated media within `years` (0–50, default 5) of `at`, located on the map, as GeoJSON;
`bbox` optional.

---

## Search

### `GET` / `POST /api/query`

Pages matching a query, in the language Records and Advanced search use ([docs/query.md](query.md)):

```
GET /api/query?where=kind is building AND condition (1950) is one of vacant, abandoned&year=1950
POST /api/query  {"where": "tenants (any time).name contains Kresge", "limit": 100}
POST /api/query  {"where": {"t": "c", "field": "tags", "op": "has", "value": ["art-deco"], "when": {"ever": true}}}
```

- `where`: the query as text, or as its JSON tree.
- `year`: what a blank *When* means (default: this year).
- `q`: text to search names for too.
- `sort`: `name` (default), `start`, `end`, `updated` or `relevance`.
- `limit` (up to 200, default 50) and `offset`.

Returns `{query, year, total, offset, results}`:
- `query`: the query as the site reads it, in its canonical form.
- `results`: each with `id`, `slug`, `kind`, `name`, `exists_from`/`exists_to`, its condition and address in `year`, and a point.

A query that doesn't work is a 400 that says what's wrong and at which character. Private pages appear only to those who may see them.

### `GET /api/search`

Pages by any name they've had (current or former), best first: `q` (2+ characters), `kinds`,
`limit` (default 12). Each hit has `id`, `slug`, `kind`, `name`, `matched_name` (the name that
matched, maybe a former one), `exists_from`, `exists_to`, `score`.

### `GET /api/search/at`

What the map's search box finds: what was there in `year` and the few years before, by the names and
addresses it had then. `q` (2+ characters), `year`.

### `GET /api/geocode`

Where an address is today, from OpenStreetMap (the map's *Find* box and search use it): `q`, which
has to look like an address, or the answer is `[]`. Highway spellings are tried the way OSM names
them (*US Highway 20* → *US 20*, *State Road 2* → *SR 2*, *Interstate 94* → *I 94*), hits near the
site come first, and where OSM has the road but not the house number (common along highways) the road
comes back with `exact: false`. Each hit has `label`, `display_name`, `lat`, `lon`, `house_number`,
`street`, `known` (the wiki already has it) and `exact`. One lookup a second, cached.

### `GET /api/crossing`

Where two streets meet: `q` (`"Broadway & 5th Ave"`), `near` (`lon,lat`), `at` (a year), `osm=1` (also
look on today's map). The site's own streets first, as they were that year, then OpenStreetMap.
Returns `hits` (each `{lon, lat, a, b, gap_m, from, then}`), what was found for each street (`sides`,
with suggestions when one isn't found), `nearest` (if they don't meet), `lines` (GeoJSON to draw) and a
`problem` in words. Signed in.
