/**
 * The whole book as a zip: for each sheet placed, a world file for the scan at its full resolution
 * in Web Mercator (EPSG:3857) with a .prj, so GIS opens the scan in place; each sheet's alignment
 * file; book.json (the sheets in order) and index.geojson (their outlines); and, if asked, the scans.
 */
import { WEB_MERCATOR_PRJ, fit, toMerc, worldFile, type XY } from '$lib/map/georef';
import { WORLD_EXT, stemOf, type Alignment } from './alignment';

export type BookEntry = {
	name: string;
	scan: () => Promise<Blob>;
	/** where it is now (null: never opened) */
	alignment: Alignment | null;
	aligned: boolean;
	/** its own georeferencing, as it came */
	world: number[] | null;
	prj: string | null;
	/** a sub-map's record of where it was cut from */
	crop: Pick<Alignment, 'crop_of' | 'crop' | 'crop_outline'>;
	/** a sub-map: its image only exists here, so it always goes in */
	isSub: boolean;
};

export async function packBook(entries: BookEntry[], withImages: boolean, progress: (msg: string) => void): Promise<Blob> {
	const { Zip, ZipDeflate, ZipPassThrough } = await import('fflate');
	const chunks: Uint8Array[] = [];
	const zip = new Zip();
	const finished = new Promise<Blob>((resolve, reject) => {
		zip.ondata = (err, data, final) => {
			if (err) return reject(err);
			chunks.push(data);
			if (final) resolve(new Blob(chunks as BlobPart[], { type: 'application/zip' }));
		};
	});
	const enc = new TextEncoder();
	const put = (name: string, data: Uint8Array, deflate = true) => {
		const f = deflate ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
		zip.add(f);
		f.push(data, true);
	};
	const features: GeoJSON.Feature[] = [];
	const listed: Record<string, unknown>[] = [];
	for (const [i, s] of entries.entries()) {
		const a = s.alignment;
		const st = stemOf(s.name);
		const ext = (s.name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase();
		if (a) {
			put(`${st}.alignment.json`, enc.encode(JSON.stringify({ ...a, file: s.name }, null, 2)));
			const box: XY[] = [
				[0, 0],
				[a.width, 0],
				[a.width, a.height],
				[0, a.height]
			];
			const f = s.aligned ? fit(box, a.corners.map((c) => toMerc(c)), 'affine') : null;
			if (f) {
				const w = worldFile(f.m, a.width, a.height, a.full_width, a.full_height);
				put(`${st}.${WORLD_EXT[ext] ?? 'wld'}`, enc.encode(w.map((v) => v.toFixed(10)).join('\n') + '\n'));
				put(`${st}.prj`, enc.encode(WEB_MERCATOR_PRJ));
				features.push({
					type: 'Feature',
					properties: { sheet: i + 1, file: s.name, depicts: a.depicts, pins: a.pins.length },
					geometry: { type: 'Polygon', coordinates: [[...a.corners, a.corners[0]]] }
				});
			}
			listed.push({ ...a, file: s.name, aligned: s.aligned, ...s.crop });
		} else {
			// never opened: its own georeferencing, as it came
			if (s.world) {
				put(`${st}.${WORLD_EXT[ext] ?? 'wld'}`, enc.encode(s.world.join('\n') + '\n'));
				if (s.prj) put(`${st}.prj`, enc.encode(s.prj));
			}
			listed.push({ file: s.name, aligned: false, ...s.crop });
		}
		if (withImages || s.isSub) {
			progress(`Packing ${s.name} (${i + 1} of ${entries.length})…`);
			// JPEG 2000, JPEG and PNG are compressed already
			put(s.name, new Uint8Array(await (await s.scan()).arrayBuffer()), !/^(jp2|j2k|jpe?g|png|webp|gif)$/.test(ext));
		}
	}
	put('book.json', enc.encode(JSON.stringify({ decaynet_book: 1, made: new Date().toISOString().slice(0, 10), crs: 'EPSG:3857', sheets: listed }, null, 2)));
	put('index.geojson', enc.encode(JSON.stringify({ type: 'FeatureCollection', features })));
	zip.end();
	return finished;
}
