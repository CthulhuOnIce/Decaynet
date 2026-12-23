// The browser's half of Administration → Doctor: opens the real map in a frame on the page and reads
// back how its load went (the marks TimeMachineMap leaves, and the browser's own record of requests).
import { median, type BrowserReport, type TileHost } from './doctor';

const LIMIT = 25_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The box the map asked for, from its own request: so the server is asked the same thing. */
export function askedBox(frame: HTMLIFrameElement): string | null {
	const r = resources(frame).find((x) => x.name.includes('/api/snapshot?'));
	return r ? new URL(r.name).searchParams.get('bbox') : null;
}
const resources = (frame: HTMLIFrameElement) => (frame.contentWindow?.performance.getEntriesByType('resource') ?? []) as PerformanceResourceTiming[];

const hostOf = (url: string) => {
	try {
		return new URL(url).host;
	} catch {
		return '';
	}
};

export async function loadTestMap(frame: HTMLIFrameElement, src: string, about: { streetsUrl: string; baseLayer: { label: string; parts: number; tiles: string[] } | null }): Promise<BrowserReport> {
	const loaded = new Promise((r) => frame.addEventListener('load', r, { once: true }));
	frame.src = src;
	await Promise.race([loaded, wait(LIMIT)]);
	const perf = () => frame.contentWindow!.performance;
	const at = (stage: string) => perf().getEntriesByName(`map:${stage}`)[0]?.startTime ?? null;
	const until = Date.now() + LIMIT;
	while (at('idle') == null && Date.now() < until) await wait(100);

	const nav = perf().getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
	const all = resources(frame);
	const scripts = all.filter((r) => r.initiatorType === 'script' || /\.(js|ts|svelte)(\?|$)/.test(r.name) || r.name.includes('/_app/immutable/'));
	const snap = all.find((r) => r.name.includes('/api/snapshot?'));

	// pictures: by the service they come from
	const streets = hostOf(about.streetsUrl).replace(/^\{[^}]*\}\.?/, '');
	const base = new Set((about.baseLayer?.tiles ?? []).map(hostOf));
	const failed = new Map<string, number>();
	const layers = new Map<string, PerformanceResourceTiming[]>();
	for (const r of all) {
		const h = hostOf(r.name);
		if (!h || (h === location.host && !/\.(pbf|png|webp|jpe?g)(\?|$)/.test(r.name))) continue;
		layers.set(h, [...(layers.get(h) ?? []), r]);
	}
	for (const m of perf().getEntriesByName('map:failed') as PerformanceMark[]) {
		const source = String(m.detail);
		const h = source.startsWith('aerial') ? [...base][0] : source === 'basemap' ? streets : '';
		if (h) failed.set(h, (failed.get(h) ?? 0) + 1);
	}
	const tiles: TileHost[] = [...layers].map(([host, rs]) => ({
		host,
		what: base.has(host) ? 'base layer' : streets && host.endsWith(streets) ? 'streets' : rs.some((r) => /\.pbf(\?|$)/.test(r.name)) ? 'labels' : 'other',
		count: rs.length,
		medianMs: median(rs.map((r) => r.duration)),
		worstMs: Math.max(...rs.map((r) => r.duration)),
		failed: Math.min(rs.length, failed.get(host) ?? 0)
	}));

	return {
		marks: { response: nav?.responseStart ?? 0, engine: at('engine'), style: at('style'), dataAsked: at('asked'), data: at('data'), idle: at('idle') },
		timedOut: at('idle') == null,
		scripts: {
			count: scripts.length,
			bytes: scripts.reduce((n, r) => n + r.decodedBodySize, 0),
			ms: scripts.length ? Math.max(...scripts.map((r) => r.responseEnd)) - Math.min(...scripts.map((r) => r.startTime)) : 0
		},
		snapshot: snap
			? {
					ms: snap.duration,
					serverMs: snap.serverTiming.length ? snap.serverTiming.reduce((n, t) => n + t.duration, 0) : null,
					transferred: snap.transferSize,
					decoded: snap.decodedBodySize
				}
			: null,
		tiles: tiles.filter((t) => t.host),
		baseLayer: about.baseLayer && { label: about.baseLayer.label, parts: about.baseLayer.parts },
		renderer: renderer(),
		pages: []
	};
}

/** What draws WebGL here (a software renderer is why a map crawls on one computer only). */
function renderer(): string | null {
	try {
		const gl = document.createElement('canvas').getContext('webgl');
		if (!gl) return null;
		const ext = gl.getExtension('WEBGL_debug_renderer_info');
		const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
		gl.getExtension('WEBGL_lose_context')?.loseContext();
		return name;
	} catch {
		return null;
	}
}

/** How long each page takes to answer, one at a time. */
export async function timePages(pages: { path: string; label: string }[], onpage: (label: string) => void): Promise<BrowserReport['pages']> {
	const out: BrowserReport['pages'] = [];
	for (const p of pages) {
		onpage(p.label);
		const t = performance.now();
		try {
			const res = await fetch(p.path, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
			const size = (await res.blob()).size;
			out.push({ ...p, ms: performance.now() - t, bytes: size, status: res.status });
		} catch {
			out.push({ ...p, ms: performance.now() - t, bytes: 0, status: 0 });
		}
	}
	return out;
}
