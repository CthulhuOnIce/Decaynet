// Tests for base layers: looking a service up, and cutting a placed sheet into tiles. npm run test:layers
import assert from 'node:assert/strict';
import { inspectLayer, kindOf, safeUrl } from '../src/lib/server/layerInspect.ts';
import { inheritedMarks, readAlignment, sameAlignment, type Alignment } from '../src/lib/workbench/alignment.ts';
import { aerialsFor, covers, layersCovering, type BaseLayerRow } from '../src/lib/map/baselayers.ts';
import { planResave, previewPath } from '../src/lib/layers/paths.ts';
import { affineFrom, apply, depthIn, detailScore, inRing, mergeByDetail, lonLat, nativeZoom, outlineOf, sheetAngle, sheetToWorld, tilesFor, turned, worldPx, worldToSheet, type Quad } from '../src/lib/layers/tilemath.ts';

let n = 0;
const t = async (name: string, fn: () => void | Promise<void>) => {
	try {
		await fn();
		n++;
	} catch (e) {
		console.error(`✗ ${name}\n`, e);
		process.exitCode = 1;
	}
};
/** a fetch that answers from a table of addresses (by prefix) */
const fake = (table: Record<string, string | object>) =>
	(async (input: string | URL | Request) => {
		const u = String(input instanceof Request ? input.url : input);
		const hit = Object.keys(table).find((k) => u.startsWith(k));
		if (!hit) return new Response('not found', { status: 404 });
		const body = table[hit];
		return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': typeof body === 'string' ? 'text/xml' : 'application/json' } });
	}) as typeof fetch;

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// ---------------------------------------------------------------- addresses
await t('kinds', () => {
	assert.equal(kindOf('https://x.org/tiles/{z}/{x}/{y}.png'), 'xyz');
	assert.equal(kindOf('https://gis.x.gov/arcgis/rest/services/Aerial_1958/MapServer'), 'arcgis');
	assert.equal(kindOf('https://gis.x.gov/arcgis/rest/services/Ortho/ImageServer'), 'arcgis');
	assert.equal(kindOf('https://maps.x.gov/wms?service=WMS'), 'wms');
	assert.equal(kindOf('https://maps.x.gov/wmts/1.0.0/WMTSCapabilities.xml'), 'wmts');
	assert.equal(kindOf('https://mapwarper.net/maps/1234'), 'mapwarper');
	assert.equal(kindOf('https://viewer.allmaps.org/?url=https%3A%2F%2Fannotations.allmaps.org%2Fmaps%2Fabc'), 'allmaps');
	assert.equal(kindOf('https://tiles.x.org/sanborn.json'), 'tilejson');
});
await t('private addresses are refused', () => {
	assert.throws(() => safeUrl('http://example.org/{z}/{x}/{y}.png'));
	assert.throws(() => safeUrl('https://localhost/x'));
	assert.throws(() => safeUrl('https://192.168.1.4/x'));
	assert.throws(() => safeUrl('https://10.0.0.1/x'));
	assert.doesNotThrow(() => safeUrl('https://tiles.example.org/x'));
});
await t('XYZ with subdomains', async () => {
	const g = await inspectLayer('https://{s}.tiles.example.org/1938/{z}/{x}/{y}.png', null, fake({}));
	assert.equal(g.source_type, 'xyz');
	assert.deepEqual(g.tiles, ['a', 'b', 'c'].map((s) => `https://${s}.tiles.example.org/1938/{z}/{x}/{y}.png`));
	assert.equal(g.from_year, 1938);
});
await t('XYZ counted from the bottom is refused', async () => {
	await assert.rejects(inspectLayer('https://tiles.example.org/{z}/{x}/{-y}.png', null, fake({})));
});
await t('ArcGIS, cached in Web Mercator', async () => {
	const g = await inspectLayer(
		'https://gis.example.gov/arcgis/rest/services/Aerial_1958/MapServer',
		null,
		fake({
			'https://gis.example.gov/arcgis/rest/services/Aerial_1958/MapServer?f=json': {
				mapName: 'Aerial 1958',
				singleFusedMapCache: true,
				tileInfo: { rows: 256, spatialReference: { wkid: 102100, latestWkid: 3857 }, lods: [{ level: 0 }, { level: 19 }] },
				fullExtent: { xmin: -9730000, ymin: 5100000, xmax: -9700000, ymax: 5130000, spatialReference: { wkid: 102100 } },
				copyrightText: 'County GIS'
			}
		})
	);
	assert.equal(g.tiles[0], 'https://gis.example.gov/arcgis/rest/services/Aerial_1958/MapServer/tile/{z}/{y}/{x}');
	assert.equal(g.max_zoom, 19);
	assert.equal(g.from_year, 1958);
	assert.equal(g.attribution, 'County GIS');
	assert.ok(g.bounds && g.bounds[0] < -87 && g.bounds[0] > -88 && g.bounds[1] > 41 && g.bounds[1] < 42);
});
await t('ArcGIS, not cached: drawn on request', async () => {
	const g = await inspectLayer(
		'https://gis.example.gov/arcgis/rest/services/Plats/MapServer',
		null,
		fake({ 'https://gis.example.gov/arcgis/rest/services/Plats/MapServer?f=json': { layers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }] } })
	);
	assert.match(g.tiles[0], /\/export\?.*bbox=\{bbox-epsg-3857\}/);
	assert.equal(g.tile_size, 512);
	assert.equal(g.sublayers?.length, 2);
});
const WMS = `<?xml version="1.0"?><WMS_Capabilities version="1.3.0"><Service><Title>State imagery</Title></Service><Capability><Layer><Title>All</Title>
<CRS>EPSG:3857</CRS><Layer queryable="1"><Name>ortho_1939</Name><Title>Orthophoto 1939</Title>
<EX_GeographicBoundingBox><westBoundLongitude>-88.1</westBoundLongitude><eastBoundLongitude>-84.7</eastBoundLongitude><southBoundLatitude>37.7</southBoundLatitude><northBoundLatitude>41.8</northBoundLatitude></EX_GeographicBoundingBox>
<Attribution><Title>State GIS office</Title></Attribution></Layer><Layer><Name>ortho_2005</Name><Title>Orthophoto 2005</Title></Layer></Layer></Capability></WMS_Capabilities>`;
await t('WMS: layers to pick, then one', async () => {
	const f = fake({ 'https://maps.example.gov/wms?service=WMS&request=GetCapabilities': WMS });
	const all = await inspectLayer('https://maps.example.gov/wms', null, f);
	assert.equal(all.tiles.length, 0);
	assert.deepEqual(all.sublayers?.map((s) => s.id), ['ortho_1939', 'ortho_2005']);
	const one = await inspectLayer('https://maps.example.gov/wms', 'ortho_1939', f);
	assert.match(one.tiles[0], /layers=ortho_1939&.*srs=EPSG:3857.*bbox=\{bbox-epsg-3857\}/);
	assert.deepEqual(one.bounds, [-88.1, 37.7, -84.7, 41.8]);
	assert.equal(one.title, 'Orthophoto 1939');
	assert.equal(one.from_year, 1939);
	assert.equal(one.attribution, 'State GIS office');
});
const WMTS = `<?xml version="1.0"?><Capabilities><Contents>
<Layer><ows:Title>Sanborn 1926</ows:Title><ows:Identifier>sanborn1926</ows:Identifier><Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style><Format>image/png</Format>
<ows:WGS84BoundingBox><ows:LowerCorner>-86.95 41.68</ows:LowerCorner><ows:UpperCorner>-86.84 41.73</ows:UpperCorner></ows:WGS84BoundingBox>
<TileMatrixSetLink><TileMatrixSet>GoogleMapsCompatible</TileMatrixSet></TileMatrixSetLink>
<ResourceURL format="image/png" resourceType="tile" template="https://tiles.example.org/wmts/{Layer}/{Style}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png"/></Layer>
<TileMatrixSet><ows:Identifier>GoogleMapsCompatible</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>
<TileMatrix><ows:Identifier>12</ows:Identifier></TileMatrix><TileMatrix><ows:Identifier>20</ows:Identifier></TileMatrix></TileMatrixSet></Contents></Capabilities>`;
await t('WMTS in Web Mercator', async () => {
	const g = await inspectLayer('https://tiles.example.org/wmts/1.0.0/WMTSCapabilities.xml', null, fake({ 'https://tiles.example.org/wmts/1.0.0/WMTSCapabilities.xml': WMTS }));
	assert.equal(g.tiles[0], 'https://tiles.example.org/wmts/sanborn1926/default/GoogleMapsCompatible/{z}/{y}/{x}.png');
	assert.equal(g.min_zoom, 12);
	assert.equal(g.max_zoom, 20);
	assert.deepEqual(g.bounds, [-86.95, 41.68, -86.84, 41.73]);
	assert.equal(g.from_year, 1926);
});
await t('TileJSON', async () => {
	const g = await inspectLayer(
		'https://tiles.example.org/plat.json',
		null,
		fake({ 'https://tiles.example.org/plat.json': { tilejson: '3.0.0', name: 'Plat of 1874', tiles: ['https://tiles.example.org/plat/{z}/{x}/{y}.webp'], minzoom: 10, maxzoom: 19, bounds: [-87, 41, -86, 42] } })
	);
	assert.deepEqual(g.tiles, ['https://tiles.example.org/plat/{z}/{x}/{y}.webp']);
	assert.equal(g.max_zoom, 19);
	assert.equal(g.from_year, 1874);
});
await t('Allmaps: a viewer link', async () => {
	const ann = 'https://annotations.allmaps.org/maps/abc123';
	const g = await inspectLayer(
		`https://viewer.allmaps.org/?url=${encodeURIComponent(ann)}`,
		null,
		fake({
			[ann]: {
				type: 'Annotation',
				target: { source: { partOf: [{ label: { en: ['Sanborn Map, Gary, 1909, sheet 12'] } }] } },
				body: { type: 'FeatureCollection', features: [{ geometry: { coordinates: [-87.34, 41.6] } }, { geometry: { coordinates: [-87.33, 41.61] } }] }
			}
		})
	);
	assert.equal(g.tiles[0], `https://allmaps.xyz/{z}/{x}/{y}.png?url=${encodeURIComponent(ann)}`);
	assert.deepEqual(g.bounds, [-87.34, 41.6, -87.33, 41.61]);
	assert.equal(g.from_year, 1909);
});
await t('Map Warper: a map', async () => {
	const g = await inspectLayer(
		'https://mapwarper.net/maps/40213',
		null,
		fake({ 'https://mapwarper.net/api/v1/maps/40213': { data: { attributes: { title: 'Michigan City 1886', bbox: '-86.92,41.70,-86.88,41.73' } } } })
	);
	assert.equal(g.tiles[0], 'https://mapwarper.net/maps/tile/40213/{z}/{x}/{y}.png');
	assert.deepEqual(g.bounds, [-86.92, 41.7, -86.88, 41.73]);
	assert.equal(g.from_year, 1886);
});

