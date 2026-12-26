# Queries: filtering by any field, with AND, OR and NOT

Records (*Admin → Records*), Advanced search, saved filters and `GET /api/query` all filter pages
with the same language. In the builder you pick **field ▾ · when · operator ▾ · value** for each row; the
same query can be written as text, which goes in the page's link (`?where=…`), *Copy query*, the
query box, and the API:

```
kind is building AND condition (1950) is one of vacant, abandoned
AND NOT tags (any time) has art-deco
AND (tenants.name contains "Kresge" OR tenants (any time) count >= 3)
```

## Logic

| Write | Means |
|---|---|
| `a AND b` | both |
| `a OR b` | either; **AND binds tighter**, so `a AND b OR c` is `(a AND b) OR c` |
| `NOT a`, `NOT (a OR b)` | the opposite of a condition or a bracket |
| `( … )` | a group |

In the builder: each group is **All of these** (AND) or **Any of these** (OR), and can be NOT.
- **The outer level is always *all of these*.** Its *+ AND condition* adds one that must also hold. A
  query that's an OR at the top shows as one bracket inside it.
- **On a row or a group:** **AND** adds a condition that must also hold, and **OR** adds an
  alternative. In a group joined the other way, the two go in brackets of their own, as ServiceNow's
  row buttons do: OR on a row among ANDs makes *(that row OR the new one)*, and the rest stay ANDed.
- **A group's footer button** says how it joins (*+ AND condition* / *+ OR condition*). **+ Group ( )** adds brackets, and
**New criteria (OR)** starts a whole other set of conditions: pages matching either set.

Keywords (`AND`, `OR`, `NOT`, `where`) are any case.

## When: anything with a history

Most of what's on a page changes over time: its names, condition, addresses, tags, facts and links. A
condition on one of those is asked of a **window**, written in brackets straight after the field:

| Write | Means |
|---|---|
| *(nothing)* | the year you're working in: Records' *As of* year, Advanced search's "existed" end year (else this year), the API's `year` |
| `(1950)` | at any time in 1950 |
| `(1945-1960)` | at any time from 1945 to 1960 (an en dash or `to` works too) |
| `(any time)` | at any point in its history (`ever` works too) |

A page matches if one of its records in that window does: `condition (1950) is vacant` is every page
that was vacant at some point in 1950, even if it was abandoned by December. Show matching and Filter
out in Records leave the When blank, so they match what the grid shows.

## Fields

