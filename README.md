# Decaynet

**A time-machine map and community wiki for any place's history.** It was built for Gary, Indiana and the Calumet Region (the demo data), but you can run one for Detroit, a whole country, or the world.
Drag a slider from 1890 to today and watch streets get laid out, buildings rise, change hands, empty out, burn and disappear. Every place, person, business, photo and event is a wiki page, and every fact on it has a date, a confidence level and a source.

![The time-machine map in 1955, with City Methodist Church selected](docs/images/map-1955.png)

Built with **SvelteKit 2 / Svelte 5**, **Supabase** (Postgres 17 + PostGIS, Auth, Storage) and **MapLibre GL**. Licensed **AGPL-3.0-or-later**.

---

## Contents

- [What it does](#what-it-does)
- [Quick start with Docker](#quick-start-with-docker)
- [Local development](#local-development)
- [Starting your own region](#starting-your-own-region)
- [Guides](#guides)
  - [Reading the map](#reading-the-map)
  - [Adding and editing pages](#adding-and-editing-pages)
  - [Private pages (drafts)](#private-pages-drafts)
  - [Buildings, spaces and tenants](#buildings-spaces-and-tenants)
  - [Tracing from a scanned map (workbench)](#tracing-from-a-scanned-map-workbench)
  - [Vitro: old photos in the 3D city](#vitro-old-photos-in-the-3d-city)
  - [When a whole area's layout changed](#when-a-whole-areas-layout-changed)
  - [Importing GIS data](#importing-gis-data)
  - [Banners: stubs, warnings and notices](#banners-stubs-warnings-and-notices)
  - [Spreadsheets: a block's businesses at once](#spreadsheets-a-blocks-businesses-at-once)
  - [Whole pages as JSON: export, import, research agents](#whole-pages-as-json-export-import-research-agents)
  - [Records: many pages at once, as of a year](#records-many-pages-at-once-as-of-a-year)
  - [Starter pages from OpenHistoricalMap & Wikidata](#starter-pages-from-openhistoricalmap--wikidata)
  - [Anonymous tips](#anonymous-tips)
  - [Administration](#administration)
  - [Keeping quality up](#keeping-quality-up)
- [How the data model works](#how-the-data-model-works)
- [Uploads: photos, video and size limits](#uploads-photos-video-and-size-limits)
- [Configuration reference](#configuration-reference)
- [Project layout](#project-layout)
- [About the demo data](#about-the-demo-data)
- [Roadmap & contributing](#roadmap--contributing)
- [License](#license)

---

## What it does

| | |
|---|---|
| ![1995: the same blocks after decline](docs/images/map-1995.png) | **Time machine.** Everything on the map is folded to the year on the slider: names, shapes, condition (active → vacant → abandoned → ruin → demolished), occupants and nearby events. The modern basemap fades as you go back. |
| ![A building page](docs/images/entity-page.png) | **A wiki page for everything**, with prose, a dated timeline of every fact, connections, tags, spaces and tenants, photos, footnoted sources and a "snapshot as of year X" box. |
| ![Tenants inside buildings](docs/images/map-spaces.png) | **Real building footprints** with **spaces inside them** (storefronts, suites, halls). Tenants occupy spaces over time, and at high zoom the map labels each space with who was there that year. |
| ![The workbench](docs/images/workbench-trace.png) | **Editor workbench.** On the same map, a window per step: pin a scanned Sanborn sheet over it for the session, compare it with the data, and trace footprints and streets from it. Also bulk changes to a selection (box or lasso) and GeoJSON import. |
| ![Vitro: a 1950 aerial against the 3D map](docs/images/vitro-viewer-swipe.jpg) | **Vitro.** Put an old photo where it was taken: the site's own map of that year, raised in 3D with its labels and streets, is drawn from the photo's camera, so you can lay it over the photo, fade or swipe between them, and move the slider to see what changed. Only the camera is kept, as a fact on the photo's page. **Save as image** makes a picture to share, with a numbered key to every building in shot. |
| ![Import preview](docs/images/import-preview.png) | **Live import from OpenHistoricalMap and Wikidata.** Pick an area, fetch, and review a preview of every page that would be created or filled in before anything is written. |
| ![The tip form](docs/images/tip-form.png) | **Anonymous tips.** Guests can send what they know, with optional photos and a map pin. Optional captcha, IP policy and rate limiting; editors review tips in a queue. |

Also included:
- tags with sub-traits (*Business type › Food & drink › Restaurant › Soul food*)
- article status tracked over time
- recent changes and full history
- a roles × permissions matrix
- site settings editable in the browser
- maintenance queues computed from the data
- wiki-style banners (*This page is a stub*, *Needs sources*…), reusable or one-off
- a table of contents on every long page
- export of any set of pages as JSON or CSV, and import of whole pages (articles and facts) that won't duplicate what's there: made for scripts and research agents, with a JSON Schema and an OpenAPI description ([docs/agents.md](docs/agents.md))

---

## Quick start with Docker

The default `docker-compose.yml` is **self-contained**: it runs Decaynet *and* a self-hosted Supabase (Postgres 17 + PostGIS, Auth, REST and Storage behind the Kong API gateway). It uses prebuilt images (`ghcr.io/cthulhuonice/decaynet`, `…/decaynet-migrate`, published by CI from `main`) and needs **no bind mounts, no build step and no extra files**, so it works the same from the command line or as a **Portainer** stack.

### 1. Generate secrets (once per site)

Run either of these, or open [`docs/generate-secrets.html`](docs/generate-secrets.html) in a browser (works offline):

```bash
docker run --rm ghcr.io/cthulhuonice/decaynet:latest generate-secrets
# or, from a checkout:  node docker/generate-secrets.mjs
```

The output is `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANON_KEY` and `SERVICE_ROLE_KEY` lines. Keep them private: the service-role key bypasses all access rules. Keep a copy too, because changing them later means resetting the database volume.

### 2a. Deploy with Portainer

1. **Stacks → Add stack**, name it e.g. `decaynet`.
2. Choose either:
   - **Repository:** URL `https://github.com/CthulhuOnIce/Decaynet`, reference `refs/heads/main`, compose path `docker-compose.yml`. Portainer can re-pull and redeploy on updates.
   - **Web editor:** paste the contents of [`docker-compose.yml`](docker-compose.yml).
3. **Environment variables → Advanced mode**, then paste the secrets plus:
   ```
   ORIGIN=https://history.example.org          # public URL of the site (app, port 3000)
   SUPABASE_PUBLIC_URL=https://api.history.example.org   # public URL of Supabase (kong, port 8000)
   SEED=0                                      # 1 = load the Gary, Indiana demo
   ADMIN_EMAIL=you@example.org                 # optional: creates the first admin on start
   ADMIN_PASSWORD=a-long-password              #   (leave both out to use the setup wizard)
   ```
   For a quick local try, `http://<server-ip>:3000` and `http://<server-ip>:8000` work too.
4. **Deploy the stack.** On first boot Postgres initialises (up to a few minutes on small machines), then Auth and Storage start, `migrate` applies the schema and **exits with code 0** (that's expected; it reruns harmlessly on every redeploy), and finally `app` and `kong` go healthy.
5. **Create the first admin**, in one of two ways (see [First admin](#first-admin)):
   - **Environment:** with `ADMIN_EMAIL` and `ADMIN_PASSWORD` set, that account exists as soon as the app starts. Sign in with it.
   - **Setup wizard:** otherwise, opening the site takes you to `/setup`. Enter the **setup code** from the app container's logs (*Containers → decaynet-app → Logs*), create your account and name the site.

### 2b. Deploy from the command line

```bash
mkdir decaynet && cd decaynet
curl -O https://raw.githubusercontent.com/CthulhuOnIce/Decaynet/main/docker-compose.yml
docker run --rm ghcr.io/cthulhuonice/decaynet:latest generate-secrets > .env
docker compose up -d                            # http://localhost:3000
docker compose logs app | grep -A4 "setup code" # the /setup code (or set ADMIN_EMAIL/ADMIN_PASSWORD in .env first)
```

To build the images from a checkout instead of pulling them:
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

### What runs

| Service | What it is | Port | Health |
|---|---|---|---|
| `app` | Decaynet (SvelteKit, adapter-node) | `3000` | `/healthz` (app + database) |
| `kong` | Supabase API gateway; browsers call it for sign-in and uploads | `8000` | `kong health` |
| `db` | Postgres 17 + PostGIS (Supabase image), `db-data` volume | `127.0.0.1:5432` | `pg_isready` |
| `auth` / `storage` | Supabase Auth (GoTrue) / Storage (`storage-data` volume) | internal | HTTP probes |
| `rest` | PostgREST | internal | none: the image has no shell, so it shows as plain "Up" |
| `migrate` | One-shot schema migrator (+ demo seed when `SEED=1`) | | exits 0 when done |

Every health check probes `127.0.0.1`, not `localhost`: inside containers `localhost` can resolve to IPv6 `::1`, where these services don't listen, which used to leave the stack stuck as *unhealthy*. Generous start periods cover slow first boots.

### First admin

A new site has no accounts. Pick whichever suits you:

| Method | How | Good for |
|---|---|---|
| **Environment** | Set `ADMIN_EMAIL` + `ADMIN_PASSWORD` (optional `ADMIN_NAME`). On start, if the site has no admin, that account is created (or, if it already exists, promoted). | Portainer / unattended installs |
| **Setup wizard** | Open the site; it redirects to **`/setup`** until an admin exists. Enter the setup code, create the admin, name the site, then continue to Site settings. | Clicking through it like other wikis |
| **Fixed setup code** | Set `SETUP_TOKEN=…` to choose the code yourself instead of a random one printed in the logs. | Multiple app replicas, scripted installs |

![The setup wizard](docs/images/setup-wizard.png)

**Why a code?** Without one, whoever reached a fresh site first could make themselves admin. When the app has its service key (always the case in the Docker stack), it also tells the database to stop promoting the first sign-up. So even a direct sign-up through the Auth API before setup only gets the default role. The code is printed on every start until setup is done:

```
================================================================
  Decaynet setup: no admin account yet.
  Open https://history.example.org/setup and enter the setup code:

      K7QD-M2XP-9HTA
================================================================
```

Notes:
- The environment variables only act while the site has **no admin**. Changing `ADMIN_PASSWORD` later does **not** change the password; use *Account → Password*.
- Development without a service key keeps the old behaviour: the first account to sign up becomes admin (and `/setup` is a plain sign-up form).

### Production checklist

- **Hostnames:** put both public URLs behind HTTPS (a reverse proxy such as Traefik, Caddy or Nginx Proxy Manager: `history.example.org` → `app:3000`, `api.history.example.org` → `kong:8000`), then set `ORIGIN` and `SUPABASE_PUBLIC_URL`. Browsers talk to Supabase directly for sign-in and uploads, so it needs its own public URL.
- **Real visitor IPs for tips:** behind a reverse proxy, set `ADDRESS_HEADER=X-Forwarded-For` (and `XFF_DEPTH` to the number of proxies, default 1).
- **Compression:** the app gzips its own pages, page data and JSON (the map's data shrinks about seven times), and its scripts and styles are precompressed; a proxy that compresses as well leaves those alone. Tiles and uploads come from `api.…` (Supabase), so compressing JSON there is up to the proxy.
- **Email:** set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL` and `MAILER_AUTOCONFIRM=false` for confirmation emails, password resets and magic links. Without SMTP, new accounts are confirmed immediately.
- **Backups:** `docker exec <db-container> pg_dump -U postgres postgres > backup.sql`, plus the `storage-data` volume (uploaded media).
- **Pin versions:** set `DECAYNET_IMAGE` / `DECAYNET_MIGRATE_IMAGE` to a tag such as `ghcr.io/cthulhuonice/decaynet:0.2.0` (or `:sha-…`) instead of `latest`.
- **Basemap:** the default modern basemap is the public OpenStreetMap tile server, which is fine for light use. For real traffic, set your own tile URL in Site settings ([OSM tile policy](https://operations.osmfoundation.org/policies/tiles/)).
- **Forks:** CI publishes to `ghcr.io/<your-account>/decaynet`. New GHCR packages may start **private**; make them public under *GitHub → Packages → Package settings*, or log Portainer in to `ghcr.io` (*Registries*). Then point `DECAYNET_IMAGE` / `DECAYNET_MIGRATE_IMAGE` at them.

### Troubleshooting

- **`migrate` shows "Exited (0)"**: normal. Non-zero means the schema failed to apply; check its logs.
- **New features give a 503, or menu entries are missing, and admins see "The database is behind this version of Decaynet"**: the app image was updated but the migrate step didn't run. Re-run it (`docker compose pull && docker compose up -d`, or `docker compose -f docker-compose.external.yml run --rm migrate` with your own Supabase), then reload. `/healthz` shows `schema.have` (newest migration applied) and `schema.need`.
- **`app` unhealthy**: open `http://<host>:3000/healthz`. `db` in the JSON shows the database error, often a wrong `ANON_KEY`/`JWT_SECRET` pair (regenerate all four together).
- **`manifest unknown` when pulling**: the requested tag doesn't exist (yet). Check the tags at *GitHub → Packages → decaynet*, wait for the *Docker images* workflow to finish, or pin a tag that exists, e.g. `DECAYNET_IMAGE=ghcr.io/cthulhuonice/decaynet:sha-1c1e224` and `DECAYNET_MIGRATE_IMAGE=ghcr.io/cthulhuonice/decaynet-migrate:sha-1c1e224`.
- **`unauthorized` / `denied` when pulling `ghcr.io/…`**: the package is private (see *Forks* above). Build locally with `docker-compose.build.yml` meanwhile.
- **Docker Hub rate limits** when building: set `NODE_IMAGE=public.ecr.aws/docker/library/node:22-alpine` and `PG_IMAGE=public.ecr.aws/docker/library/postgres:17-alpine`. Supabase images already come from Supabase's `public.ecr.aws` mirror.
- **TLS-intercepting proxy** when building: `docker build --secret id=ca,src=/path/to/ca.pem .`

### Using Supabase Cloud (or another existing Supabase) instead

`docker-compose.external.yml` runs only the app (and an optional migrator) against a Supabase you already have. It also works in Portainer the same way:

1. In Supabase, copy the project URL, `anon` key and `service_role` key (Project Settings → API), plus the Postgres connection string (Project Settings → Database). Add `https://YOUR-SITE/auth/callback` to Authentication → URL Configuration.
2. Set `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` and `ORIGIN`.
3. Run:
   ```bash
   docker compose -f docker-compose.external.yml --profile tools run --rm migrate
   docker compose -f docker-compose.external.yml up -d app
   ```

The migration runner records versions in the same table the Supabase CLI uses, so `supabase db push` and the container can be mixed.

## Local development

Requires Node 20+ and Docker (for the local Supabase stack).

```bash
npm install
npx supabase start          # database, auth, storage + migrations + Gary demo data
                            # (npx supabase db reset --no-seed for an empty site)
cp .env.example .env        # paste URL, anon key and service-role key from `npx supabase status`
npm run dev                 # http://localhost:5173
```

| Command | |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run check` | Type-check (svelte-check) |
| `npm run build && node build` | Production build (adapter-node) |
| `npm run db:reset` | Rebuild the local database from `supabase/migrations` + `supabase/seed.sql` |
| `npm run db:types` | Generate TypeScript types from the database |

---

## Starting your own region

Nothing about Gary is built into the code or the schema; Gary is only the optional demo seed. To run a **Detroit Decaynet**, a country-wide one, or a **global** one:

1. **Start empty.** Leave `SEED=0` (the default), or run `npx supabase db reset --no-seed` in development.
2. **Create the first admin** with the [setup wizard or `ADMIN_EMAIL`/`ADMIN_PASSWORD`](#first-admin). A setup banner then points you to the next steps.
3. **Admin → Site settings → Region & map:**

   ![Setting up a Detroit site](docs/images/admin-region.png)

   - **Find a place** (e.g. "Detroit, Michigan"), pan or zoom, then **Use this view as the default**.
   - **Limit panning to this view** to keep visitors in your region, or choose **No limit** / **Whole world** for a global site.
   - Set the **default year** and the **earliest year on the slider** (a global site might use 1500; a city founded in 1701 might use 1700).
   - **Units** (metric / imperial), **address format** (`123 Main Street` or `Hauptstraße 123`) and **content language** (used for Wikidata and OpenHistoricalMap names and for place search).
   - **Site name, tagline, region and About text** appear in the header, page titles and About page.
4. **Admin → Vocabulary** (moderators): rename or add the words your region needs.
   - kinds of page, conditions and their colours, relationship and event types;
   - attributes and their **units and currencies** (e.g. height in m, cost in EUR, a heritage-register number);
   - article statuses and tag facets.

   Entries the code relies on are marked • and can be relabelled but not deleted.

   ![Vocabulary editor](docs/images/admin-vocabulary.png)
5. **Seed pages** for your area with [Import from OpenHistoricalMap & Wikidata](#starter-pages-from-openhistoricalmap--wikidata). Both cover the whole world. A downtown Detroit import, for example, proposed 967 pages: landmark buildings with architects, heights, styles and National Register numbers, plus streets, rail, events and businesses.

   ![Importing downtown Detroit](docs/images/import-detroit.png)
6. **Add your own eras and topics** on the Tags page (e.g. *Era › Arsenal of Democracy*), then start writing.

![A Detroit site, freshly set up and imported](docs/images/map-detroit.png)

At country or world scale, the map only fetches what's in view (plus a margin) as you pan, so it stays fast however much has been mapped.

## Guides

### Reading the map

![Filtering the map by tag: every entertainment venue standing in 1955](docs/images/map-tag-filter.png)

- **Year slider:** drag it, use ←/→ (Shift for a decade), or press ▶ to play history forward. The amber ticks above the slider show when things happened.
  - **Right-click ▶** (or hold it on a touch screen) for the playback options:
    - how long each year stays on screen (0.1–3 s, or *Fast*, *Normal*, *Slow*, *Very slow*);
    - steps of 1, 2, 5 or 10 years, forward or back;
    - a range of years to play, with *From [this year]* and a *Loop* option;
    - *Linger on eventful years* (3× as long on the years with amber ticks) and *Skip quiet years*;
    - *Wait for the map to draw each year* (on by default): a year's pause starts once the map has drawn it, so on a slow connection no year flashes past undrawn.
  - The options are kept in your browser, and *Reset* puts them back.
- **In 3D:** the map opens tilted, with buildings raised to their height in the year shown (see [The 3D city](#vitro-old-photos-in-the-3d-city)). Tilt or turn it with right-drag (Ctrl-drag, or two fingers on a touch screen) or the compass. The **2D / 3D** button under the zoom buttons lays the buildings flat and the map level, or raises them again; the choice is kept in your browser.
- **Click anything** to see it *as of that year*: its name then, its condition, address, tenants, connections and photos. Links in the panel jump to other pages at the same year.
- **Colours** show condition: green for active, amber for declining or vacant, rust for abandoned, dark red for ruin. Water, streets and roads (highways, rail lines) that are simply in use keep their own colour; only a change, such as a vacated street, shows its condition colour. *Ghosts* (dashed outlines) are places already gone by the chosen year.
- **Menus and windows.** The map fills the screen, and everything else opens over it from the menu bar, as on a desktop: drag a window by its title, resize it by its edges, roll it up, close it (<kbd>Esc</kbd> closes the one in front). What you leave open is there next time. *Window → Tidy up* lines them up.
  - **Articles** and lists open in windows too, and links in them stay in the window (‹ goes back). ⧉ in the title bar opens the page full screen at its own address, which is the link to share; so does Ctrl-click, or turning off *Window → Open pages in windows*.
  - **On a phone** a window is a sheet at the bottom, with the map still in view above it: pull it up to read, down to see the map. Back closes it, and the menus are under ☰.
- **Find, and the View menu:**
  - **Find in 1945–1950**: search what was there in the slider's year and the five before, by the names and addresses it had then. Type "Gary Arcade" with the slider at 1950 and the building comes up under that name, with its later name beside it, and anything already gone by the year is marked *gone*. Click a result to fly to it. The years follow the slider, and *More filters* opens advanced search with the same words and years;
  - toggle kinds (streets, buildings, spaces, water…);
  - choose how the modern street map (OpenStreetMap) behaves (*fade with time*, *always*, *hidden*);
  - lay an **aerial photo** over it: Lake County, Indiana's own flights (1978 and 1980 in black and white, 1998, 2005, 2008, 2013, 2018, 2023, 2025 and 2026, from the county's GIS), Indiana's statewide orthophotos from IndianaMap (newest 2022–2025, 2016–2019, 2011–2013, 2005, 1998 and, for six southwestern counties only, 1976–1979; public domain, up to 3–6 inches a pixel), the USGS National Map's imagery anywhere in the US, old maps saved from the workbench, or any layer the site adds (see [Base layers](#base-layers)). *Match the year* shows the newest one flown by the slider's year that has photos of where the map is; one with none there says so. Indiana's are offered when the site's map is in Indiana. The choice and its strength are kept in the browser;
  - switch each type of district (cities, historic districts, neighborhoods…) on or off;
  - filter to things carrying a tag, including its sub-traits.
- **Events ±5 years** appear as glowing dots and in a list. Things fade with distance in time.
- **Districts have types:** city, historic district, neighborhood, ward or subdivision, chosen on the district's page (*Edit facts*).
  - **On the map:** each type has its own colour, outline (solid, dashed or dotted), weight, fill and label size, shown in a key under *Districts*. Change them, or add types, in *Admin → Vocabulary → District types*.
  - **Nested areas:** bigger areas are drawn behind smaller ones, so a click goes to the smallest thing under it: a neighborhood rather than the city around it, a building rather than its site.
  - **Labels:** each district's name is written once, however big it is.
  - **In imports and exports:** a page bundle's `district_type` sets a district's type (`city`, `historic_district`, or the type's name), and exports include it.
- **Share a view:** the address keeps up with the map: the year, selection, position (with its tilt and turn, in 3D), tag filter, base layer and how strongly it shows, and anything switched off. **Share** copies it (on a phone it opens the share sheet), and whoever opens it sees the same map, for example `/?y=1955&sel=…&c=-87.338,41.601,15.4,55,20&tag=entertainment`. Opening someone's link doesn't change your own saved choices.
- **Advanced search** (`/search/advanced`, linked from the search page) combines any of these filters. The whole search is in the URL, so a link brings it back:
  - **Text** in names (every name a page had), addresses, summaries or article text. It can match *fuzzy* (close spellings and parts of words: "Hotl Gary"), *contains*, *starts with* or *exactly*. An address with a house number only matches that number.
  - **Kind**.
  - **When:** *existed between* two years, with a *time machine* shortcut (a year and the five before). Within the years, names and addresses are matched as they were then, and each result shows its name and condition then.
  - **More conditions:** the same condition builder as Records, in a simpler form (no NOT or brackets in the builder, though the text form takes them). Each row is a field, a When, an operator and a value: condition in a year, tags, banners, what a page lacks, facts in a range, an address on a street between house numbers, article status, links (*tenants › name contains Kresge*)… See [docs/query.md](docs/query.md).
  - **Sort** by best match, name, oldest, gone first or recently edited. Results come 50 a page, each with a link to it on the map in that year, and **Open in Records** takes the whole search to Records as one query. On a phone the filters fold away once there are results.
- **Search** matches historic names too: "Genesis Towers" finds Hotel Gary. It also finds street addresses: "577 Washington St" lists the buildings at that address, links to their pages and jumps to them on the map. Addresses the wiki doesn't know yet are geocoded from OpenStreetMap, with a *Create a page here* shortcut that carries the address and map point onto the new page. The map's *Find* box does the same under *Where it is today*. Highway addresses work however they're written (*326 E US Highway 20* is looked up as OSM names it, *US 20*), places near the site come first, and where OpenStreetMap has the road but not the number, as along most highways, you get the road, marked *the number isn't mapped*. When the address can't be found at all, search for its **coordinates** instead, in the search bar or the map's *Find* box: decimal degrees (`41.7123, -86.8912`), degrees with minutes and seconds (`41°42'44"N 86°53'28"W`, `N 41° 42.738 W 86° 53.472`), WKT or GeoJSON points, or a link copied from Google Maps, OpenStreetMap or Apple Maps. It goes to the spot and drops a pin, with *Create a page here*. A bare pair is read latitude first; if the other way round would also land near the site, both are offered.

### Adding and editing pages

![The structured facts editor](docs/images/facts-editor.png)

1. **Create a page** with **+ New**. Pick its kind (building, street, business, person, event…), a name, and when it began and ended. Optionally drop a point on the map.
2. **Add facts** on the page's **Edit facts** screen. Every fact has its own time window:

   | Section | Examples |
   |---|---|
   | Names over time | "Hotel Gary" 1927–1970s, then "Genesis Towers" |
   | Condition over time | Active 1926–1975 → Abandoned → Ruin (1990s) |
   | Addresses | 577 + *Washington Street* (linked to the street page, so it follows renamings) |
   | Attributes | Architectural style, floors, construction cost, population… |
   | Relations | *occupied by*, *owned by*, *designed by*, *happened at*, *depicts*… with qualifiers like `office=Mayor` |
   | Tags | *Business type › Entertainment › Movie theater*, dated if the use changed |
   | Location & shape | Footprints, centerlines, boundaries; a new shape when it moved or grew |

3. **Dates can be fuzzy.** Type them the way historians write them:

   | You type | Stored as |
   |---|---|
   | `1926` | the year 1926 |
   | `1920s` | the decade, so it counts for all of 1920–1929 |
   | `c. 1926`, `1926?` | 1926, marked *approximate* |
   | `May 1926`, `1926-05` | the month |
   | `May 12, 1926`, `1926-05-12` | the day |

   Leave **Until** blank if something is still true.
4. **Give conditions context.** A condition (vacant, closed, abandoned…) can have an optional **description**, shown under it on the page timeline and the city *Timeline*: "Closed after the 1953 fire; the owners moved to Chicago." The *internal note* on every fact stays for editors. To fix a fact, open its **Edit** under the fact rather than deleting it and adding it again: a condition can change to another condition, a name and an attribute's value can be corrected, and every fact's dates, confidence, citation and note can be edited there.
5. **Cite it.** Pick a source on any fact, with a page or frame number, or choose *+ New source…* to create one right there for that page. In an article, the **Cite** button inserts a numbered footnote the same way. Sources used across many pages (a city directory, a Sanborn atlas) belong in the shared library on the **Sources** page; a page's own source can be shared later with *Add to library*. Mark uncertain facts *approximate*, *speculative* or *disputed*.
6. **Write the article** with **Edit article** (Markdown). Link pages with `[[slug]]` or `[[slug|label]]`; links to pages that don't exist yet show red. Set the article status (stub → draft → needs sources → needs review → good) and add an edit summary. Headings (`## Early years`) make the page's **Contents** box: the article's headings and the page's own sections (spaces, timeline, connections, media, sources), numbered, with the one you're reading marked; each heading can be linked to (`/e/hotel-gary#early-years`). A banner can go where it's written: `{{stub}}` on a line of its own (see [Banners](#banners-stubs-warnings-and-notices)).
7. **Add media** with **+ New → Media** (or *More → Add media* on the page it shows, which fills in *depicts*). A photo has three dates: when it was taken, the period it shows, and when it was added.
   - **A row for each file:** drop or choose many files (or add links), and each gets a row in a table with its own **title** (from the file name), **date**, **depicts** (the pages it shows), **author**, **rights**, **citation** and **location** (where the camera stood). Under *⋯*: its type, caption, tags, the period it shows if not when it was taken, and which way the camera faced.
   - **Set for all:** the row above the files takes a value for any column and copies it into every row (*↓ all*), where each can still be changed. Nothing is shared without being shown on its row.
   - **What the file knows is offered, never filled in by itself:** a JPEG's or video's date (*1987-06-02: use*: a scan's date is when it was scanned), and a photo's GPS position and direction (*The photo says 41.60083, -87.33833: use*).
   - **Location** takes coordinates or a map link (Google, OpenStreetMap…), or click it on a map with *Map…*.
   - **New source…** adds one to the source library (and, ticked, cites it on every row).
   - **Video and audio** upload the same way. A video is added as a *video* and a recording as *audio* (each row's type can be changed under *⋯*). A video's thumbnail is a frame from its start, and the date a phone or camera recorded in an MP4 or MOV is offered like a photo's. Each file shows how far its upload has got.
   - **YouTube videos** (as a source's link or a media page's link): the Internet Archive saves the page but often not the video, so they're also looked up on [PreserveTube](https://preservetube.com), which keeps the video itself. Once it's there, **video copy** shows beside the link (and *Video copy (PreserveTube)* on a media page). PreserveTube only saves when a person asks (a captcha), so editors get **Save video on PreserveTube ↗**: it opens PreserveTube's save page, and the site looks for the copy over the next hour (and daily after that, in the background sweep) and links it once it's saved. Also linked: *Ghostarchive*, to look for a copy there. Turned off with the archiving setting in *Admin → Site settings*.
   - **Added as a link?** A photo linked from another site (not uploaded) is saved to the Internet Archive in the background, like source links, and its page shows **Archived copy** beside **Original link**. If the link dies, the photo is shown from the archive everywhere it appears (its page, thumbnails on the map, galleries, Records, print, Vitro), and its page says so. A changed link is saved again; the background sweep retries failures daily. Turned off with the sources' archiving, in *Admin → Site settings*. Share links (Google Drive, Dropbox…) aren't sent, since archiving would make them public.
   - **Fix it later:** on a media page, *Edit details* changes its type, creator, rights or link, and can replace the file. For many at once, use [Records](#records-many-pages-at-once-as-of-a-year) with *kind: media*.

### Two things in one page, or the wrong kind? Duplicate

*More → Duplicate…* makes a **new page** next to the original and copies it; **the original isn't changed**.

- **Exact copy** (the default): everything but map and Wikidata ids. Use it when one page holds two things, like a building demolished and another built on the same spot (the timeline cleanup flags that case). Then remove the second building's facts from the original and the first one's from the copy.
- **As another kind**: for pages created as the wrong thing: a "building" that is really the business inside it, a site that is a building, an event created as a place. It copies everything that fits: name, summary, lifespan, other names, tags, facts that apply to the new kind, links, the article (as its first revision) and the sources made for the page (citations point at the copies). **The original isn't changed**; review the copy, then delete the original or keep both.

When a place becomes an occupant (building → organization, person or event), its footprint, addresses, conditions and place links stay with the place, and the new page is linked to it: it *occupies*, *lived at* or *happened at* the original for its lifespan. An occupant becoming a place is linked the other way. Map and Wikidata ids stay with the original, since each belongs to one page. Media pages can't be duplicated as another kind.

### One place entered twice? Find duplicates, and merge their links

- **Admin → Duplicates** lists pairs of pages (buildings by default; any kind of place) whose footprints overlap *too much* while both stood: by default the overlap covers at least 60% of the larger footprint (so most of both), for at least 50% of the shorter lifespan (both adjustable). A smaller place inside a bigger one, like a neighbourhood in its city, isn't a duplicate. Neighbours traced a little wide clip each other by a few percent, so they aren't listed; nor is a building replaced by another on the same lot, since they never stood together. Each pair shows both outlines, the years both stood, *On the map*, and *Merge into the first / second…*. *Not duplicates* hides a pair for good (tick *Include pairs marked not duplicates* to see them again, and undo).
- **Merge relations, then delete** (*Edit facts → Danger zone*, beside plain *Delete*): every link to or from the page (what it's in, its tenants, the photos that depict it…) moves to the page you pick, with its dates and sources; a link the other page already has isn't doubled, and one between the two goes. Then the page is deleted. It's one step: if the page can't be deleted (only moderators or its creator can), nothing is moved. Its other facts aren't moved, so copy what's worth keeping first.

### Changing a page's address

*Edit facts → Danger zone → Change address* gives the page a new slug (`/e/palace-theater` → `/e/palace-theatre`), say after a rename; *From the name* makes one from the page's name. **The old address keeps working**: it leads to the page (and to its history, facts and the rest), an import that names the page by it still finds the page, and so does a link written with it. The old addresses are listed there. Moderators can change any page's address, and others only the pages they made, as for deleting. Taking back an old address just removes its redirect; an old address of another page can be taken over (it then leads to the new page).

### Private pages (drafts)

![A private page waiting to be published](docs/images/private-page.png)

A page can be **private**: hidden from the public until it's ready. Use this for half-researched buildings, sensitive stories still being checked, or a batch of imported pages you want to review first.

- **Who can see it:** the person who created it, and roles with the **View private pages** permission (contributors and up by default; change it in *Roles & permissions*).
- **Everyone else sees nothing.** The page returns *not found*, and it's left out of the map, search, browse, the timeline, recent changes, connections from other pages and the REST API. This is enforced by row-level security in the database, not just hidden in the UI. Its article, facts, tags, shapes and history are hidden along with it.
- **Making a page private:**
  - tick *Keep private until it's ready* when creating it;
  - use **Make private** on the page or the checkbox in *Edit facts*;
  - tick *new pages private* when applying an import.
- **Publishing:** click **Publish** on the private-page banner. The page goes live and `published_at` is stamped.
- **Default for new pages:** *Admin → Site settings → Accounts → New pages start private*. This applies to pages created by hand, from media uploads, tips, the workbench and imports.
- **Finding drafts:** *Maintenance → Private drafts awaiting publication*, or *Browse → Visibility: private drafts*.

Responses that can include private pages are sent with `Cache-Control: private, no-store`, so a shared cache or CDN never serves them to the public. One limit: uploaded media files live in a public storage bucket under unguessable paths. A private media page and its metadata are hidden, but anyone who already has a file's direct URL can still open it.

### Buildings, spaces and tenants

![Dividing a footprint into spaces](docs/images/facts-spaces.png)

Buildings are polygons, not dots. To record who occupied which part:

1. Give the building a **footprint**: trace it in the workbench, or draw it under **Edit facts → Location & shape**.
2. Under **Edit facts → Spaces**, or on the workbench (Trace a new *Space* inside the building: it's added to the building it's drawn in), draw each storefront, suite or hall *inside* the footprint. Corners snap to the footprint, and a space that pokes out of every footprint the building has had by more than 2 m is rejected.
   - **Without dates**, a space takes them from the first footprint (in time) that holds it. A storefront in a wing added in 1955 starts in 1955; one in the original block starts with the building. If a later footprint leaves it out (the wing was torn down), the space ends with the last one that held it.
   - **With a From date**, the space has to fit the footprint standing then. If it only fits another one, the message says which.
   Or paste GeoJSON or KML: with several polygons (a FeatureCollection of storefronts traced in the workbench, or a MultiPolygon) **each polygon becomes its own space**. The areas are numbered on the map, with a row each to fill in:
   - **Page title**: if left blank, the space goes by its first name, then its address, then a number after the name you typed ("Storefront 3").
   - **First name** *(if different)*: recorded as the space's official name from its start. A later rename (the workbench's *Name from*) takes over from it, so the map shows each name in its own years.
   - **Address** *(its own)*: a storefront's own number, matched to the street. It lets the spreadsheet import find the storefront by address.
   - **Unit** and **floor**.

   Rows are prefilled from each feature's `name`, `first_name`, `address`, `unit` and `floor` properties. The spaces are added together or not at all: if one pokes outside the footprint, the message says which and nothing is added. The single-space form has the same optional *First name* and *Address* fields.
3. Click **+ Tenant** on a space to add who occupied it and when (a business, a congregation, a resident).

On the building's page you'll see a **floor plan** of the year shown: the footprint with each floor's spaces, coloured by whether they're let, in use or vacant, with a tab per floor (*Basement*, *Ground floor*, *Floor 2*…, by the site's floor numbering) and a "tenant in YEAR" table beside it. Click a space (or its row) to open its page; hovering one lights up the other. A space too small for its name shows a number, matching the table. **Export** it as *SVG* or *PNG* (the floor on white, with a title, scale, north arrow and a numbered key: for print or a report) or as *GeoJSON* (every floor's spaces with their names, floors, units, tenants and links, for GIS or CAD). On the map, zoom past ~16 to see spaces labelled with their tenants. Tagging a tenant (say *Food & drink*) lights up the space it occupied when you filter the map by that tag.

### Tracing from a scanned map (workbench)

The **workbench** lays a Sanborn fire-insurance sheet, an old plat or an aerial photo over the live data, so you can line things up and trace from it. It works on the site's own map (sign in as an editor): the **Workbench** menu opens a window for each step, and the **tools** at the bottom left say what a click on the map does.

- **Tools:** the hand (move the map, open places), **Select**, **Box** and **Lasso** (pick shapes to change together), and **area**, **line** and **point** (draw). The bar beside them says where you are and what's next: *4 corners · Undo · Clear · Save as new… · Save to existing…*
- **Windows stay open** while you work through a sheet or a block: *Save as new page* keeps its kind, dates and source from one shape to the next and only clears the name.
- Old `/workbench` links still work: they open the map with the right window.

> **Scans stay in your browser.** The image is opened straight from your computer and isn't uploaded, stored or shown to anyone else, unless you save it as a base layer. It disappears when you close the page. Only the shapes you trace are saved.

| 1. Pin the scan | 2. Compare | 3. Trace |
|---|---|---|
| ![Aligning a scan by its corners](docs/images/workbench-align.png) | ![Swipe comparison](docs/images/workbench-swipe.png) | ![Tracing a footprint](docs/images/workbench-trace.png) |

*(The sheet in these screenshots is a synthetic sample, not a real Sanborn map.)*

1. **Workbench → Scans & sheets…**, and choose a scan (JPEG, PNG, WebP, GIF, **JPEG 2000** or **GeoTIFF**, or a zip of them). It appears over the map with four yellow corner handles, or already in place if it's georeferenced.
   - **JPEG 2000** (`.jp2`, `.j2k`) is how the [Library of Congress](https://www.loc.gov/collections/sanborn-maps/) serves its Sanborn sheets: download the JP2 from a sheet's page and open it as it is. Browsers can't show JP2, so the workbench decodes it in your browser (OpenJPEG, in a background worker; still nothing is uploaded). A computer opens a whole sheet (about 6,200 × 7,700 px) at full resolution in about ten seconds. A sheet bigger than the browser can draw, or any sheet on a phone (about 16 megapixels), opens at a reduced resolution and says so. Alignment files record the sheet's size, so pins saved on one device line up on another. A file that ends early (a download cut short) is refused rather than shown half blank.
   - **Georeferenced imagery lands in place by itself**, as four pins you can adjust like any others:
     - **GeoTIFF** (`.tif`), for example a county's aerials or a map from Map Warper. It's read in the browser, in a background worker; a big one opens reduced to what the browser can draw, strip by strip, so it never has to fit in memory whole. One with overviews (`gdaladdo`) opens much faster.
     - **An image with a world file**: pick the JPEG, PNG or JPEG 2000 together with its `.jgw` / `.pgw` / `.j2w` / `.tfw` and its `.prj`.
     - **A zip** of either (as counties and state GIS sites hand them out).
     - The coordinate system comes from the GeoTIFF's EPSG code or the `.prj`. Built in: longitude/latitude, Web Mercator, UTM 16N, Indiana State Plane East and West (feet and metres, NAD83 and NAD27), and the InGCS county systems for Lake, Porter and LaPorte. For a world file with no `.prj`, it uses the built-in system that puts the image nearest where the map is, and says it guessed. Any other system can be pasted (an EPSG code, a PROJ.4 string, or the `.prj`'s text), and the *Coordinate system* menu re-places the scan in another.
     - **ECW and MrSID** can't be read in a browser: their decoders are proprietary and licensed. Convert them to GeoTIFF on your computer first; the georeferencing comes along. In QGIS, use *Raster › Conversion › Translate*, or run `gdal_translate -of GTiff -co COMPRESS=JPEG in.ecw out.tif`. The free desktop reader in the QGIS installers for Windows and macOS opens ECW.
2. **Align it** (its window opens by itself), either way:
   - **Drag corners:** drag each corner onto the matching street intersection; drag the blue centre handle to move the whole sheet, and the orange ⟳ handle above its top edge to turn it about its middle (hold Shift to turn in 15° steps). **Turned** shows its angle in degrees clockwise: type one in, or **0°** squares it back up. ⟲/⟳ turn it by 90°, 1° or 0.2° (or <kbd>[</kbd> and <kbd>]</kbd>, with Shift for 1°), **Flip** turns it right round, and ±2 % scales it. Lower the opacity to see the streets underneath. (In *Match pins*, the same turning controls are there until the first pin is placed; after that the pins turn it.)
   - **Match pins:** the scan opens in a window of its own beside the map, and the pin tool is picked for you (take the hand to move the map in between). Click a recognisable spot on the scan (a street corner, a church), then click the same spot on the map (map clicks snap to existing shapes); repeat. Spread pins toward the edges of the sheet. Drag any pin on either side to fine-tune; with more pins than the fit needs, each pin shows how many metres off it is, so a misplaced one stands out. <kbd>Backspace</kbd> removes the last pin.
     - **Type the street corner** instead of finding it on the map: click the corner on the scan, type `Broadway & 5th Ave` (or *and*, *at*, `/`), and the pin goes there and the map flies to it. It looks in the wiki's own streets first, by any name a street had and in the year the scan shows (so a renamed or vanished street is found under its old name). Streets mapped as centrelines or as areas both count, and so do streets that stop up to 60 m short of each other. Streets that aren't mapped as pages, or that are but don't meet, are looked up on OpenStreetMap (today's streets), the way address search does: one request a second, cached, signed-in editors only. It searches around where the map is first, then the whole site, and where the two streets come closest without meeting it looks again right there, since a long street comes back from a search in pieces. A street the wiki has (one that's gone, say) is crossed with today's other street. When there's more than one match the others are listed: click one to move the pin there. *Not right? Look on today's map too* checks OpenStreetMap even when the wiki found something.
     - **When it can't**, it says why, street by street: which one it couldn't find (with *Did you mean* and the wiki's streets named like it; click one to try it), a street that has a page but no shape on the map, or both found but not meeting, with how close they come and *Use the closest point anyway*. Whatever it did find is drawn on the map (the first street amber, the second blue; today's dashed), so the corner can be clicked there by hand.
     - **One pin is enough** to place a sheet: it jumps so that spot sits on the corner, keeping its size and turn. Then size it with the **scale bar** and turn it with the **north arrow**, or by hand: drag the orange ⟳ handle on the map, or use ⟲/⟳ 90°, 1° and 0.2° and **Flip** (180°), all about the pin. Without a scale bar, ±2 % sizes it.
     - **Scale bar** (optional): click both ends of the sheet's scale bar on the scan (or any length you know), then type how long it is, in feet, metres, yards, chains, rods or miles. Before any pins, it sizes the sheet straight away.
     - **North arrow** (optional): click its tail, then its head. The sheet turns so the arrow points north. With two or more pins it's a check instead: if the pins turn the sheet more than 2° away from the arrow, it says so.
     - **Two pins** move, turn and scale the sheet into place; with a scale bar, they only move and turn it, at the bar's scale (better when the two corners are close together). **Three or more** also correct stretch and skew. *Fit* picks one of these by hand.
3. **Compare** (*Scan & layer order…*) in *Blend* or *Swipe* mode, or hold <kbd>F</kbd> to flicker the scan off and on.
4. Enter the **year the scan shows** (*Scans & sheets*). This moves the time slider and pre-fills dates on what you trace.
5. **Cut out insets…** opens the scan beside the map, to cut out insets as sheets of their own (*Sub-maps*, below). A sheet's margins needn't be trimmed: where saved sheets overlap, the one with more map there shows (below).
6. **Save it**: *Save as new base layer…* or *Save to a base layer…* (below), or **Export the book (zip)** and the alignment file (*Scans & sheets*) to keep it yourself.
7. **Draw** with the area, line or point tool:
   - Draw over the scan you aligned, any [base layer](#base-layers) (*View → Base layer…*), or **a picture from your disk**, such as a floor plan or a photo of a fire-escape diagram, to draw rooms from: open it like a scan and drag it roughly into place.
   - Click to place vertices; they snap to existing corners. <kbd>Backspace</kbd> undoes and <kbd>Esc</kbd> clears.
   - Then **Save as new…** makes a page of it (building, street, parcel…), or **Save to existing…** gives it to a page there is.
   - A new **space** drawn inside a building goes in that building: the form shows *In Gordon's Annex (drawn inside it)* as you draw, and saving makes the space part of it, from the same date, with the **Floor** you type. **Pick another** puts it in a different building or site, and **None** leaves it on its own. If the building isn't on the map, the building or site whose footprint holds it that year is used (the smallest, where footprints overlap).
   - Pick a condition, a role (*footprint*, *centerline*…), dates and a citation.
   - Or skip the page entirely: under *Workbench → Export shapes…*, **Download** saves the shape as a `.geojson` file and **Copy** puts it on the clipboard (lon/lat, with the name, kind, role and year as properties). **Keep & draw another** sets shapes aside so you can export several at once with **Download all** / **Copy all**. Kept shapes live only in that browser tab.
8. **Save alignment file** (under *Scans & sheets*) downloads the corner positions (and the pins, scale bar and north arrow) as a small JSON file. Next time, open the same scan and choose **Load alignment** to pick up where you left off. The scan itself never leaves your computer.

**A whole Sanborn volume.** Pick all its sheets at once (or a zip of them) and they open as a **book**, in name order (sheet 2 before sheet 10):

- Align the first, then **Next sheet →** keeps it where it is and opens the next one still to do. Or **Ctrl-click** (⌘-click on a Mac) any placed sheet on the map to open it: holding the key outlines and names the sheet under the pointer, and clicks go through cut-out holes to the sheet that shows there. On a phone, a long press on a sheet offers to open it. While drawing, the same click changes which sheet you're drawing over. Placed sheets stay on the map, at a lower resolution and opacity, to line the next one up against (*Show the placed sheets on the map* turns them off). Click any sheet in the book's list to reopen it where you left it, pins, scale bar and all. **Add sheets…** adds more; **Remove sheet** takes the open one out.
- **Export the book (.zip)**: for every placed sheet, a world file for the scan at its **full resolution** (`.j2w`, `.jgw`, `.pgw`, `.tfw`…) with a `.prj` in Web Mercator (EPSG:3857), so QGIS or ArcGIS open the scans in place; its alignment file; `book.json` (the sheets in order); and `index.geojson`, the sheets' outlines. *Put the scans in the export too* adds the image files themselves (unchanged), for a self-contained book. Sheets you never opened keep the world file they came with.
- **Sub-maps.** Many sheets carry an inset: a block from somewhere else, at its own scale and turn. In *Cut out insets*, **Cut one out**, drag a box round it on the scan (or pick **Lasso** for one that isn't a rectangle, a box with a triangle on top, say: click its corners, or drag round it freehand, and click the first corner again to close; a freehand stroke closes when you let go, a double-click closes it too), name it and **Make it a sub-map**. A lassoed sub-map keeps its outline: the rest of the box round it is see-through. It becomes a sheet of its own in the book, just after the one it came from, and starts at that sheet's scale and turn, ready to pin. **Align it now** opens it. It also takes the sheet's **scale bar and north arrow** (an inset seldom has its own): when it's first opened they're copied into it at the same scale and direction, the bar along its bottom and the arrow at its top right, so one pin and the bar size and turn it. If it's drawn at a scale of its own, mark its bar again; **Copy the scale bar and north arrow from the main sheet** (under *Match pins*) copies them again, say after marking them on the sheet later. *Blank it out on this sheet* (on by default) makes that part of the sheet (inside the outline) see-through, so the inset doesn't cover the wrong place; **Show again** undoes it. The export always includes a sub-map's image (it only exists in the browser) and records which sheet it came from and where; the sheet's own world file still covers the whole scan, inset and all.
- **Layers.** In *Scan & layer order*, **Layers, top first** lists the existing shapes and each placed sheet (the open one among them, so it keeps its place). Drag a row, or use ↑ ↓, to change what's drawn over what; the eye hides one. The base map is always underneath, and what you're tracing always on top. A new sub-map goes just above its sheet.
- To carry on later, open the zip again (with the scans picked alongside it, if you left them out): the book comes back in order, each sheet where it was. Placed sheets show on the map as small copies, one after another, without opening them.
- World files can only stretch and skew, not bend: a sheet aligned by dragging its four corners independently is exported as the nearest fit. QGIS (through GDAL) prefers a GeoTIFF's own georeferencing to a world file, so for a GeoTIFF that was already georeferenced it keeps using the GeoTIFF's own.

Already georeferenced a sheet elsewhere (Map Warper, Allmaps…)? Paste its XYZ tile URL under *Scans & sheets → Use a tile layer instead*. It's also session-only; to offer it to everyone, add it under *Administration → Base layers*.

**Save as new base layer** (for editors with the *Manage base layers* permission) keeps a book on the site as a layer anyone can put under the map, and that shows on each building's page under *From above*:

- Each placed sheet is cut into map tiles **in your browser**, exactly where it was aligned (the same two-triangle stretch the map uses), from its own resolution down to zoom 13, and stored on the site (the `layers` bucket, one WebP file per tile). Cut-out insets are left see-through.
- **Where sheets overlap**, each spot shows whichever sheet has more map there, so a sheet's blank margin gives way to the map on its neighbour. The overlap is judged in small blocks: one with clearly more detail (lines, lettering, the colours of buildings) shows wherever it has something; where both are plain, or both busy, the sheet the spot is deeper inside wins (margins are at a sheet's edges), so where both show the map the seam runs down the middle of the overlap. Past a sheet's edge the other shows through.
- **How it's fast:** the tiles are encoded in background workers, one per core, and go up a few hundred at a time as a single zip, which the site's server (sitting next to the storage) unpacks, writing many at once. The next sheet is drawn while the last one uploads. A full-size Library of Congress sheet at full detail (about 900 tiles) takes seconds, not one request per tile across the internet. The progress line shows the tiles drawn and uploaded, and roughly how long is left.
- **Save as new** makes a layer (a name, the year, map or aerial); **Save to a base layer** adds to one already saved: a volume can be saved a few sheets at a time. Saving a sheet of the same name again replaces it.
- **Detail**: *Full* is as sharp as the scans (a Library of Congress Sanborn sheet comes to zoom 20 or 21); *one step less* takes about a quarter of the disk, *two steps* a sixteenth. Before saving it says how many tiles and roughly how much space: a full-detail Sanborn sheet is a few thousand tiles, tens of megabytes; a volume, a gigabyte or more.
- **Keep the scans too** (on by default) stores the scans as they came, so the layer can be opened again: pick it in *Scans & sheets*, or **Workbench** beside it under *Base layers* (`/workbench?layer=<id>`).
- **Adjusting a saved layer.** All its sheets go on the map at once, as small copies; click one (or its name in the list) to open it at full size, and move, pin or cut it like any other. **Save changes…** saves only the sheets you changed back into the same layer. The edges of the sheets beside them are drawn again too, so nothing is left where a sheet was. The small copies are kept with the scans; a layer saved before there were any gets them the first time it's opened, which takes longer.
- Keep the tab open while it saves; **Stop** keeps the sheets already saved. A book exported from the workbench (with its scans) can also be saved from *Administration → Base layers → Save a workbench book as a layer*.

### Base layers

What can go under the maps (the map's *Aerial photo or old map*, the workbench, and each page's *From above*) is a list editors with the *Manage base layers* permission keep under **Administration → Base layers**: every layer can be edited, switched off, moved up or down, or removed. The built-in aerials (Lake County, Indiana, the USGS) are rows like any other.

- **Add a layer from anywhere**: paste an address and it's looked up and filled in to check, with a live preview: an **XYZ** template (`…/{z}/{x}/{y}.png`, Leaflet's `{s}` too), a **WMS** (its layers listed to pick one), a **WMTS** (in Web Mercator), an ArcGIS **MapServer** or **ImageServer** (its cached tiles, or drawn on request), **TileJSON**, an **Allmaps** map (its annotation or a viewer link; the Library of Congress's Sanborn sheets are often georeferenced there) or a **Map Warper** map or mosaic. The title, year, area, zooms and credit come from the service where it says them. *Type it in* takes a template by hand.
- Each layer has a name, a year or years, a kind (aerial photo, map, other), an optional group for the picker, its zooms, the area it covers (it isn't offered outside it) and its credit. Only layers whose area meets the site's map are offered.
- **Sets:** **Make a set** puts layers you already have together as one entry in the maps' list: the Sanborn volumes of one year, say, each covering its own part of town. Nothing is copied; each member is drawn where it has pictures (the first lowest, where two overlap). Its years, area and zooms are its members' unless you give years. Switch the members themselves off to offer only the set: it still draws them. A set is for the map; a page's pictures from above (*Under it*) list the volume that covers the place, by its own name (with the set's years if it has none), switched off or not. A layer removed leaves the sets it was in (a set left with none goes too). A set works on the map, *Match the year*, the workbench and Vitro.
- **Saved books** (workbench sheets saved as layers, above) list their sheets, with the zoom, tiles and disk each takes. Removing a layer removes its tiles and kept scans too.

**From above.** A page with a shape (a building, a site, a parcel…) has a menu under its *Footprint over time* map, **Under it**, listing every base layer with a picture of the place, oldest first: each aerial whose area covers it, and each saved book with a sheet over it. Pick one and it's laid under the shapes, framed close; the solid outline is then the shape it had in that picture's year (dashed: its other shapes), and **Outline** turns the shapes off to see the picture as it is. The older gallery, every layer side by side in a section of its own, can be switched back on in *Administration → Site settings* (*Show a From above gallery on each page*).

### Vitro: old photos in the 3D city

**Vitro** places a photo where it was taken and draws the site's map, as it stood in any year, from the photo's own camera. It's the real map (the same buildings, streets, names and base map) raised in 3D, so lay it over the photo and every building in it is named, or fade or swipe between the two.

| Placing a 1950 aerial in the workbench: picking a street crossing on the map | The same photo on the map (swipe) |
|---|---|
| ![The workbench's Vitro tab: the 3D map, with a snap to a named street crossing](docs/images/vitro-editor.jpg) | ![The map's Vitro viewer: the photo on the left, the 3D map on the right](docs/images/vitro-viewer-swipe.jpg) |

| A 1970s street photo, the map over it (hovering Hotel Gary) | 3D buildings on the map |
|---|---|
| ![A street photo of Broadway with the 3D map over it](docs/images/vitro-viewer-street.jpg) | ![The map with 3D buildings turned on](docs/images/map-3d.jpg) |

*(The model in these screenshots is a test one: Lake County's 2023 building footprints, mostly at the default height of one storey, with a few landmarks given their floors. Most 1950 and 1970s buildings aren't in it, so the cameras were placed roughly, by hand.)*

**The 3D city.** Buildings and infrastructure are raised by their **Height** fact (in feet). Without one, they use **Floors** × the site's storey height (12 ft unless *Administration → Site settings* says otherwise). Without either, they're one storey high. Spaces stand on their floor: on the map each is raised to it, one storey high (or its own Height or Floors), as a band on its building's walls, outlined (a dashed rim round its top and a dark line up each corner) so rooms side by side stay apart. Zoomed in close, buildings turn see-through, so a space inside one (a suite on the second floor, a skyway) shows, and a selected space is lit up. How **Floor** is read is set in *Administration → Site settings → The ground floor is*: *Floor 1* (as in the US: floor 0 is a basement) or *Floor 0* (as in the UK and Europe, and many floor plans: floor 1 is the one above). *Ground* and *G* are always the ground floor and *B* a basement. A space with no floor stands on the ground, and basements aren't raised. In Vitro, storefronts inside a bigger building show as divisions along its front. The map shows them in 3D from the start (the **2D** button lays them flat); in the workbench, turn on **3D buildings** under *View*.

**What's kept.** Only the camera: a **Camera (Vitro)** fact on the media page, holding where it stood (longitude, latitude, height), which way it faced (heading, tilt, roll) and its lens (field of view). That's enough to rebuild the view for any year. Saving it also sets the page's **Where it was taken** (its viewpoint) to where the camera stood, replacing an undated one. The clicks used to place it aren't kept.

**Placing a photo** (*Workbench → Vitro*, or **Place it in 3D (Vitro)** on a media page):

1. Open a media page's photo, or one from your computer (it isn't uploaded). The camera starts at the map's middle; the slider sets the map's year, and *Use the photo's year* jumps to it.
2. Click **+ Pair**, click a spot in the photo, then the same spot on the map (the photo dims while you do). Hover the map first: a ring and a label say what a click snaps to, by name — *Hotel Gary: a corner, at the roof*, *Busch's: a division, at the ground*, *Broadway & 5th Avenue*. Away from a snap, a click takes the spot on a building's face or roof, or on the ground. Each pair is listed with that name and its height above the ground, which you can correct.
   - **A street photo:** use building corners and the divisions between storefronts (drawn as blue uprights on the building's front, with the storefront's top). The facades of a row of shops give many points to fit.
   - **A photo from above:** use street crossings.
   - **Know where the photographer stood?** Click **Stand here…** and click that spot on the map: the camera stands there (at eye height, unless it's already up in the air) and *where it stood* is held, so the pairs only aim it and two or three are enough.
3. Each pair places the camera again, and the map swings into line with the photo: one or two pairs only turn it (and set the lens), three also move it along the ground, four or more set everything (so place at least three or four, or *Stand here* first). Each pair says how far the camera misses it (in pixels, in a photo 1000 px wide), and so does the whole fit.
   - **A pair that doesn't fit the others** (a slip, or a snap to the wrong corner) is **left out** once there are five or more, and marked: the camera is placed by the rest. Check it, or remove it.
   - **Roofs whose height is a guess.** Most buildings' heights come from their *Floors*, or are the one-storey default. A roof corner on one of those has its height marked *m?*, and it's worked out with the camera (kept near the map's height unless the photo says otherwise): the pair shows the height that fits, *≈ 21 m*. Type a height to make it fixed. Ground corners, street crossings and buildings with a *Height* fact are taken as they are.
   - *Keep as they are:* hold **where it stood**, the **height** (eye height for a street photo), a **level horizon** or the **lens** while the rest is fitted.
   - Or move the camera yourself: drag to look round, the wheel for the lens, <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> to walk, <kbd>R</kbd> <kbd>F</kbd> up and down, <kbd>Q</kbd> <kbd>E</kbd> to roll (<kbd>Shift</kbd> for faster). The numbers are under *The camera*.
4. **Save to its page**. For a photo opened from your computer, pick its media page under **Save it to a media page** (or *Upload it* first, in a new tab, then pick it). Or **Export** the camera as a `.vitro.json` file and **Import** it later: in the workbench, or on the photo's media page with **Import a Vitro camera…** (under the photo), which saves it there and sets where it was taken. Nothing is kept unless you do one of these: the window also works as a throwaway tool for working out where an old photo was taken.

**Save as image.** In the viewer's bar, or next to *Export* in the workbench. It makes a picture to share: the photo (or the view as shown, or the map alone) with a number on every building in shot, and a key below listing each one's name that year, who was in it and its state. A caption gives the photo's title, its date, its credit and its page's address.
- Untick a building in the list to leave it out of the key (*all* / *none* for many at once); the rest are numbered again, left to right.
- **Outline and colour the buildings** draws each building in the key over the picture as it stands in 3D (its walls and roof), filled and outlined, the nearer hiding the farther. Set how strongly the **colour** and the **outlines** show (0–100% each), and the **colours**: *one each, as in the key* (the numbers and the key take the same colour, so it's easy to tell which is which) or *as on the map*. A building left out of the key isn't coloured, but still hides what's behind it.
- *Storefronts and spaces too* numbers the spaces as well, with their tenants. *List what fills at least…* drops buildings that are barely in shot.
- **Download PNG** saves it, at the photo's size (at least 1,600 px wide, so the key reads). **Copy the key as text** puts the numbered list on the clipboard, to paste beside the picture. Nothing is saved to the site.
- What's "in shot" is what the map shows from the camera (worked out building by building, nearest first, so one hidden behind another isn't numbered), so the numbers are only as good as the camera's placing and the map: a building in the photo that the map doesn't have (or that has no shape that year) gets no number.

| Save as image | The picture |
|---|---|
| ![The Save as image dialog: a preview, options, and the list of buildings in shot](docs/images/vitro-save-image.jpg) | ![The saved picture: the 1950 aerial with each building outlined and coloured, numbered, and a key](docs/images/vitro-picture.jpg) |

**Indoors.** A photo taken inside a space can be placed too, with *Indoors* ticked. It's only roughly right at best (there's nothing on the map but the room's corners), so the fact is saved as *approximate*. It still records which room and which way, for later.

**How it mixes.** *Map over it* (the default) draws the map's buildings see-through, with streets and names, over the photo and leaves out the base map. *Fade* and *Swipe* go from the photo to the whole map, base map and aerial included; *Difference* shows where they disagree.

**Viewing.** A placed photo's page has **See it in 3D (Vitro)**, which opens it over the map (`/?vitro=<page>`) with the map of the photo's year. Move the slider and the city changes behind the photo. Hover a building for its name and tenants, and click it to open its page. *Reset view* goes back to the photo's camera; editors get *Edit in the workbench*.

### When a whole area's layout changed

The modern grid is a poor guide to the past. The lakefront was filled for the mill, the Grand Calumet River was re-channelled, the Toll Road and urban renewal erased blocks, and streets were vacated and re-platted. Decaynet handles this in several ways:

- **Everything has dated geometry.** Streets, parcels, shorelines (`water`) and terrain (`landform`) can each carry several shapes over time.
- **Ended things become ghosts.** You can still see the old grid after it's gone.
- **The basemap can be hidden** (*View → Base layer… → Hidden*, or as the site default) when today's streets mislead.
- **View → Shapes…** switches off kinds of shape (buildings, streets, districts…) and district types; **View → Base layer…** the streets, or adds an aerial photo. What's switched off isn't drawn, can't be clicked, boxed or lassoed into the selection, and isn't snapped to; anything selected that's switched off leaves the selection.
- **Select the area and mark it gone:** lasso a cleared block or highway corridor in the workbench (see below), Shift-click whatever survived to untick it, and mark the rest *Gone by* that year, with a condition, a note and the source you're working from. A street that's gone is *vacated* rather than demolished. Nothing is deleted; it just becomes history.
- Then **trace the new layout** from a later scan or import it.
- **Select buildings** with the **Select**, **Box** or **Lasso** tool (or with any tool: Shift-click, Shift-drag a box, Shift+Alt-drag a lasso) to work on several at once, in the *Selection* window. The lasso takes everything whose middle is inside it, streets, parcels and water included. Anything you mark can be **cited**: pick the aerial or map you're working from (and the frame or sheet), and what it adds (the new condition or name) cites it.
  - *Gone by*, *Condition from*, *Still standing in* and *Name from* a year. A name runs from then until the next recorded one, and the name running then ends there; the page title stays.
  - *Gone by* asks why it's missing from the map:
    - **Demolished here** ends each lifespan then, with a condition (*Demolished*, *Empty lot*…).
    - **Not seen yet** is for an aerial older than the one it was plotted from: the building isn't built yet. Its start moves to just after that year ("not seen yet in 1955": from 1956), along with what began with it. Pages that already start later, or have something recorded before then, are skipped with the reason.
  The year box takes "May 1958" or "1950s" too.
  - **✥ Move / turn**: drag the handle (arrow keys nudge, `[` `]` turn) to fix shapes traced from a sheet that was aligned a little off. The shapes shown in that year move where they always were, with no new version, and the storefronts and suites inside them come along.
  - **✎ Redraw from a year** (one building): its shape gets a handle on each corner. Drag corners, click beside a side to add one, or pick one and remove it. Saving ends the old shape at that year and starts the new one, up to the old one's end (a renovation, or a better map from then on).
  - **Open in Records** (admins): the selection as a spreadsheet, as of the year you're looking at, sorted west to east, to set a block's addresses, tenants or anything else at once (see [Records](#records-many-pages-at-once-as-of-a-year)).

### Importing GIS data

**Workbench → Import shapes…** accepts a GeoJSON FeatureCollection in lon/lat (EPSG:4326), or a **KML or KMZ** file (Google Earth, Google My Maps, QGIS), for example footprints from a city GIS, digitized parcels or a street grid. A KML placemark's name, description and extended data become its properties, along with the folder it's in.

**KML anywhere GeoJSON goes.** Every box you can paste GeoJSON into also takes KML, and converts it: a page's shape, the spaces in a building, a new page's location, a tip's location, the spreadsheet import's GeoJSON column, and a bundle's `shapes`. Paste the whole file (`<kml>…</kml>`) or just a `<Placemark>`:
- **What converts:** points, lines, areas (with their holes), multi-geometries and tracks; a ground overlay becomes its box.
- **Heights** are dropped.

1. Choose the file. Features are previewed in blue.
2. Pick the kind and role, which property holds the **name**, and optionally which properties hold the **start** and **end year** (e.g. `built`, `razed`).
3. Set default dates, a condition, a confidence level and a source.
4. **Import.** Each feature becomes a page with a dated shape.

Bulk imports need the *Bulk map tools* permission.

### Banners: stubs, warnings and notices

A banner is a message box at the top of a page, like a wiki's: an icon, a bold title, a few lines, and optionally a box of links beside them, with a coloured stripe for its tone (notice, content, style, warning, good, info, history).

- **Reusable banners** live in the library (**Admin › Banners**, moderators): a starter set of *Stub*, *Needs sources*, *Being written*, *Disputed*, *Speculative*, *Needs photos*, *Needs cleanup* and *Drafted by automated research*, and any you add. In their text, `{{page}}` becomes the page's name, `{{since}}` when the banner went up, and `{{note}}` the page's note.
- **On a page:** **Edit facts › Banners**. Pick one from the library with a note for that page ("needs its 1960s history"), or write one just for that page. Reorder them, or take one down; any contributor can, and the change log keeps who.
- **In an article:** `{{stub}}`, or `{{unsourced|the 1950s}}` with a note, on a line of its own, shows that banner there.
- Imports set them too: `"banners": ["stub", {"template": "unsourced", "note": "the 1950s"}]`.

### Spreadsheets: a block's businesses at once

**Import → Spreadsheet** (`/import/spreadsheet`, needs *Bulk map tools* and *Edit content*) turns a list into pages, each linked to the building it was in. For example, every business on Broadway from the 1925 city directory, typed into a spreadsheet:

| Name | Address | Unit | Listed in | Category | Other names | Page |
|---|---|---|---|---|---|---|
| Kresge's | 512 Broadway | | 1925 | Retail | S. S. Kresge Co. | 214 |
| Joe's Diner | 520 Broadway, Suite 2 | | 1925 | Food & drink | | 214 |
| Gary Hotel | 600 Broadway | | | Lodging | Hotel Gary | 231 |

1. **The sheet.** Choose a CSV or TSV file, or paste cells straight from a spreadsheet. *Download a template* gives you the columns above. The sheet is only read: it isn't uploaded as a file or kept anywhere (the import's record holds counts and ids, none of its rows), and it's cleared once imported.
2. **Columns.** Each column is guessed from its header (*Name*, *Address*, *Unit / suite*, *Building*, *Listed in*, *From*, *Until*, *Kind*, *Link as*, *Tags*, *Other names*, *Summary*, *Note*, *Source detail*, *Latitude*, *Longitude*, *GeoJSON* (a shape: a building's footprint, a street's line, a storefront's outline, which also finds the building it's in), or any fact such as *Employees* or *Website*); change any of them, or set one to *Ignore*. The next sheet with the same columns keeps your choices.
3. **For every row.**
   - **Made from** *(required)*: the document you typed the sheet from (the directory, census or map), never the sheet itself. Pick it from the source library or make it right there with *New source…*; a new one goes into the library and stays picked for the next sheet. It is cited on every link, name, tag and fact the import adds, with each row's **Source detail** (a *Page* column of `214` reads as "p. 214").
   - What the pages are (organizations by default; people, or even buildings, work too), the directory's year (*Listed in*: the link holds in that year, for rows without dates of their own), how they're linked (*occupies*, *owns*, *lived at*…) and a confidence level.
4. **Preview, check, import.** Each row is matched before anything is written:
   - **The page:** an existing page with that name (or that name among its other names) is used instead of making a second one. A close spelling is offered but not chosen for you.
   - **The building:** one named in a *Building* column (a name, a slug or a `/e/…` link), or the building that had that **address in that year**. House numbers are matched against every name the street has had, so "512 Main St." finds a building on a street since renamed Broadway, and "W. 5th Avenue" equals "West 5th Ave". An address recorded only in other years is flagged.
   - **The storefront:** a *Unit* (or "Suite 2", "Rm 201", "#3" at the end of the address) picks the space with that name or unit number inside the building.
   - **Not found?** Pick the building by hand in the preview, or let unmatched addresses become **new buildings on the map**, from *Latitude / Longitude* columns, a *GeoJSON* shape, or, optionally, looked up on OpenStreetMap (today's numbering, so check the result; at most 25 addresses per preview, one a second, per OSM's usage policy). A row left unplaced keeps its address on its page, so address search finds it and you can place it later.
   - Unknown tags are flagged and skipped (add them under *Tags* first); rows with something to check are marked amber. Untick any row to leave it out.

Rows with the same name in one sheet are one page, so a business followed through several directories (one row per year) gets one page with each year's facts and address. **[CSVs.md](CSVs.md)** is the full guide to writing sheets: every column, date forms, timed facts, links, recipes and troubleshooting.

Everything goes in as one import, listed under *Recent spreadsheet imports*, and a moderator can **undo** it: that deletes the pages it created and the links, names, tags, facts and addresses it added to existing pages.

### Whole pages as JSON: export, import, research agents

**Export** any page from its **Export** menu, or any set of pages from **/export** (by kind, tag or name; *Browse › Export…*): a **page bundle** (JSON: everything on each page, every year, with the sources it cites), a **facts CSV** (the same, one row a fact) or a **pages CSV** (one row a page, for a spreadsheet or a GIS). Private pages come along only for those who may see them.

**Import › Pages (JSON)** (`/import/pages`, *Bulk map tools* and *Edit content*) takes a bundle back: whole pages, each with its article, names, conditions, facts, addresses, links to other pages, shapes, tags, banners and external ids, every fact dated and cited. It's made for scripts and **research agents** that know little about the site:

- **Everything by name:** a link's other end is `"Broadway"`, a condition `"Abandoned"`, a tag `"Restaurant"`, a source its title; dates as people write them (`1920s`, `May 1926`, `c. 1926`). `/api/vocabulary` lists what the site calls things, with an example bundle.
- **No duplicates:** pages are matched first, by id, slug, Wikidata or another external id, then by any name they've had, spelled loosely (*The Palace Theatre* is *Palace Theater*, *Fifth Ave.* is *5th Avenue*). Two matches, or only a very similar name, and the page is left out with the candidates listed rather than made twice. A fact already on the page (the same value at an overlapping time, however its dates are written) isn't added twice. If the import knows more, such as an end date, a finer date or a citation, the existing record takes it. So importing the same file again changes nothing, a re-run of research adds only what's new, and an export imports back in without adding anything.
- **Overwrite instead of adding:** tick *Overwrite* on a page in the preview (or *Overwrite pages it finds* by the bundle, for how those boxes start) and that page's records are swapped for the file's, section by section, instead of the file's being added to them. Undo puts them back.
- **Preview first, undo after:** the preview reports, page by page, what it matched (and how) or would make, and what it would add. An import is one batch a moderator can undo whole (pages made, facts added or replaced, articles changed). A big bundle goes in as parts sized as it goes to finish well inside the database's time limit (a part that runs out of time is halved and tried again), with the links between them made last; *Undo the whole import* takes back every part.
- **Several files at once:** choose or drop them together and they're combined into one bundle. A page or source that's in more than one file becomes one; two different sources that share a key are kept apart.
- **From a program:** `POST /api/import` (with `?dry_run=1` first; `{"bundles": [...]}` for several) and `GET /api/bundle`, with `Authorization: Bearer <access token>`.

**[docs/bundles.md](docs/bundles.md)** is the full reference: every field, how matching works, replacing sections and the CSV layout. **[docs/agents.md](docs/agents.md)** is for setting up research agents and scripts: an account and role, signing in with a token, the dry-run → import loop, keeping pages up to date, a brief to give an agent, and examples in Python and JavaScript. **[docs/api.md](docs/api.md)** describes every endpoint. Machine-readable: the bundle format as JSON Schema (`/api/schema/bundle.json`, [docs/bundle.schema.json](docs/bundle.schema.json)) and the API as OpenAPI 3.1 (`/api/openapi.json`, [docs/openapi.json](docs/openapi.json)).

**Data & API** (`/developers`, linked in every page's footer) is the same for people building on a site: links to the schema, the vocabulary and the OpenAPI file, every field of a bundle (with its alternative spellings), the site's own kinds, conditions, facts, link types, tags and banners as tables, and an example to copy. The site's schema has **its vocabulary in it**: those lists are choices in the schema, each with its label and description, so a bundle with `"$schema": "https://your-site/api/schema/bundle.json"` autocompletes them in VS Code and a validator catches `"kind": "buliding"` or `"floors": "three"` before an import. `?vocab=0` gives the plain schema, for any Decaynet site.

### Records: many pages at once, as of a year

**Admin → Records** (`/admin/records`, admins only: the *Manage records* permission) is a spreadsheet of pages for managing and auditing the data in bulk: filter, tick, edit, and every edit is dated and cited for you.

**1. Say what you're working from.** The bar at the top holds the context for every edit:

| | |
|---|---|
| **As of** | The year (1925), or a range for *Only* (1925 to 1930). Fuzzy dates work: *1920s*, *May 1925*. The grid shows what every page was like then. |
| **Edits land** | How an edit goes into the timeline (below). |
| **Citing** | The map, directory or photo you're working from, plus *Where in it* (sheet 14, p. 214). Required, except for corrections, and for admins: an admin can pick *Nothing (uncited)*, and the edits are made without a source (Maintenance lists them as uncited, like any other). |
| **Confidence** | Given to everything you add. |
| **If another source disagrees** | What to do when an edit would cut a fact cited to a different source: skip that row (the default), add yours alongside it marked *disputed*, or cut it back anyway. |

*Start editing* opens a **change set**: everything you change from then on is kept together, so you can review it or undo it as a whole later.

**How edits land in time:**

| Mode | For | What it does |
|---|---|---|
| **Seen in** *(default)* | A snapshot: a map, a directory, a photo | If the same value is recorded next to that year with nothing different in between, it's widened to cover it (and cited, if it wasn't). Otherwise the value starts that year and what was there ends *by* then; later records are left alone. A tenant or tag seen once holds just that year, and joins up with the next sighting. The same year again from the same source corrects the entry instead of adding a second one. |
| **Starting** | A change: a renumbering, a new tenant | What was there ends, and the new value runs up to the next recorded change. |
| **Only** | Exactly these years | What overlaps is trimmed, or split around them. |
| **Correction** | A typo or wrong entry | The record in force then is fixed in place: no new history, no source needed. |

**2. Pick the pages: queries.** Filter on any field with AND, OR and NOT, as in ServiceNow's condition builder. Each row is **field ▾ · when · operator ▾ · value**, and the operators follow the field: *is one of*, *contains*, *matches*, *matches pattern*, *=* / *<* / *between* (on text, by length: *Article text less than 60* words finds short articles), *before* / *after* / *in the last N days*, *has any / all / none of*, *how many*. Anything with a history (names, condition, addresses, tags, facts, links) has a **When**: blank is the year you're working in, or type a year, a range (1945-1960) or *any time*.
- **Building it:** *Filter on…* adds a row for any field and *Missing…* one for anything a page can lack. On a row, **AND** adds a condition that must also hold and **OR** an alternative; **NOT** flips a row or a group; *+ Group ( )* adds brackets; *New criteria (OR)* starts a second set of conditions. **Run** applies it.
- **Links look into the linked pages:** *Tenants › any of them where name contains Kresge*, or *Parts: at least 3 where condition is vacant*.
- **By size:** *Footprint area (sq ft)* is measured from the shape on the map, as of the year: `kind is building AND footprint_area > 5000`, or *between 1,000 and 2,000*. It's different from the *Floor area* fact, which is what a source says.
- **As text:** the same query is in the link (`?where=kind is building AND condition (1950) is vacant`). *Copy query* copies it, and you can type or paste one under *Show as text*. **[docs/query.md](docs/query.md)** is the language reference.
- **Breadcrumbs** above the grid show the query. Click one to keep the conditions up to it, × drops just that one, and *All* clears them.
- **Right-click a cell** (or Shift+F10): *Show matching*, *Filter out*, *Show before / after* (dates) or *over / under* (numbers), *Group by*. **Click a column heading** to sort (a text fact sorts by the first number in it: *3 stories*), group by, filter on it, find what's missing, or hide it.
- **Group by** a column (or by kind) lists every matching page under its value then, with a count for each group.
- **Saved filters** keep the query, columns, sort and grouping, for you or for everyone. The ready-made ones are queries you can open and change: buildings with no shape, spaces or condition, vacant or abandoned that year, stubs, pages that need sources, agent drafts to check, what I edited this week, media with no tags…
- **Also:** the search box searches by any name a page ever had, and *Inside a building…* lists a building's spaces. In the workbench, Shift-select buildings and choose **Open in Records**: you get those pages as of the year you were looking at, sorted west to east. Old links (`?kind=building&has_tags=unset`) still work and are shown as their query.

**Sorts** include *Address then*, **any number a page has** (footprint area, floors, height, population or any other number fact, spaces, article length, uncited records…; the button beside it turns the order round, and pages without the number come last), *Buildings, then their spaces* (a tree) and **west → east / north → south**, by where each footprint was that year. Along a street, the two sides are told apart by the widest gap across the run, so each row is labelled *north side* or *south side*.

**Columns:** the name then, condition, address, tags, tenants, lifespan, inside (the building a space is in), spaces, shape, footprint area, summary, banners, every fact (height, floors, architect…) and every kind of link, both ways. Each value shows ◆ when it's cited and ○ when it isn't; hover for its dates and source.

**3. Edit.**
- **One cell:** double-click it, or select it and start typing; Enter saves, Esc cancels. Each kind of column gets its own editor: a condition list, street plus number plus unit (or just type *512 Broadway*), tag and page pickers. The editor can change the mode for that one edit.
- **Many rows:** tick them (Shift-click for a run, or *Select all N matching*), then edit one cell. It applies to all of them, previewed first: what will change, what's already so, what's skipped and why, and which rows another source disagrees with.
- **Paste a column** from a spreadsheet into the selected cell: one value per row, downwards.
- **Fill series** (under *Tools*) numbers the ticked rows in the order shown: *start 500, step 2*, odd numbers on one side of the street and even on the other. It also fills text (*Storefront {n}*) and numeric facts.
- **Confirm** cites what each row shows as seen in the year, and joins it up with the same value either side. This makes a directory pass one click per row.
- **Banner…** puts a banner from the library up on the ticked rows (or the whole page of them), with a note, or takes one down; like every edit here it's in the change set, and Ctrl+Z takes it back.
- **Tools** holds *Tags from names*, *Fill series* and *Their records*; **Export** gives the table as shown (CSV), or the same pages as a page bundle (JSON) or facts CSV, every year of them, to edit elsewhere and import back.
- **Media:** filter by *kind: media* to get a thumbnail of each, with what it depicts, its tags, and its type, creator and rights, which can be edited like any cell (tick several to set them all). *Saved filters* has *Media, newest first*, *Media with no tags* and *Media that shows nothing yet*. A tag put on by mistake: open the tags cell, choose *Correction* and press ×. That removes it outright, where the other modes only end it as of the year.
- **Delete…** asks you to type the count, and can take the spaces inside too.
- **Ctrl+Z** undoes your last edit.

**4. The workflows it was built for:**
- **A business that only existed as named spaces.** List the spaces with that name (*kind: space*, search *Kresge*: any name they ever had), tick them, then **Make tenant…**. Pick the organization or name a new one. For each space, the years it carried that name become years of tenancy, cited to the names' own sources. Optionally the name records become the space's unit (*Storefront*), and the organization's lifespan widens to cover its tenancies.
- **A whole block's addresses.** Select the block in the workbench, Open in Records, sort west → east, tick the rows, then *Fill series* on the address column.
- **Stubbing in spaces, building by building.** Filter to buildings with no spaces, then **Work through**. One building at a time opens in a side panel: what it shows that year and its existing spaces. Describe the new ones (*3 storefronts, 2 offices upstairs, a basement bar*), adjust units, floors, first names, addresses and tenants, and press **Ctrl+Enter** to save and move on. They're added as seen in the year, without shapes, for you to draw in the workbench later. The change set remembers where you stopped (*Resume at …*).
- **Tags from names.** For the ticked rows, **Tags from names…** finds tags whose name appears in a page's names (*Joe's Taverns* → *Tavern*), dated like those names, for you to tick through.

**5. Each record, the audit log and change sets.**
- **Each record** lists the records themselves: every condition, name, address, fact, tag, link or shape as its own row. Filter them (uncited, a confidence level, in force between years, a fact or link type, the pages you ticked), then **cite** a whole list with the open source, set confidence, delete, or double-click one to correct its value, dates, source or note in place.
- **Audit log** is everything anyone changed, newest first, field by field (before → after). Filter it by what, kind of change, who, page and date. **Take back** undoes one change (anyone's) inside your open change set, unless that record was changed again since.
- **Change sets** lists yours. Each one's review page shows every change it made, before and after. **Undo the whole set** puts every row it touched back as it was before the set, deleted pages included, with their articles, shapes and sources. If something outside the set changed those rows since, it lists them and doesn't undo.

Every edit goes through the same database rules as the rest of the site (row-level security, the change log, the checks on dates and kinds). Shapes, a page's kind and its URL aren't edited here: use the workbench and *Duplicate as another kind*.

### Starter pages from OpenHistoricalMap & Wikidata

Rather than copying data across by hand, **Import** (needs *Bulk map tools*) pulls features **live** from
[OpenHistoricalMap](https://www.openhistoricalmap.org) and [Wikidata](https://www.wikidata.org) for an area you choose.
OpenHistoricalMap supplies dated footprints, streets, rail and water through its public Overpass API. Wikidata supplies names, inception and demolition dates, NRHP numbers, architects, styles and aliases through its SPARQL service. Both are CC0.

![Import preview: new pages and updates, on the map and in the list](docs/images/import-preview.png)

1. **Pick an area:** *Use visible map area*, or *Draw a box* by clicking two corners. Keep it to a few blocks or a neighborhood (about 10 km across at most).
2. **Choose sources and categories:** buildings (optionally including unnamed footprints), streets, railways, water, businesses, and neighborhoods/landmarks; Wikidata, optionally linking Commons images.
3. **Fetch preview.** The server queries both services, then:
   - **pairs them up:** an OHM feature tagged `wikidata=Q…`, a Wikidata point inside an OHM footprint, or a similar name close by. An unnamed OHM footprint can get its name from Wikidata this way.
   - **groups** street segments that share a name into one street;
   - **matches** each result against existing pages, by previous import ID, Wikidata ID, overlapping footprint, or a similar name nearby of a compatible kind.
4. **Review.** Every row shows exactly what would happen:
   - **new** (green): the page that would be created, with its dates, shape, names, attributes and tags;
   - **update** (amber): only the *gaps* it would fill on an existing page (missing dates, a shape if the page has none, new names, attributes it lacks, tags, links). Existing facts are **never overwritten**;
   - **up to date** (grey): already imported, nothing to add.

   You can rename, change the kind, switch a row between create, update and skip, opt into adding a second shape, filter, and click ⌖ to see a feature on the map.

   ![Updates only fill gaps](docs/images/import-preview-updates.png)
5. **Apply.** After a confirmation, everything is written in one transaction. Each fact is cited to an auto-created source ("OpenHistoricalMap, retrieved DATE" / "Wikidata, retrieved DATE"), and each page keeps a link to its OHM element or Wikidata item, so the next import recognises it instead of duplicating it.
6. **Undo** (moderators): *Recent imports* can delete the pages an import created. Additions it made to existing pages stay, and show up in the change log.

Notes:
- An OHM `end_date` sets the end of the page's lifespan, which turns it into a ghost on the map. It does **not** add a "demolished" condition, because the source doesn't say how something ended.
- OHM's public Overpass server allows only a couple of queries at a time per IP. The app retries politely, and re-previewing the same area within 10 minutes reuses the fetched data (matching is always re-run).
- Both services ask for a descriptive User-Agent; the app sends your site name and source URL.

### Anonymous tips

| Guest | Reviewer |
|---|---|
| ![The tip form](docs/images/tip-form.png) | ![Reviewing a tip](docs/images/tip-review.png) |

**For visitors:**
- Anyone can open **Tip** in the header, with no account needed.
- They can say what a tip is about (an existing page or free text), roughly when, and optionally leave contact details, pin a location and attach photos.
- Large photos are resized in the browser before sending.

**For reviewers** (*Review tips* permission):

![The tip queue](docs/images/tips-queue.png)

- Open **Tips**. The header badge counts open tips.
- Move tips through **new → reviewing → accepted / rejected / spam** and add private notes.
- **Link** a tip to an existing page, or **create a page** from it (a pinned location becomes a *speculative* point).
- **Add to media library**: copy a tip photo into public media as *depicting* a page. Rights are marked "unverified" until you set them.
- The **Source** box shows whether a captcha was passed, the IP (if the site records full IPs) and how many tips came from the same source.

Tips are written only by the app server, after the captcha, rate-limit and honeypot checks, so nobody can bypass them through the API. Photos go to a **private** storage bucket that reviewers read through short-lived signed links.

### Administration

*Admin* opens an **Overview** of what needs attention (timelines to review, open tips, unpublished drafts) and links to every admin section you have access to. Each is in the **Admin** menu too. *Records in a window (trial)* opens Records over the map: an experiment, beside the full page rather than instead of it. On a page, the main actions stay as buttons; History, Add media, Make private and the moderator tools (Clean up timeline, Lock article, Delete page) are under **More**.

**Doctor** (*Admin → Doctor*) loads the map the way a visitor does, times every step from the database to the screen, and says what's slowing it down and what to do about it. It changes nothing.

**Site settings** (*Admin → Site settings*) replaces config files:

![Site settings](docs/images/admin-settings.png)

| Section | Settings |
|---|---|
| Identity | Site name, tagline, region, **source code URL** (see [License](#license)), About page text |
| Map | Default centre, zoom and year; earliest slider year; basemap tiles, attribution and fade behaviour (aerials and old maps are under [Base layers](#base-layers)) |
| Accounts | Allow sign-ups; role given to new accounts |
| Tips | On/off, intro text, images (count and size), **IP mode**, **captcha**, rate limit |
| Analytics | **Matomo** (its address and site id, cookieless by default) and / or **Google Analytics** (a GA4 measurement id); whether signed-in people are counted, Do Not Track, and an optional consent banner |
| Secrets | Captcha secret key, IP-hash salt. Stored where only the server can read them, and never shown again |

**Tip privacy options:**
- **IP mode** `off`: nothing recorded, and no rate limiting.
- **IP mode** `hash` (the default): a salted one-way hash is kept for rate limiting only; nobody can read the IP.
- **IP mode** `full`: the IP is stored and shown to reviewers. Mention this in your privacy notice.

**Captcha setup:**
- **Cloudflare Turnstile:** create a widget, paste the *site key* in settings, paste the *secret key* under Secrets, then choose *Turnstile*.
- **hCaptcha:** the same steps with an hCaptcha site key and secret.

**Analytics:**
- **Turning it on:** fill in Matomo's address and site id, a Google Analytics measurement id (`G-…`), or both. Nothing loads until one is set.
- **What's sent:** only what the public can read. Pages for editing or running the site (facts, edit, history, workbench, import, admin, sign-in) and private pages are never sent. Page views are counted as people move around the site, and searches as site searches with their words.
- **Who isn't counted:** by default, people who are signed in, and browsers that ask not to be tracked (Do Not Track, Global Privacy Control).
- **Matomo** runs without cookies by default. **Google Analytics** sets cookies, which in the EU and UK needs consent. For that, tick *Ask visitors first*: nothing loads until a visitor says yes in a small banner, and *Analytics choices* in the footer lets them change their mind.

**Roles & permissions** (*Admin → Roles & permissions*):

![The roles × permissions matrix](docs/images/admin-roles.png)

Tick a box to grant a permission to a role, and add your own roles (e.g. "Archivist"). The database enforces the matrix through row-level security, so it holds even if someone calls the API directly. Defaults:

| Permission | Contributor | Editor | Moderator | Admin |
|---|:-:|:-:|:-:|:-:|
| Edit content (pages, facts, articles, tags on pages) | ✓ | ✓ | ✓ | ✓ |
| View private pages (drafts not yet published) | ✓ | ✓ | ✓ | ✓ |
| Upload media | ✓ | ✓ | ✓ | ✓ |
| Create tags | ✓ | ✓ | ✓ | ✓ |
| Review tips | | ✓ | ✓ | ✓ |
| Bulk map tools (imports) | | ✓ | ✓ | ✓ |
| Manage base layers (add, edit and remove them; save workbench books as layers) | | ✓ | ✓ | ✓ |
| Moderate (delete others' content, lock & feature articles) | | | ✓ | ✓ |
| Clean up timelines (review and apply timeline fixes) | | | ✓ | ✓ |
| Manage users | | | | ✓ |
| Manage site settings | | | | ✓ |
| Manage records (Admin → Records: bulk edits, change sets, audit log) | | | | ✓ |

**Users** (*Admin → Users*):
- Change roles and suspend accounts. Suspended users can still read.
- **Make accounts** (*+ New account*): email, display name, role, and a password you give them or one made up (shown once). They can sign in at once, with no email to confirm.
- **Set someone's password** (*Set password…* on their row), or keep it and just require a new one.
- **Must change password at next sign-in:** until they choose their own, they're sent to *Choose a new password* and can read but not change anything (the API refuses their changes too). The flag lives in the account's auth record, so they can't clear it themselves.
- Only an admin can make an admin account, or set an admin's password.
- These need `SUPABASE_SERVICE_ROLE_KEY` on the server.
- Email addresses appear here when `SUPABASE_SERVICE_ROLE_KEY` is set.
- The last admin can't be demoted or suspended.

Everyone can manage their own profile, email and password at **Account**.

### Keeping quality up

| | |
|---|---|
| ![Maintenance](docs/images/maintenance.png) | **Maintenance** shows article status counts and work queues computed from the data: not on the map, no citations, no photos, thin article, no condition history, not connected to anything. |
| ![Timeline](docs/images/timeline.png) | **Timeline** is a city-wide chronology by decade: events, things built and demolished, and decline milestones. |
| ![Tags](docs/images/tags.png) | **Tags** shows the trait tree with usage counts. Contributors can add sub-traits as they tag. |

**Timeline cleanup** (*Admin → Timelines*, or *More → Clean up timeline* on a page). Facts arrive one at a time from many tools, so timelines collect loose ends: *Active* still open after *Abandoned* starts, a building with no condition at all, an undated point that reads as "always there", a tenant still listed after the building was demolished. The cleanup reads the page as a whole and proposes the edits that make it one continuous story within its lifespan:

| Section | What it does |
|---|---|
| Lifespan | Ends it at a recorded demolition. *Suggests* a start from the earliest dated fact, or moving the end to a demolition date that disagrees with it |
| Conditions | One chain from start to end: *Active* when nothing is recorded or before the first recorded condition (e.g. before abandonment); gaps carried forward; overlaps closed; repeats merged; clipped to the lifespan; *Demolished* (*Vacated* for streets) added when the lifespan ends without one. *Suggests* removing conditions recorded after the end |
| Shapes | One footprint, point or line covers the whole lifespan; redrawn ones follow each other |
| Addresses | A single address covers the building's lifespan; several (corner buildings) are kept within it |
| Names, facts | Official renamings follow each other; dated names and facts stay within the lifespan |
| Relations | Links with no dates take them from their source: an event's dates when either side is an event (a purchase "affected" the building when the purchase happened), otherwise the subject's lifespan within the other side's. Occupants (and tenants of its storefronts and suites) end when the place stops being in use: the first vacant, closed, abandoned or demolished condition after they moved in; "designed by" / "built by" are set to (or clamped into) its *Under construction* period, or the year it was built when none is recorded; links stay within both sides' lifespans. *Suggests* starting an undated occupancy or ownership with the place |
| Spaces | Storefronts and suites end with their building |

Event, organization and person pages get the link rules too, and events appear in *Admin → Timelines*. Fixes are ticked by default; suggestions are not. Dates are compared at their precision, so "until 1949" followed by "from 1950" is continuous, not a gap. Some things need a person and are only listed: several undated conditions, footprints that start together (wings drawn separately), a fact entirely outside the lifespan, and a page that holds two buildings (in use again after *Demolished*), which links to *Duplicate*. Added conditions are marked *approximate* with a note, and every edit goes through the page history. On a building, *Then tidy its interior spaces* (ticked by default) carries on into its storefronts, suites and halls, and spaces inside those: after the building's own fixes, each space gets its recommended fixes, so its conditions, shapes and tenants end with the building. Anything ignored on a space stays ignored.

**Changes** lists every edit to prose and facts. Each page's **History** shows its revisions, every fact change and its article status transitions.

---

## How the data model works

Most wikis store pages. Decaynet stores **entities, components and time**, and pages are views over them.

| Layer | What it is | Tables / functions |
|---|---|---|
| **Entities** | Just an id, a kind, a slug and a lifespan | `entities` |
| **Components** | Narrow tables, one per kind of fact | `entity_names`, `entity_geometries`, `entity_states`, `entity_attributes`, `addresses`, `relations`, `entity_tags` |
| **Systems** | SQL functions that fold facts into an answer *as of a date* | `map_snapshot`, `entity_snapshot`, `entity_timeline`, `chronology`, `moments_near`, `building_spaces`, `tags_at`… |

**Every fact is temporal.** All component tables share one header (`LIKE internal.temporal_fact`):

```
valid_from, valid_from_precision   -- 1926 · 1920s · May 1926 · 1926-05-12
valid_to,   valid_to_precision     -- blank = still true
valid  (generated daterange)       -- the window, widened to its precision
confidence                         -- confirmed · probable · approximate · speculative · disputed
source_id, source_detail, note     -- citation + "p. 42"
```

- **Fuzzy windows:** "active until 1975" at year precision stays true for all of 1975. When facts overlap, the one that started most recently wins.
- **Nothing is overwritten.** A renaming adds a name row, a fire adds a condition row, and a move adds a geometry row.
- **Two clocks:** *valid time* (when it was true on the ground) lives on the facts; *record time* (when someone wrote it down) lives in `change_log` and `article_revisions`.
- **Building → space → tenant:** spaces are entities `part_of` a building, with polygons inside its footprint; tenants `occupy` spaces.
- **Tags** form a tree inside facets; tagging a sub-trait implies its ancestors, and tag assignments are dated.
- **Permissions:** every RLS policy calls `has_permission()`, which reads the roles × permissions tables.
- **Visibility:** `entities.is_private` hides a page and, through `entity_hidden()` in each table's read policy, everything attached to it. The SQL systems run as the caller, so map snapshots, search and timelines respect it automatically.

Key RPCs:

| Function | Returns |
|---|---|
| `map_snapshot(at, kinds, bbox, ghosts, tag)` | GeoJSON of everything standing on a date (and ghosts), with names, condition and tenants as of then |
| `entity_snapshot(id, at)` / `entity_timeline(id)` / `entity_relations(id)` | One entity folded to a date / every fact in order / all edges with period-correct names |
| `moments_near(at, years)` / `chronology(from, to)` | Events and photos near a date / the city-wide chronology |
| `search_entities(q)` | Fuzzy search across current and historic names |
| `advanced_search(p)` | Every filter at once (one JSON object), within years; the map's *Find in* uses it for the year and the five before |
| `search_addresses(q)` | Fuzzy search across street addresses, with the linked page and a map point |
| `building_spaces(id, at)` / `add_space(...)` | Spaces and tenants of a building / validated space creation |
| `entities_in_area(...)` / `retire_area(...)` / `import_features(...)` | Workbench bulk tools |
| `move_shapes(...)` / `name_pages(...)` / `redraw_shape(...)` | Workbench selection: move in place, name from a year, new shape from a year |
| `end_pages(...)` / `start_after_pages(...)` / `reopen_pages(...)` / `set_condition_pages(...)` | Workbench selection: demolished by a year, not built yet in a year, still standing in a year, a condition from a year |
| `match_import_candidates(...)` / `apply_import(...)` / `undo_import(...)` | OHM / Wikidata import: match, apply a reviewed plan, undo |
| `match_table_rows(...)` / `apply_table_import(...)` | Spreadsheet import: match rows to pages, buildings (by address in a year) and storefronts; write the reviewed rows as one undoable import |
| `add_spaces(building, spaces)` | Spaces in one go (one per pasted polygon), each with an optional first name and address; all or none |
| `save_article(...)` / `set_article_status(...)` | Atomic revision + status transitions |

---

## Uploads: photos, video and size limits

Files go from the browser straight to Supabase Storage (the app server never handles them), into the public `media` bucket, with a progress count for each.

- **Size:** the all-in-one stack accepts files up to **500 MB**. Change it with `UPLOAD_SIZE_LIMIT` (bytes) and restart the `storage` service. With your own Supabase, it's the project's *Upload file size limit* (*Storage → Settings*; the hosted free plan's ceiling is 50 MB). A file over the limit is refused with its size in the message; the rest of the batch is still added, and the refused file stays in the list, marked, to leave out or try again.
- **Video formats:** anything is stored, but browsers play MP4 (H.264) and WebM everywhere. An iPhone's HEVC `.mov` plays in Safari and may not elsewhere: export it as *Most Compatible*, or convert it, for everyone to see it.
- **A reverse proxy in front** (Nginx, Caddy, Traefik) has its own body limit for `api.…` (Nginx's default is 1 MB: set `client_max_body_size 500m;`), and its timeouts must allow a slow upload to finish.
- **Disk:** files live in the `storage-data` volume; back it up with the database.

## Configuration reference

Almost everything is configured in the app: **Admin → Site settings** (identity, region, map, units, address format, language, sign-ups, tips, captcha, analytics) and **Admin → Vocabulary**. Environment variables cover only infrastructure:

**All-in-one stack (`docker-compose.yml`)**

| Variable | Purpose |
|---|---|
| `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY` | Required. Generate with `generate-secrets` (see Quick start) |
| `ORIGIN` | Public URL of the site (default `http://localhost:3000`) |
| `SUPABASE_PUBLIC_URL` | Public URL of the Supabase gateway (default `http://localhost:8000`) |
| `SEED` | `1` loads the Gary demo into an empty database |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Create the first admin on start (only while the site has none) |
| `SETUP_TOKEN` | Fixed code for the `/setup` wizard (default: random, printed in the app logs) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL`, `SMTP_SENDER_NAME`, `MAILER_AUTOCONFIRM` | Email for auth |
| `PORT`, `KONG_HTTP_PORT`, `POSTGRES_HOST_PORT` | Published ports (3000 / 8000 / 5432) |
| `DECAYNET_IMAGE`, `DECAYNET_MIGRATE_IMAGE` | App / migrator images (default `ghcr.io/cthulhuonice/…:latest`) |
| `SUPABASE_POSTGRES_IMAGE`, `SUPABASE_AUTH_IMAGE`, `SUPABASE_REST_IMAGE`, `SUPABASE_STORAGE_IMAGE`, `SUPABASE_KONG_IMAGE` | Override Supabase images |
| `ADDRESS_HEADER`, `XFF_DEPTH` | Real client IPs behind a reverse proxy |
| `NODE_IMAGE`, `PG_IMAGE` | Base images when building with `docker-compose.build.yml` |
| `JWT_EXP` | Access-token lifetime in seconds (default 3600) |
| `UPLOAD_SIZE_LIMIT` | The largest media file one upload may be, in bytes (default 524288000, 500 MB). See [Uploads](#uploads-photos-video-and-size-limits) |

**External Supabase (`docker-compose.external.yml`, or `npm run dev`)**

| Variable | Purpose |
|---|---|
| `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY` | Supabase URL and anon key as browsers reach them |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only. Needed for anonymous tips and for emails in user admin |
| `SUPABASE_INTERNAL_URL` | How the server reaches Supabase, if different from the public URL |
| `ORIGIN`, `ADDRESS_HEADER`, `XFF_DEPTH`, `BODY_SIZE_LIMIT`, `PORT`, `HOST` | Standard SvelteKit adapter-node settings |
| `DATABASE_URL`, `SEED` | For the migration runner |
| *(upload size)* | Set in your Supabase project (*Storage → Settings → Upload file size limit*; the hosted free plan stops at 50 MB). See [Uploads](#uploads-photos-video-and-size-limits) |
| `NOMINATIM_URL` | Optional: your own Nominatim search endpoint (`https://…/search`) for address search and the workbench's street corners, instead of nominatim.openstreetmap.org |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `SETUP_TOKEN` | First admin (see [First admin](#first-admin)); needs the service-role key |

## Project layout

```
Dockerfile                       app image (adapter-node) + migration runner image
docker-compose.yml               all-in-one: app + self-hosted Supabase (Portainer-ready, no mounts/builds)
docker-compose.build.yml         override to build the app/migrator images from this checkout
docker-compose.external.yml      app + migrator against an existing Supabase
.github/workflows/docker.yml     builds and publishes the images to GHCR (amd64 + arm64)
docs/generate-secrets.html       offline, in-browser secrets generator
docker/migrate.sh                idempotent migration runner (Supabase-compatible history)
docker/generate-secrets.mjs      generates the database password, JWT secret and API keys
supabase/migrations/             0001 foundation · 0002 components · 0003 articles · 0004 systems
                                 0005 security/audit/storage · 0006 vocabulary · 0007 tags
                                 0008 permissions/settings · 0009 tips · 0010 spaces/layout tools
                                 0011 session-only overlays + source link · 0012 external ids & import
                                 0013 region-agnostic settings (units, address format, language, bounds)
                                 0014 private pages (visibility enforced by RLS)
                                 … 0041 cleanup reaches interior spaces · 0042 move / name / redraw
                                 0043 spreadsheet import · 0044 its citations, spaces' first names
                                 and addresses · 0045–0047 sheet rows over time, not seen yet,
                                 spaces fit any footprint · 0048 advanced search · 0049 records
                                 … 0055 banners · 0056 page bundles (JSON import) · 0059 media in records · 0060 bundle lifespans update · 0061 queries · 0062 group by · 0063 imports merge facts · 0064 text lengths · 0065 district types · 0066 in bundles · 0067 map colours · 0068 analytics · 0069 import speed · 0070 import speed (permission checks, similar names) · 0071 imports rename pages · 0072 aerial layers · 0073 similar names · 0074 import sources speed · 0075 records uncited for admins · 0076 duplicates, merge relations · 0077 imports without JIT, big outlines · 0078 page addresses · 0079 Vitro, 3D heights · 0080–0082 building spaces, floor numbering · 0083 archived media links · 0084 YouTube copies (PreserveTube) · 0085 base layers, saved books · 0086 From above gallery setting · 0087 performance (read rules, the map's snapshot) · 0088 base layer sets
                                 (each file's header explains it)
supabase/seed.sql                optional Gary, Indiana demo (settings, pages, eras)
src/lib/map/style.ts             MapLibre layers for snapshots, ghosts, spaces, moments
src/lib/components/              TimeMachineMap, YearSlider, EntityPanel, Timeline, MiniMap,
                                 GeometryPicker, EntityPicker, TemporalFields, TagSelect, TagChips…
src/lib/server/                  db helpers, forms, markdown, banners, page bundles (export/import),
                                 service client, tips (captcha/IP)
src/lib/desktop/                 the menu bar, windows, tool palette, and pages in windows (see docs/ui.md)
src/lib/workbench/               the workbench (Workbench.svelte) and a component per window; alignment files, book export, canvas, selection geometry
src/lib/vitro/                   Vitro: the camera model and solver (camera.ts), the map's camera (mapCamera.ts), snapping
                                 and picking (snaps.ts), Save as image (picture.ts), the editor session
src/lib/server/importers/        OpenHistoricalMap (Overpass) + Wikidata (SPARQL) fetch, combine, match, plan
src/routes/                      the map (+page.svelte), pages, /api endpoints, /import, /tip(s), /admin
docs/images/                     screenshots used in this README
CSVs.md                          writing and importing spreadsheets
docs/bundles.md                  page bundles: whole pages as JSON, for export and import
docs/ui.md                       how the interface is put together: menus, windows, tools
docs/agents.md                   research agents and scripts: accounts, tokens, the import loop, examples
docs/api.md                      the HTTP API, endpoint by endpoint
docs/bundle.schema.json          the page bundle as JSON Schema (npm run docs:schemas writes it)
docs/openapi.json                the API as OpenAPI 3.1 (likewise)
src/lib/apiSchemas.ts            where both come from (also served at /api/schema/bundle.json, with the site's vocabulary put in, and /api/openapi.json)
ROADMAP.md                       long-horizon tracker
```

---

## About the demo data

The demo is **optional**: an install without it starts as an empty, neutral site. With it (`SEED=1`), the site is configured for Gary, Indiana and has about 45 pages to show how the model works: Union Station, City Methodist, Hotel Gary / Genesis Towers, City Hall, the Palace, Emerson School, the Aquatorium, Gary Works, the 1919 steel strike, Mayor Hatcher and others.

- **Coordinates and shapes are approximate placeholders.** Building footprints are rectangles of plausible size, the spaces inside City Methodist and the Palace are schematic, and the lake shoreline and Grand Calumet River course are rough. All of them are flagged *approximate* or *speculative*.
- **Dates come from commonly cited public histories**, and uncertain ones are flagged. Several articles are deliberately marked *Needs sources*.
- The Maintenance page lists everything that still needs a citation, a photo or a traced footprint. Good primary sources:
  - the Calumet Regional Archives (IU Northwest)
  - Sanborn maps
  - city directories
  - the Post-Tribune and the Gary American

---

## Roadmap & contributing

The long-horizon plan, open questions and decision log are in **[ROADMAP.md](ROADMAP.md)**. Pull requests should:

1. add new SQL as a **new migration** (never edit an applied one),
2. pass `npm run check` (and, if they change the bundle format or the API, update `src/lib/apiSchemas.ts`, the docs, and run `npm run docs:schemas`),
3. keep the [data model](#how-the-data-model-works) rule: facts are temporal rows, and systems are SQL.

---

## License

Copyright © 2026 the Decaynet contributors.

This program is free software: you can redistribute it and/or modify it under the terms of the **GNU Affero General Public License** as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of merchantability or fitness for a particular purpose. See [LICENSE](LICENSE) for the full text.

**If you run Decaynet for others over a network, AGPL §13 requires you to offer them the source of the version you run.** The site footer, the About page and the map attribution link to the **Source code URL** in *Admin → Site settings*. If you modify the code, point that URL at your fork.

Content contributed to a Decaynet site (articles, facts, media) is separate from the software and is governed by that site's own terms. Map data © OpenStreetMap contributors (ODbL) where the modern basemap is shown. Imported OpenHistoricalMap and Wikidata data is CC0. Linked Wikimedia Commons images keep their own licenses.