// ---------------------------------------------------------------- tiles
// a sheet about 300 m across in Gary, turned a little, 6000 × 7500 px
const Q: Quad = [
	[-87.3400, 41.6030],
	[-87.3364, 41.6034],
	[-87.3359, 41.5997],
	[-87.3395, 41.5993]
];
await t('Web Mercator there and back', () => {
	const p = worldPx([-87.34, 41.6], 17);
	const q = lonLat(p, 17);
	near(q[0], -87.34);
	near(q[1], 41.6);
	// zoom 0: the whole world is one 256-pixel tile
	near(worldPx([0, 0], 0)[0], 128);
	near(worldPx([0, 0], 0)[1], 128);
});
await t('affine through three points', () => {
	const m = affineFrom(
		[
			[0, 0],
			[10, 0],
			[0, 10]
		],
		[
			[5, 5],
			[25, 5],
			[5, 35]
		]
	)!;
	assert.deepEqual(apply(m, [10, 10]), [25, 35]);
	assert.equal(affineFrom([[0, 0], [1, 1], [2, 2]], [[0, 0], [1, 1], [2, 2]]), null);
});
await t('the sheet lands on its corners', () => {
	for (const [img, ll] of [
		[[0, 0], Q[0]],
		[[6000, 0], Q[1]],
		[[6000, 7500], Q[2]],
		[[0, 7500], Q[3]]
	] as [[number, number], [number, number]][]) {
		const w = sheetToWorld(img, Q, 6000, 7500, 18);
		const e = worldPx(ll, 18);
		near(w[0], e[0], 1e-6);
		near(w[1], e[1], 1e-6);
	}
});
await t('the zoom that matches the scan', () => {
	// 6000 px over ~300 m: about 5 cm a pixel, zoom 21
	assert.equal(nativeZoom(Q, 6000), 21);
	assert.equal(nativeZoom(Q, 1500), 19);
	assert.equal(nativeZoom(Q, 10), 13);
});
await t('the tiles a sheet touches', () => {
	const z13 = tilesFor(Q, 6000, 7500, 13);
	assert.ok(z13.length >= 1 && z13.length <= 4);
	const z18 = tilesFor(Q, 6000, 7500, 18);
	// ~300 m at ~0.45 m a pixel: 2-4 tiles each way
	assert.ok(z18.length >= 4 && z18.length <= 25, String(z18.length));
	// each zoom in quadruples them, roughly
	const z20 = tilesFor(Q, 6000, 7500, 20);
	assert.ok(z20.length > z18.length * 8 && z20.length < z18.length * 24, `${z18.length} → ${z20.length}`);
});
await t('a trimmed sheet makes fewer tiles', () => {
	const keep: [number, number][] = [
		[1500, 1800],
		[4500, 1800],
		[4500, 5600],
		[1500, 5600]
	];
	const all = tilesFor(Q, 6000, 7500, 20);
	const trimmed = tilesFor(Q, 6000, 7500, 20, keep);
	assert.ok(trimmed.length < all.length * 0.5, `${trimmed.length} of ${all.length}`);
	const ring = outlineOf(Q, 6000, 7500, keep);
	assert.equal(ring.length, 5);
	assert.deepEqual(ring[0], ring[4]);
	for (const [x, y] of ring) assert.ok(x > -87.3400 && x < -87.3359 && y > 41.5993 && y < 41.6034);
});

