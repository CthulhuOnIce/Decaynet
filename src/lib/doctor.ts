// Administration → Doctor: what a map load is made of, and what's slow about it. The measurements come
// from the app server (server/doctor.ts), the database (map_doctor(), migration 0089) and a real map
// opened in the browser (the page itself); this file only reads them, so the rules can be tested
// (npm run test:doctor) and new ones are easy to add: write a rule, put it in RULES.

export interface ServerStep {
	id: string;
	label: string;
	ms: number;
	error?: string;
}

export interface DatabaseReport {
	ms: { snapshot: number; heights: number; moments: number };
	tables: { table: string; rows: number; dead: number; analyzed: string | null; changed: number; seq_scans: number; idx_scans: number; bytes: number }[];
	indexes: { missing: string[]; invalid: string[] };
	totals: { shapes: number; points: number };
	heaviest: { name: string; slug: string; kind: string; points: number }[];
	slow_statements: { query: string; calls: number; mean_ms: number; total_ms: number }[];
	long_running: number;
	settings: { version: string; jit: string; shared_buffers: number; connections: number; max_connections: number };
	database_bytes: number;
	cache_hit: number | null;
}

export interface ServerReport {
	dev: boolean;
	steps: ServerStep[];
	/** the map's data, as asked for by… */
	snapshot: {
		/** an anonymous visitor (read rules in full) */
		visitorMs: number | null;
		/** nobody in particular: no read rules (the service key); null without one */
		unrestrictedMs: number | null;
		bytes: number;
		gzipBytes: number;
		features: number;
		points: number;
		byKind: { kind: string; features: number; bytes: number }[];
	};
	database: DatabaseReport | null;
	/** why there's no database report */
	databaseError: string | null;
	host: { node: string; rssMb: number; loop_ms: number; load: number; cpus: number };
	schema: { ok: boolean; have: string | null; need: string };
}

export interface TileHost {
	host: string;
	what: 'streets' | 'base layer' | 'labels' | 'other';
	count: number;
	medianMs: number;
	worstMs: number;
	failed: number;
}

export interface BrowserReport {
	/** ms since the test map was opened; null when it never got there */
	marks: { response: number; engine: number | null; style: number | null; dataAsked: number | null; data: number | null; idle: number | null };
	timedOut: boolean;
	scripts: { count: number; bytes: number; ms: number };
	/** the map's data over the wire */
	snapshot: { ms: number; serverMs: number | null; transferred: number; decoded: number } | null;
	tiles: TileHost[];
	/** the base layer tested, and how many layers it's made of (a set) */
	baseLayer: { label: string; parts: number } | null;
	renderer: string | null;
	/** other pages, by how long each took to answer */
	pages: { path: string; label: string; ms: number; bytes: number; status: number }[];
}

export type Severity = 'bad' | 'warn' | 'info';
export interface Finding {
	id: string;
	severity: Severity;
	title: string;
	/** the measurements behind it */
	evidence: string;
	fix: string;
	/** roughly what it costs a map load, for putting the worst first */
	ms: number;
	href?: string;
	links?: { href: string; label: string }[];
}

export interface Stage {
	id: string;
	label: string;
	start: number;
	ms: number;
}

