// The server's half of Administration → Doctor (see $lib/doctor.ts): the questions a map load asks,
// asked one after another and timed. Nothing here changes anything.
import { createClient } from '@supabase/supabase-js';
import { dev } from '$app/environment';
import { env as priv } from '$env/dynamic/private';
import { env as pub } from '$env/dynamic/public';
import { serviceClient } from './admin';
import { fetchSettings, fetchVocabulary } from './db';
import { REQUIRED_SCHEMA, isMissingFunction, schemaStatus } from './schema';
import { median, type DatabaseReport, type ServerReport, type ServerStep } from '$lib/doctor';

export interface DoctorView {
	at: string;
	bbox: [number, number, number, number] | null;
}

/** The process and machine this runs on (the project has no Node types; adapter-node is always Node). */
async function host() {
	// @ts-ignore: see above
	const os = await import('node:os');
	const proc = (globalThis as unknown as { process: { version: string; memoryUsage(): { rss: number } } }).process;
	return { node: proc.version, rssMb: Math.round(proc.memoryUsage().rss / 1048576), load: os.loadavg()[0] as number, cpus: os.cpus().length as number };
}

const gzipped = async (text: string) => (await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).byteLength;

const countPoints = (c: unknown): number => (Array.isArray(c) ? (typeof c[0] === 'number' ? 1 : c.reduce((n: number, x) => n + countPoints(x), 0)) : 0);

export async function examine(locals: App.Locals, view: DoctorView): Promise<ServerReport> {
	const sb = locals.supabase;
	const steps: ServerStep[] = [];
	async function timed<T extends { error?: { message: string } | null } | unknown>(id: string, label: string, f: () => PromiseLike<T>): Promise<T | null> {
		const t = performance.now();
		try {
			const r = await f();
			const err = (r as { error?: { message: string } | null } | null)?.error;
			steps.push({ id, label, ms: performance.now() - t, ...(err ? { error: err.message } : {}) });
			return r;
		} catch (e) {
			steps.push({ id, label, ms: performance.now() - t, error: (e as Error).message ?? String(e) });
			return null;
		}
	}

	const pings: number[] = [];
	for (let i = 0; i < 6; i++) {
		const t = performance.now();
		await sb.rpc('schema_version');
		if (i) pings.push(performance.now() - t); // the first may open a connection
	}
	steps.push({ id: 'ping', label: 'The smallest question to the database', ms: median(pings) });
	await timed('auth', 'Who is signed in', () => sb.auth.getUser());

	// what the map's page waits for
	await timed('page:vocabulary', 'the vocabulary', () => fetchVocabulary(sb));
	await timed('page:settings', 'the site settings', () => fetchSettings(sb));
	await timed('page:layers', 'the list of base layers', () => sb.from('base_layers').select('*'));
	await timed('page:extent', "the slider's range", () => sb.rpc('timeline_extent'));
	await timed('page:years', "the slider's histogram", () => sb.rpc('chronology_years', { p_from: '1800-01-01' }));
	await timed('page:tags', 'the tags', () => sb.from('tag_index').select('*'));

	// what the map asks for
	const box = view.bbox ? { p_west: view.bbox[0], p_south: view.bbox[1], p_east: view.bbox[2], p_north: view.bbox[3] } : {};
	const args = { p_at: view.at, p_kinds: null, p_ghosts: true, p_tag: null, ...box };
	const snap = await timed('snapshot', "The year's shapes", () => sb.rpc('map_snapshot', args));
	const fc = ((snap as { data?: GeoJSON.FeatureCollection } | null)?.data ?? { features: [] }) as GeoJSON.FeatureCollection;
	const ids = fc.features.filter((f) => ['building', 'infrastructure', 'space'].includes(f.properties?.kind)).map((f) => String(f.properties?.id));
	if (ids.length) await timed('heights', "The buildings' heights", () => sb.rpc('building_heights', { p_at: view.at, p_ids: [...new Set(ids)] }));
	await timed('moments', 'Events and photos near the year', () => sb.rpc('moments_near', { p_at: view.at, p_years: 5, ...box }));

	// the same map for a visitor, and with no read rules: the better of two, taken in turn
	const url = priv.SUPABASE_INTERNAL_URL || pub.PUBLIC_SUPABASE_URL;
	const visitor = url && pub.PUBLIC_SUPABASE_ANON_KEY ? createClient(url, pub.PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
	const service = serviceClient();
	const best = { visitor: null as number | null, service: null as number | null };
	for (let i = 0; i < 2; i++)
		for (const [who, client] of [['visitor', visitor], ['service', service]] as const) {
			if (!client) continue;
			const t = performance.now();
			const { error } = await client.rpc('map_snapshot', args);
			if (!error) best[who] = Math.min(best[who] ?? Infinity, performance.now() - t);
		}

	const text = JSON.stringify(fc);
	const kinds = new Map<string, { features: number; bytes: number }>();
	let points = 0;
	for (const f of fc.features) {
		const k = kinds.get(f.properties?.kind) ?? { features: 0, bytes: 0 };
		k.features++;
		k.bytes += JSON.stringify(f).length;
		kinds.set(f.properties?.kind, k);
		if (f.geometry && 'coordinates' in f.geometry) points += countPoints(f.geometry.coordinates);
	}

	const report = await sb.rpc('map_doctor', { p_at: view.at, ...box });

	const t = performance.now();
	await new Promise((r) => setTimeout(r, 20));
	const loop = Math.max(0, performance.now() - t - 21);
	const schema = await schemaStatus(sb);

	return {
		dev,
		steps,
		snapshot: {
			visitorMs: best.visitor,
			unrestrictedMs: best.service,
			bytes: new Blob([text]).size,
			gzipBytes: await gzipped(text),
			features: fc.features.length,
			points,
			byKind: [...kinds].map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.bytes - a.bytes)
		},
		database: report.error ? null : (report.data as DatabaseReport),
		databaseError: report.error ? (isMissingFunction(report.error) ? 'This database is from before the Doctor (migration 0089).' : report.error.message) : null,
		host: { ...(await host()), loop_ms: loop },
		schema: { ok: schema.ok, have: schema.have, need: REQUIRED_SCHEMA }
	};
}