await t('a sheet turned keeps its size and middle', () => {
	const a0 = sheetAngle(Q);
	const r = turned(Q, 12.5);
	near(sheetAngle(r), a0 + 12.5, 1e-6);
	const side = (q: Quad) => Math.hypot(...([0, 1].map((i) => worldPx(q[1], 20)[i] - worldPx(q[0], 20)[i]) as [number, number]));
	near(side(r), side(Q), 1e-6);
	const mid = (q: Quad) => [0, 1].map((i) => q.reduce((s, c) => s + worldPx(c, 20)[i], 0) / 4);
	near(mid(r)[0], mid(Q)[0], 1e-6);
	near(mid(r)[1], mid(Q)[1], 1e-6);
	// right round and back
	const back = turned(turned(Q, 90), -90);
	for (let i = 0; i < 4; i++) near(back[i][0], Q[i][0], 1e-9);
	// a north-up sheet has no turn
	near(sheetAngle([[0, 1], [1, 1], [1, 0], [0, 0]]), 0, 1e-9);
});
await t('a spot on the map, on the sheet', () => {
	for (const p of [[100, 200], [5900, 300], [3000, 3750], [50, 7400], [5999, 7499]] as [number, number][]) {
		const ll = lonLat(sheetToWorld(p, Q, 6000, 7500, 20), 20);
		const back = worldToSheet(ll, Q, 6000, 7500)!;
		near(back[0], p[0], 1e-3);
		near(back[1], p[1], 1e-3);
	}
	assert.equal(worldToSheet([-87.35, 41.6], Q, 6000, 7500), null);
	assert.ok(inRing([5, 5], [[0, 0], [10, 0], [10, 10], [0, 10]]));
	assert.ok(!inRing([15, 5], [[0, 0], [10, 0], [10, 10], [0, 10]]));
});