const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} s` : `${Math.round(n)} ms`);
export const bytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const count = (n: number) => n.toLocaleString('en');
export const median = (v: number[]) => {
	const s = [...v].sort((a, b) => a - b);
	return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/** The load, end to end: one stage after another. */
export function stages(b: BrowserReport): Stage[] {
	const m = b.marks;
	const points: [string, string, number | null][] = [
		['page', 'The page answers', m.response],
		['scripts', 'Scripts arrive and start', m.engine],
		['style', 'The map sets itself up', m.style],
		['data', "The year's shapes are fetched", m.data],
		['draw', 'Tiles arrive and it draws', m.idle]
	];
	const out: Stage[] = [];
	let at = 0;
	for (const [id, label, end] of points) {
		if (end == null) break;
		out.push({ id, label, start: at, ms: Math.max(0, end - at) });
		at = Math.max(at, end);
	}
	return out;
}

type Rule = (s: ServerReport, b: BrowserReport | null) => Finding | Finding[] | null | false | undefined;
const step = (s: ServerReport, id: string) => s.steps.find((x) => x.id === id)?.ms ?? 0;
const grade = (v: number, warn: number, bad: number): Severity | null => (v >= bad ? 'bad' : v >= warn ? 'warn' : null);

const RULES: Rule[] = [
	(s) =>
		!s.schema.ok && {
			id: 'schema',
			severity: 'bad',
			ms: 1e6,
			title: 'The database is behind this version of the app',
			evidence: `Its newest migration is ${s.schema.have ?? 'unknown'}; the app needs ${s.schema.need}. Speed-ups that come as migrations aren't in place.`,
			fix: 'Run the migrate step (docker compose pull && docker compose up -d), then test again.'
		},
	(s) =>
		s.dev && {
			id: 'dev',
			severity: 'info',
			ms: 0,
			title: 'This is the development server',
			evidence: 'Scripts are sent one by one and unminified, so the script timings here are much worse than on the built site.',
			fix: 'Test the built app before acting on script timings.'
		},
	// ---- between the app and the database
	(s) => {
		const v = step(s, 'ping');
		const severity = grade(v, 25, 80);
		return (
			severity && {
				id: 'far-database',
				severity,
				ms: v * 5,
				title: 'The database is slow to reach',
				evidence: `The smallest possible question takes ${ms(v)} to come back; next door it takes under 10 ms. Every page asks several.`,
				fix: 'Run the app and Supabase on the same machine or in the same region, and point SUPABASE_INTERNAL_URL at the private address so requests skip the public proxy.'
			}
		);
	},
	(s) => {
		const v = step(s, 'auth');
		return (
			v >= 150 && {
				id: 'auth',
				severity: 'warn',
				ms: v,
				title: 'Checking who is signed in is slow',
				evidence: `The auth server took ${ms(v)}. Visitors who aren't signed in don't pay this.`,
				fix: 'Check the auth container and SUPABASE_INTERNAL_URL.'
			}
		);
	},
	// ---- the map's query
	(s) => {
		const db = s.database?.ms.snapshot;
		if (db == null) return null;
		const severity = grade(db, 250, 900);
		return (
			severity && {
				id: 'snapshot-query',
				severity,
				ms: db,
				title: "The map's query is slow inside the database",
				evidence: `${ms(db)} for ${count(s.snapshot.features)} shapes in this view, with no network and no read rules.`,
				fix: 'See the other findings about tables, indexes and shapes: they are the usual causes. Otherwise the view holds a lot: open the map closer in (Site settings → Map), or give the database more CPU.',
				href: '/admin/settings'
			}
		);
	},
	(s) => {
		const { visitorMs: v, unrestrictedMs: u } = s.snapshot;
		if (v == null || u == null) return null;
		const extra = v - u;
		return (
			extra >= 120 &&
			v >= u * 1.5 && {
				id: 'read-rules',
				severity: extra >= 500 ? 'bad' : 'warn',
				ms: extra,
				title: 'Checking what visitors may see takes much of the time',
				evidence: `The same map takes ${ms(v)} for a visitor and ${ms(u)} with no read rules.`,
				fix: 'Look for a read policy that calls a function on every row (Postgres can\'t inline one with a subquery). Migration 0087 fixed the ones that came with Decaynet; a policy added since would bring it back.'
			}
		);
	},
	(s) => {
		const db = s.database;
		return (
			db?.settings.jit === 'on' &&
			db.ms.snapshot >= 200 && {
				id: 'jit',
				severity: 'warn',
				ms: Math.min(db.ms.snapshot * 0.4, 500),
				title: 'Postgres may be compiling the query each time (JIT)',
				evidence: `jit is on, and the map's query takes ${ms(db.ms.snapshot)}: long enough for compiling to start, and too short for it to pay off.`,
				fix: "Turn it off for the site's requests: alter role authenticator set jit = off; then notify pgrst, 'reload config'; and compare."
			}
		);
	},
	(s) => {
		const missing = s.database?.indexes.missing ?? [];
		return (
			missing.length > 0 && {
				id: 'missing-index',
				severity: 'bad',
				ms: (s.database?.ms.snapshot ?? 0) + 1,
				title: `${missing.length === 1 ? 'An index is' : `${missing.length} indexes are`} missing`,
				evidence: `The map looks these up for every shape: ${missing.join(', ')}.`,
				fix: 'Run the migrate step again. If they were dropped by hand, make them again (gist for geom, btree for the rest).'
			}
		);
	},
	(s) => {
		const invalid = s.database?.indexes.invalid ?? [];
		return (
			invalid.length > 0 && {
				id: 'invalid-index',
				severity: 'warn',
				ms: 50,
				title: 'An index was left half-built',
				evidence: `Postgres keeps these up to date but never uses them: ${invalid.join(', ')}.`,
				fix: 'reindex index concurrently <name>; for each.'
			}
		);
	},
	(s) => {
		const stale = (s.database?.tables ?? []).filter((t) => t.rows >= 1000 && (!t.analyzed || t.changed > t.rows * 0.3));
		return (
			stale.length > 0 && {
				id: 'stale-stats',
				severity: 'warn',
				ms: 100,
				title: "Postgres's idea of the tables is out of date",
				evidence: `${stale.map((t) => `${t.table}: ${count(t.rows)} rows, ${t.analyzed ? `${count(t.changed)} changed since it last looked` : 'never analysed'}`).join('; ')}. It plans queries from this; a big import leaves it wrong for a while.`,
				fix: `Run: analyze ${stale.map((t) => t.table).join(', ')};`
			}
		);
	},
	(s) => {
		const bloated = (s.database?.tables ?? []).filter((t) => t.dead > 5000 && t.dead > t.rows * 0.4);
		return (
			bloated.length > 0 && {
				id: 'dead-rows',
				severity: 'warn',
				ms: 80,
				title: 'Tables are full of deleted rows',
				evidence: bloated.map((t) => `${t.table}: ${count(t.dead)} dead for ${count(t.rows)} live`).join('; ') + '.',
				fix: `Run: vacuum analyze ${bloated.map((t) => t.table).join(', ')};`
			}
		);
	},
	(s) => {
		const d = s.database;
		return (
			!!d &&
			d.cache_hit != null &&
			d.cache_hit < 0.95 &&
			d.database_bytes > d.settings.shared_buffers && {
				id: 'cold-cache',
				severity: d.cache_hit < 0.85 ? 'bad' : 'warn',
				ms: 200,
				title: 'The database reads from disk more than it should',
				evidence: `${(d.cache_hit * 100).toFixed(1)}% of reads were already in memory (99% is usual). The database is ${bytes(d.database_bytes)}; its cache is ${bytes(d.settings.shared_buffers)}.`,
				fix: 'Raise shared_buffers (about a quarter of the memory) or give the machine more.'
			}
		);
	},
	(s) => {
		const d = s.database;
		if (!d) return null;
		const full = d.settings.connections / d.settings.max_connections;
		return (
			(d.long_running > 0 || full > 0.8) && {
				id: 'busy-database',
				severity: 'warn',
				ms: 150,
				title: 'The database is busy with something else',
				evidence: `${d.long_running} statement${d.long_running === 1 ? ' has' : 's have'} been running for over 5 seconds; ${d.settings.connections} of ${d.settings.max_connections} connections are in use.`,
				fix: 'An import or a backup will do this: test again when it has finished. If it stays, look at pg_stat_activity.'
			}
		);
	},
	(s) => {
		const v = step(s, 'heights');
		return (
			v >= 250 && {
				id: 'heights',
				severity: v >= 800 ? 'bad' : 'warn',
				ms: v,
				title: "Working out the buildings' heights is slow",
				evidence: `${ms(v)} on top of the map's own query${s.database ? ` (${ms(s.database.ms.heights)} of it in the database; the rest is sending the list of buildings there and back)` : ''}.`,
				fix: 'It grows with the number of buildings in view: open the map closer in.',
				href: '/admin/settings'
			}
		);
	},
	(s) => {
		const v = step(s, 'moments');
		return (
			v >= 300 && {
				id: 'moments',
				severity: 'warn',
				ms: v,
				title: 'Events and photos near the year are slow to find',
				evidence: `${ms(v)}. Every event and photo within five years is located, wherever it is, before the view is applied.`,
				fix: 'Check for a large import of undated-to-a-decade photos: each one counts for every year it might be from.'
			}
		);
	},
	// ---- how much there is
	(s) => {
		const { bytes: raw, gzipBytes: gz, features, byKind } = s.snapshot;
		const severity = grade(gz, 400_000, 1_500_000) ?? grade(raw, 3_000_000, 12_000_000);
		const top = byKind[0];
		return (
			severity && {
				id: 'big-snapshot',
				severity,
				ms: gz / 1250 + raw / 20_000, // ~10 Mbit/s to send, ~20 MB/s to read and hand to the map
				title: 'A lot is sent for each year',
				evidence: `${bytes(raw)} (${bytes(gz)} compressed) for ${count(features)} shapes${top ? `; ${top.kind} makes up ${Math.round((top.bytes / raw) * 100)}% of it` : ''}.`,
				fix: 'Open the map closer in, so less is in view at first. If a few shapes carry most of the points, simplify those (below).',
				href: '/admin/settings'
			}
		);
	},
	(s) => {
		const d = s.database;
		if (!d || d.totals.points < 20_000) return null;
		const heavy = d.heaviest.filter((h) => h.points >= 1500);
		const sum = heavy.reduce((n, h) => n + h.points, 0);
		return (
			sum >= d.totals.points * 0.25 && {
				id: 'heavy-shapes',
				severity: sum >= d.totals.points * 0.5 ? 'bad' : 'warn',
				ms: sum / 150,
				title: `${heavy.length === 1 ? 'One shape has' : `${heavy.length} shapes have`} far more detail than the rest`,
				evidence: `${count(sum)} of the ${count(d.totals.points)} points in this view (${Math.round((sum / d.totals.points) * 100)}%). They are sent and drawn again for every year.`,
				fix: 'Redraw or re-import them simplified: a shoreline or a city limit rarely needs a point every metre.',
				links: heavy.map((h) => ({ href: `/e/${h.slug}/facts#geometry`, label: `${h.name} (${count(h.points)})` }))
			}
		);
	},
	// ---- between the app and the browser
	(_s, b) => {
		const r = b?.snapshot;
		return (
			!!r &&
			r.decoded > 50_000 &&
			r.transferred > r.decoded * 0.8 && {
				id: 'uncompressed',
				severity: 'bad',
				ms: r.decoded / 1250,
				title: "The map's data arrives uncompressed",
				evidence: `${bytes(r.transferred)} came over the wire for ${bytes(r.decoded)} of data. The app compresses it, so something in between undoes that.`,
				fix: 'Let the reverse proxy pass Accept-Encoding through to the app, and not unpack answers.'
			}
		);
	},
	(_s, b) => {
		const r = b?.snapshot;
		if (!r || r.serverMs == null) return null;
		const net = r.ms - r.serverMs;
		const severity = grade(net, 400, 1500);
		return (
			severity && {
				id: 'slow-line',
				severity,
				ms: net,
				title: 'The connection between you and the server is slow',
				evidence: `The map's data took ${ms(r.ms)} to arrive, ${ms(r.serverMs)} of it being worked out: the other ${ms(net)} was on the way.`,
				fix: 'Check the proxy or tunnel in front of the app, and compare from another network: this one may just be yours.'
			}
		);
	},
	(s, b) => {
		if (!b) return null;
		const v = b.marks.response;
		const slowest = s.steps.filter((x) => x.id.startsWith('page:')).sort((a, z) => z.ms - a.ms)[0];
		const severity = grade(v, 600, 1800);
		return (
			severity && {
				id: 'slow-page',
				severity,
				ms: v,
				title: 'The page itself is slow to answer',
				evidence: `${ms(v)} before anything can start loading.${slowest ? ` The slowest thing it waits for: ${slowest.label} (${ms(slowest.ms)}).` : ''}`,
				fix: 'If that one is large, it is the thing to look into; if none is, the time goes on the way to the server.'
			}
		);
	},
	(s, b) => {
		if (!b || s.dev) return null;
		const { bytes: size, ms: took } = b.scripts;
		return (
			(size > 4_000_000 || took > 2000) && {
				id: 'scripts',
				severity: 'warn',
				ms: took,
				title: 'Scripts are slow to arrive',
				evidence: `${b.scripts.count} files, ${bytes(size)} unpacked, over ${ms(took)}. Returning visitors have them already.`,
				fix: 'Make sure the proxy keeps the long cache headers on /_app/immutable, and speaks HTTP/2.'
			}
		);
	},
	// ---- pictures under the map
	(_s, b) =>
		(b?.tiles ?? []).flatMap((t): Finding[] => {
			const name = t.what === 'streets' ? 'The street map' : t.what === 'labels' ? "The map's lettering" : t.what === 'base layer' ? `The base layer${b?.baseLayer ? ` “${b.baseLayer.label}”` : ''}` : `${t.host}`;
			const href = t.what === 'base layer' ? '/admin/layers' : t.what === 'streets' ? '/admin/settings' : undefined;
			if (t.failed && t.failed >= t.count * 0.2)
				return [{ id: `tiles-failed:${t.host}`, severity: t.what === 'other' ? 'info' : 'warn', ms: t.worstMs, title: `${name} isn't arriving`, evidence: `${t.failed} of ${t.count} requests to ${t.host} failed.`, fix: "The service may be down, refusing this site, or blocked where you are. If it stays this way, use another one.", href }];
			const severity = grade(t.medianMs, 800, 2500);
			return severity && t.what !== 'other'
				? [{ id: `tiles-slow:${t.host}`, severity, ms: t.medianMs, title: `${name} is slow`, evidence: `${t.count} pictures from ${t.host}: typically ${ms(t.medianMs)}, the slowest ${ms(t.worstMs)}.`, fix: t.what === 'base layer' ? 'A service that draws tiles on request is slow for everyone. A workbench book saved to the site, or a service with ready-made tiles, is much faster.' : 'Set a tile service with more capacity in Site settings.', href }]
				: [];
		}),
	(_s, b) =>
		!!b?.baseLayer &&
		b.baseLayer.parts >= 6 && {
			id: 'big-set',
			severity: 'warn',
			ms: 60 * b.baseLayer.parts,
			title: 'The base layer is many layers in one',
			evidence: `“${b.baseLayer.label}” is a set of ${b.baseLayer.parts}: where they overlap, every one is fetched.`,
			fix: "Give each its own area (Base layers → Edit), so only the ones that cover the view are asked.",
			href: '/admin/layers'
		},
	// ---- in the browser
	(_s, b) =>
		!!b?.renderer &&
		/swiftshader|llvmpipe|software|basic render/i.test(b.renderer) && {
			id: 'no-gpu',
			severity: 'warn',
			ms: 1000,
			title: 'This browser is drawing without a graphics card',
			evidence: `It reports “${b.renderer}”. The map draws many times slower this way, on this computer only.`,
			fix: "Turn on hardware acceleration in the browser's settings, then test again."
		},
	(s, b) => {
		if (b?.marks.idle == null || b.marks.data == null) return null;
		const v = b.marks.idle - b.marks.data;
		const tiles = Math.max(0, ...b.tiles.map((t) => t.worstMs));
		// tiles still arriving explain it better, and have findings of their own
		return (
			v >= 2000 &&
			tiles < v * 0.6 && {
				id: 'slow-draw',
				severity: v >= 5000 ? 'bad' : 'warn',
				ms: v,
				title: 'Drawing takes long once everything is there',
				evidence: `${ms(v)} from the data arriving to the map settling, for ${count(s.snapshot.features)} shapes and ${count(s.snapshot.points)} points.`,
				fix: 'Turn 3D off and compare. If that helps, it is the number of raised buildings in view.'
			}
		);
	},
	(_s, b) =>
		!!b?.timedOut && {
			id: 'never-finished',
			severity: 'bad',
			ms: 25_000,
			title: 'The test map never finished',
			evidence: `It got as far as: ${stages(b).at(-1)?.label.toLowerCase() ?? 'nothing at all'}.`,
			fix: "Open the map in another tab with the browser's console open: an error there will say why."
		},
	// ---- the machine
	(s) => {
		const { loop_ms, load, cpus } = s.host;
		return (
			(loop_ms >= 50 || load > cpus * 1.5) && {
				id: 'busy-host',
				severity: 'warn',
				ms: loop_ms * 5,
				title: 'The server is short of time',
				evidence: `Load ${load.toFixed(1)} on ${cpus} CPU${cpus === 1 ? '' : 's'}; the app waited ${ms(loop_ms)} for a turn.`,
				fix: 'Something else is using the machine (an import, saving a base layer, another container), or it needs more CPU.'
			}
		);
	},
	// ---- the same questions, of the rest of the site
	(_s, b) => {
		const slow = (b?.pages ?? []).filter((p) => p.status < 400 && p.ms >= 1000).sort((a, z) => z.ms - a.ms);
		return (
			slow.length > 0 && {
				id: 'slow-pages',
				severity: slow[0].ms >= 3000 ? 'bad' : 'warn',
				ms: 1,
				title: `${slow.length === 1 ? 'Another page is' : 'Other pages are'} slow too`,
				evidence: slow.map((p) => `${p.label} ${ms(p.ms)}`).join('; ') + '.',
				fix: 'Slow everywhere points at the database or the machine; slow in one place points at that page.',
				links: slow.map((p) => ({ href: p.path, label: p.label }))
			}
		);
	},
	(_s, b) => {
		const broken = (b?.pages ?? []).filter((p) => p.status >= 500 || p.status === 0);
		return (
			broken.length > 0 && {
				id: 'broken-pages',
				severity: 'bad',
				ms: 2,
				title: 'A page is failing',
				evidence: broken.map((p) => `${p.label}: ${p.status || 'no answer'}`).join('; ') + '.',
				fix: "The app's log says why.",
				links: broken.map((p) => ({ href: p.path, label: p.label }))
			}
		);
	},
	(s) => {
		const slow = s.database?.slow_statements ?? [];
		return (
			slow.length > 0 && {
				id: 'slow-statements',
				severity: 'info',
				ms: 0,
				title: 'Statements that have been slow since the counters were last reset',
				evidence: slow.map((q) => `${ms(q.mean_ms)} × ${count(q.calls)}: ${q.query}`).join('\n'),
				fix: 'Imports and clean-ups belong here. A read that shows up with many calls is worth a look.'
			}
		);
	},
	(s) =>
		!!s.databaseError && {
			id: 'no-report',
			severity: 'info',
			ms: 0,
			title: "The database's own report isn't available",
			evidence: s.databaseError,
			fix: 'The rest of the tests still count. Run the migrate step to get it.'
		}
];

const ORDER: Record<Severity, number> = { bad: 0, warn: 1, info: 2 };

/** What's slow, the worst first. */
export function diagnose(s: ServerReport, b: BrowserReport | null): Finding[] {
	return RULES.flatMap((r) => r(s, b) || [])
		.filter((f): f is Finding => !!f)
		.sort((x, y) => ORDER[x.severity] - ORDER[y.severity] || y.ms - x.ms);
}

/** One line: how long it took, and what took the most of it. */
export function verdict(s: ServerReport, b: BrowserReport | null): string {
	const st = b ? stages(b) : [];
	if (!b || !st.length) return "The map's data takes " + ms(step(s, 'snapshot')) + ' to work out.';
	const total = st.at(-1)!.start + st.at(-1)!.ms;
	const top = [...st].sort((a, z) => z.ms - a.ms)[0];
	const tail = `The longest part: ${top.label.charAt(0).toLowerCase()}${top.label.slice(1)} (${ms(top.ms)}).`;
	return b.timedOut ? `The map didn't finish loading. ${tail}` : `The map took ${ms(total)} to load. ${tail}`;
}

export { ms as duration };