| Field (text name) | Kind | History | Notes |
|---|---|---|---|
| `name` | text | yes | any name it had then, or its title |
| `title` | text | | the page's name now |
| `kind` | one of the kinds | | |
| `district_type` | one of the district types (city, historic district, neighborhood…) | | |
| `condition` | one of the conditions | yes | |
| `address` | text | yes | as shown (*577 Washington Street*), or as written in the source |
| `street` | text | yes | any name the street had |
| `house_number` | number | yes | |
| `tags` | tags | yes | a tag includes its sub-tags; values are tag slugs |
| `shape` | | yes | only *is empty* / *is not empty* |
| `footprint_area` | number | yes | square feet its shape on the map covers; empty for a street's line or a pin. `footprint_area > 5,000 sq ft` works too |
| `existed` | date | | its lifespan overlaps |
| `start`, `end` | date | | built / founded / born, and demolished / closed / died |
| `confidence` | one of confirmed, probable, approximate, speculative, disputed | | of the lifespan |
| `summary`, `article` | text | | |
| `article_status` | one of the article statuses | | |
| `article_words` | number | | |
| `banners` | banner templates (`custom`: a page's own) | | |
| `inside` | a building | | its spaces, and theirs |
| `slug` | text | | |
| `private` | yes / no | | |
| `media_type` | one of the media types | | |
| `creator`, `rights` | text | | a media page's |
| `sources` | sources | | cited to any of these (source ids) |
| `citations`, `uncited` | number | | how many of its records are cited / uncited |
| `created`, `updated` | date | | the page made, last edited |
| `edited_by` | `me`, or a person's id | | made or changed it |
| each fact (`floors`, `architect`…) | number or text | yes | by its key; `fact_<key>` if the key is taken |
| each link, both ways | pages | yes | named after the link: `occupies`, `tenants`, `parts`, `part_of`, `depicts`, `depicted_in`, `designed_by`… and `links` (any kind) |

The builder lists every field this site has, grouped. Choices take their id (`under_construction`)
or their label (`"Under construction"`); pages are named by slug.

## Operators

| Field kind | Operators |
|---|---|
| text | `is`, `is not`, `contains`, `does not contain`, `starts with`, `ends with`, `matches` (close spellings), `matches pattern` (a regular expression, any case), `is one of`, `is not one of`, `is empty`, `is not empty`; and by **length**: `<`, `<=`, `>`, `>=`, `=` a number (below) |
| number | `=`, `!=`, `<`, `<=`, `>`, `>=`, `between 3 and 7`, `is empty`, `is not empty` |
| date | `in 1925` (or `1920s`, `May 1925`, `c. 1950`), `not in`, `before`, `after`, `between 1920 and 1930`, `in the last 30 days` (created / updated), `is empty`, `is not empty` |
| one of a list | `is`, `is not`, `is one of`, `is not one of`, `is empty`, `is not empty` |
| several (tags, banners, links, sources) | `has a, b` (any of them), `has all of`, `has none of`, `is empty`, `is not empty`, `count >= 3` (`>`, `=`, `<=`, `<`) |
| links also | `where ( … )`, `count >= 3 where ( … )`, and `field.other contains …` for one condition |

**Comparing text by length.** `<`, `<=`, `>`, `>=` and `=` with a number compare how long the text is.
The article and the summary count **words**; everything else (names, addresses, creator…) counts
**characters**. No text at all is length 0:
- `article < 60`: articles under 60 words, and pages with no article yet
- `summary >= 5`: summaries of five words or more
- `title > 40`: long titles (in characters)
- `name (any time) < 4`: a name, at some point, of under four characters

`title = 10` is a length; `title = Hotel` is the same as `title is Hotel`.

**Comparisons in words.** Anywhere a comparison fits, these phrasings work as well as the symbols:
- `is less than`, `less than`, `fewer than`, `shorter than`, `under` mean `<`
- `is at most`, `no more than` mean `<=`
- `is more than`, `greater than`, `longer than`, `over` mean `>`
- `is at least`, `no less than` mean `>=`
- `exactly` means `=`

So `article is less than 60` and `floors is at least 3` both work. On dates they mean before and after
(`start < 1920`). On tags, banners and links they count (`tags < 2`, `tenants more than 1 where (kind is
organization)`).

**Not** includes nothing: `condition is not vacant` and `NOT condition is vacant` both include pages
with no condition recorded then. To leave those out, add `condition is not empty`.

## Links: looking into the linked pages

A link field can ask about the pages at its other end, with any field of theirs:

```
tenants.kind is organization                       one condition (a dot)
tenants (any time) where (name contains Kresge AND start before 1930)
parts count >= 3 where (condition is vacant)       a building with 3+ vacant spaces
depicted_in (any time) is empty                    nothing shows it yet
```

A When before the dot applies to the link (`tenants (1950).name …`: its tenants in 1950); one inside
the brackets applies to the linked page's own field.

## Values

- a word or number: `building`, `3`, `art-deco`
- a quoted phrase, for anything with spaces next to keywords, commas or brackets: `"Hotel and Spa"`
- lists are separated by commas: `is one of vacant, abandoned`
- dates as you'd write them: `1925`, `1920s`, `May 1925`, `c. 1950`

## Old links

Links from before queries (`?kind=building&has_tags=unset&banner=stub`) still work: they're read as
the query they mean, and the address bar shows it.

## As JSON

The builder's tree, which `POST /api/query` and the database take:

```json
{ "t": "g", "join": "and", "items": [
  { "t": "c", "field": "kind", "op": "eq", "value": "building" },
  { "t": "c", "field": "condition", "op": "in", "value": ["vacant", "abandoned"], "when": { "from": 1945, "to": 1960 } },
  { "t": "c", "field": "tags", "op": "has", "value": ["art-deco"], "when": { "ever": true }, "not": true },
  { "t": "c", "field": "rel:occupies:in", "op": "where",
    "where": { "t": "g", "join": "and", "items": [{ "t": "c", "field": "name", "op": "contains", "value": "Kresge" }] } }
] }
```

Field ids in JSON: the text names above, except facts (`fact:<key>`) and links (`rel:<type>:out` /
`rel:<type>:in`). Operator ids: `eq`, `ne`, `contains`, `not_contains`, `starts`, `ends`, `matches`,
`pattern`, `in`, `not_in`, `empty`, `not_empty`, `lt`, `le`, `gt`, `ge`, `between` (with `value2`),
`before`, `after`, `last`, `has`, `has_all`, `has_none`, `count` (with `cmp`: `ge` `gt` `eq` `le` `lt`),
`where` (with `where`). For dates the app adds the range each value covers (`lo`, `hi`).

## Records: the rest of the list

- **Breadcrumbs** above the grid show the query: *All › Kind is Building › Condition (1950) is Vacant*.
  Click one to keep the conditions up to it; × takes out just that one; *All* clears them.
- **Right-click a cell** (or select it and press Shift+F10): *Show matching*, *Filter out*, *Show before /
  after* (dates), *Edit*, *Group by*, *Copy value*.
- **Click a column heading:** sort, group by, filter on it, *Missing*, hide it. The *Page* heading
  groups by kind or article status.
- **Group by** puts every matching page under its value of that column then, with a count for each
  group; groups collapse one at a time or all at once.
- **Saved filters** keep the conditions, columns, sort and grouping, for you (*Me*) or every admin
  (*Everyone*). The ready-made ones are queries too: open one and change it in the builder.
  Opened on a subset (pages picked in the workbench, or the spaces inside a building), a saved or
  ready-made filter narrows that subset rather than showing the whole site; saving one doesn't keep
  which pages were picked.