// overlapping sheets: a blank margin gives way to a neighbour's map, block by block
const tile = (fill: (x: number, y: number) => [number, number, number, number]) => {
	const px = new Uint8ClampedArray(256 * 256 * 4);
	for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) px.set(fill(x, y), (y * 256 + x) * 4);
	return px;
};
const paper = (x: number, y: number): [number, number, number, number] => [240 + ((x * 7 + y * 3) % 6), 232, 210, 255];
const mapLike = (x: number, y: number): [number, number, number, number] =>
	x % 16 < 2 || y % 20 < 2 ? [30, 30, 30, 255] : (Math.floor(x / 16) + Math.floor(y / 20)) % 3 === 0 ? [235, 150, 160, 255] : [245, 215, 120, 255];
const clear = (): [number, number, number, number] => [0, 0, 0, 0];
const at = (px: Uint8ClampedArray, x: number, y: number) => [...px.slice((y * 256 + x) * 4, (y * 256 + x) * 4 + 4)];
await t('detail: a map scores higher than blank paper', () => {
	assert.ok(detailScore(tile(mapLike), 256, 0, 0, 32) > 5 * detailScore(tile(paper), 256, 0, 0, 32));
	assert.equal(detailScore(tile(clear), 256, 0, 0, 32), 0);
});
await t('a margin over a neighbour\'s map: the map shows', () => {
	// the new sheet's margin (paper) over the left half, the old sheet's map everywhere
	const fresh = tile((x, y) => (x < 128 ? paper(x, y) : mapLike(x, y)));
	const old = tile(mapLike);
	const out = mergeByDetail(fresh, old);
	assert.deepEqual(at(out, 10, 10), at(old, 10, 10));
	assert.deepEqual(at(out, 200, 100), at(old, 200, 100));
	// and the other way round: the new sheet's map over the old one's margin
	const out2 = mergeByDetail(tile(mapLike), tile(paper));
	assert.deepEqual(at(out2, 50, 50), mapLike(50, 50));
});
await t('past a sheet\'s edge, the other shows through', () => {
	// the new sheet covers only the top half, and has more in it: the bottom half is the old one
	const fresh = tile((x, y) => (y < 128 ? mapLike(x, y) : clear()));
	const old = tile(paper);
	const out = mergeByDetail(fresh, old);
	assert.deepEqual(at(out, 40, 40), mapLike(40, 40));
	assert.deepEqual(at(out, 40, 200), paper(40, 200));
	// a block where neither has anything stays see-through
	assert.equal(at(mergeByDetail(tile(clear), tile(clear)), 5, 5)[3], 0);
});
await t('plain map against plain margin: the sheet a spot is deeper inside wins', () => {
	const plainMap = tile(() => [250, 243, 224, 255]);
	const plainMargin = tile(() => [244, 194, 208, 255]);
	// the new sheet is deeper inside itself here: its (plain) map shows
	assert.deepEqual(at(mergeByDetail(plainMap, plainMargin, () => 0.2), 9, 9), [250, 243, 224, 255]);
	// the old one is: its stays
	assert.deepEqual(at(mergeByDetail(plainMargin, plainMap, () => -0.2), 9, 9), [250, 243, 224, 255]);
	// how deep: 0 at the edge, about 0.5 in the middle, -1 off the sheet
	const mid = lonLat(sheetToWorld([3000, 3750], Q, 6000, 7500, 20), 20);
	near(depthIn(mid, Q, 6000, 7500), 0.5, 1e-3);
	near(depthIn(lonLat(sheetToWorld([600, 3750], Q, 6000, 7500, 20), 20), Q, 6000, 7500), 0.1, 1e-3);
	assert.equal(depthIn([-87.35, 41.6], Q, 6000, 7500), -1);
});
await t('two sheets both showing the map: the one there first stays', () => {
	const a = tile(mapLike);
	const b = tile((x, y) => { const m = mapLike(x, y); return [m[0] - 1, m[1], m[2], 255]; });
	assert.deepEqual(at(mergeByDetail(b, a), 77, 77), at(a, 77, 77));
});

