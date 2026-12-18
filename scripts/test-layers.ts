// Tests for base layers: looking a service up, and cutting a placed sheet into tiles. npm run test:layers
import assert from 'node:assert/strict';
import { inspectLayer, kindOf, safeUrl } from '../src/lib/server/layerInspect.ts';
import { affineFrom, apply, inRing, lonLat, nativeZoom, outlineOf, sheetAngle, sheetToWorld, tilesFor, turned, worldPx, worldToSheet, type Quad } from '../src/lib/layers/tilemath.ts';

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

console.log(process.exitCode ? 'layers: failed' : `layers: ${n} passed`);