// an inset takes its sheet's scale bar and north arrow
await t('an inset inherits the scale bar and north arrow', () => {
	// a sheet aligned at half size (3000 of 6000 px): its bar is 400 px (of the half-size copy) for 100 ft
	const par = {
		width: 3000,
		height: 3750,
		full_width: 6000,
		full_height: 7500,
		scale_bar: { image: [[100, 3600], [500, 3600]], length: 100, unit: 'ft' },
		north_arrow: [[2800, 300], [2800, 100]]
	} as unknown as Alignment;
	// cut at full size from (2000, 2000), 2000 × 1600; the inset image is 1000 × 800 (half size again)
	const m = inheritedMarks(par, [2000, 2000, 2000, 1600], 1000, 800);
	const bar = m.scale_bar!;
	// the same scale: 400 px of the sheet's copy = 800 full-size px = 400 of the inset's
	near(Math.hypot(bar.image[1][0] - bar.image[0][0], bar.image[1][1] - bar.image[0][1]) / bar.length, 4, 1e-9);
	for (const p of bar.image) assert.ok(p[0] >= 0 && p[0] <= 1000 && p[1] >= 0 && p[1] <= 800);
	assert.equal(bar.unit, 'ft');
	// north is still straight up the image, and inside it
	const [tail, head] = m.north_arrow!;
	near(head[0] - tail[0], 0, 1e-9);
	assert.ok(head[1] < tail[1]);
	for (const p of [tail, head]) assert.ok(p[0] >= 0 && p[0] <= 1000 && p[1] >= 0 && p[1] <= 800);
	// a bar longer than the inset is shortened, its length with it: the scale holds
	const small = inheritedMarks(par, [2000, 2000, 400, 400], 200, 200).scale_bar!;
	const px = Math.hypot(small.image[1][0] - small.image[0][0], small.image[1][1] - small.image[0][1]);
	assert.ok(px <= 160 + 1e-9 && small.length < 100);
	near(px / small.length, 4, 0.01);
	// a sheet without them gives none
	const none = inheritedMarks({ ...par, scale_bar: null, north_arrow: null }, [0, 0, 100, 100], 50, 50);
	assert.equal(none.scale_bar, null);
	assert.equal(none.north_arrow, null);
});

// a set of layers: one entry, each member drawn where it has pictures
const row = (o: Partial<BaseLayerRow>): BaseLayerRow =>
	({ title: o.id, group_label: null, category: 'map', source_type: 'xyz', source_url: null, sublayer: null, tiles: [`https://t.example.org/${o.id}/{z}/{x}/{y}.png`], tile_size: 256, min_zoom: 0, max_zoom: 19, bounds: null, areas: null, from_year: null, to_year: null, attribution: '', note: null, enabled: true, sort: 10, version: 1, members: null, ...o }) as BaseLayerRow;
await t('a set: its members\' years, area and zooms; offered once', () => {
	const rows = [
		row({ id: 'vol1', from_year: 1926, bounds: [-87.35, 41.59, -87.33, 41.61], enabled: false, max_zoom: 20, attribution: 'LoC' }),
		row({ id: 'vol2', from_year: 1927, bounds: [-87.33, 41.59, -87.31, 41.61], enabled: false, attribution: 'LoC' }),
		row({ id: 'all', source_type: 'set', tiles: [], members: ['vol1', 'vol2', 'gone'], sort: 20 })
	];
	const list = aerialsFor({ map_center_lon: -87.33, map_center_lat: 41.6 }, rows);
	// the volumes are switched off: only the set is offered, and it still has them
	assert.deepEqual(list.map((a) => a.id), ['all']);
	const set = list[0];
	assert.deepEqual(set.parts!.map((p) => p.id), ['vol1', 'vol2']);
	assert.equal(set.from, 1926);
	assert.equal(set.to, 1927);
	assert.equal(set.maxzoom, 20);
	assert.deepEqual(set.bounds, [-87.35, 41.59, -87.31, 41.61]);
	assert.equal(set.attribution, 'LoC');
	// it covers where either volume does, and not between them and elsewhere
	assert.ok(covers(set, [-87.34, 41.6]) && covers(set, [-87.32, 41.6]));
	assert.ok(!covers(set, [-87.30, 41.6]));
	// for one place, the set is whichever of its volumes has a picture there
	assert.deepEqual(layersCovering(list, [-87.32, 41.6], []).map((a) => a.id), ['vol2']);
	assert.deepEqual(layersCovering(list, [-87.34, 41.6], []).map((a) => a.id), ['vol1']);
	assert.deepEqual(layersCovering(list, [-87.2, 41.6], []), []);
	// a volume offered on its own as well as in the set: listed once
	const both = aerialsFor(null, rows.map((r) => (r.id === 'vol1' ? { ...r, enabled: true } : r)));
	assert.deepEqual(layersCovering(both, [-87.34, 41.6], []).map((a) => a.id), ['vol1']);
	// a volume with no year of its own takes the set's
	const noYear = aerialsFor(null, [row({ id: 'v', bounds: [-87.35, 41.59, -87.33, 41.61], enabled: false }), row({ id: 's', source_type: 'set', tiles: [], members: ['v'], from_year: 1926, to_year: 1926 })]);
	assert.equal(layersCovering(noYear, [-87.34, 41.6], [])[0].from, 1926);
	// a set's own years win; one whose members are all gone isn't offered
	const own = aerialsFor(null, [...rows, row({ id: 'own', source_type: 'set', tiles: [], members: ['vol1'], from_year: 1925, to_year: 1925 }), row({ id: 'empty', source_type: 'set', tiles: [], members: ['gone'] })]);
	assert.equal(own.find((a) => a.id === 'own')!.from, 1925);
	assert.ok(!own.some((a) => a.id === 'empty'));
});

// ---------------------------------------------------------------- saving a moved sheet back
await t('a moved sheet: the tiles it was on are drawn clean, by the sheets beside it too', () => {
	const at = (name: string, tiles: string[], kept = true) => ({ name, tiles, original_path: kept ? `l/originals/${name}` : null });
	const p = planResave([at('a', ['1', '2', '3']), at('b', ['3', '4']), at('c', ['5'])], ['a']);
	assert.deepEqual([...p.clean], ['1', '2', '3']);
	assert.deepEqual(p.redraw.map((r) => [r.sheet.name, [...r.tiles]]), [['b', ['3']]]);
	assert.deepEqual([...p.over], ['4', '5']);
	// a sheet beside it that can't be drawn again keeps its tiles as they are
	const q = planResave([at('a', ['1', '2', '3']), at('b', ['2', '3']), at('c', ['3'], false)], ['a']);
	assert.deepEqual([...q.clean], ['1', '2']);
	assert.deepEqual(q.stuck, ['c']);
	assert.deepEqual(q.redraw.map((r) => [...r.tiles]), [['2']]);
	assert.ok(q.over.has('3'));
	assert.equal(planResave([], ['a']).redraw.length, 0);
	assert.equal(previewPath('l/originals/a.jp2'), 'l/previews/a.jp2.webp');
});
await t('what counts as a change to a saved sheet', () => {
	const a = readAlignment({ corners: [[-87, 41], [-86.99, 41], [-86.99, 40.99], [-87, 40.99]], width: 1000, height: 800, pins: [{ image: [10, 10], map: [-87, 41] }] })!;
	const with_ = (o: Partial<Alignment>) => ({ ...a, ...o });
	assert.ok(sameAlignment(a, a));
	assert.ok(sameAlignment(with_({ width: 500, height: 400, pins: [{ image: [5, 5], map: [-87, 41] }] }), a), 'opened at half size');
	assert.ok(sameAlignment(with_({ depicts: '1926' }), a), 'a year read off its name');
	assert.ok(!sameAlignment(with_({ corners: [[-87.00001, 41], ...a.corners.slice(1)] as Alignment['corners'] }), a), 'a metre');
	assert.ok(!sameAlignment(with_({ masks: [[[0, 0], [9, 0], [9, 9]]] }), a), 'a part cut out');
	assert.ok(!sameAlignment(with_({ depicts: '1930' }), with_({ depicts: '1926' })));
});

console.log(process.exitCode ? 'layers: failed' : `layers: ${n} passed`);
