// Tests for reading KML where GeoJSON can be pasted: npm run test:kml
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { kmlToGeoJSON, kmzText, looksLikeKml } from '../src/lib/kml.ts';
import { readAreas, readGeometry } from '../src/lib/geojson.ts';
import { normalizeBundle } from '../src/lib/bundle.ts';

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

// what Google Earth writes
const EARTH = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <name>Gary &amp; Broadway</name>
  <Folder><name>Buildings</name>
    <Placemark>
      <name>Hotel Gary</name>
      <description><![CDATA[Opened <b>1927</b>]]></description>
      <ExtendedData><Data name="floors"><value>10</value></Data></ExtendedData>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>
        -87.3372,41.6010,0 -87.3368,41.6010,0 -87.3368,41.6013,0 -87.3372,41.6013,0 -87.3372,41.6010,0
      </coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>-87.3371,41.6011 -87.3370,41.6011 -87.3370,41.6012 -87.3371,41.6011</coordinates></LinearRing></innerBoundaryIs>
      </Polygon>
    </Placemark>
    <Placemark><name>Palace Theater</name>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>-87.3380,41.6000 -87.3376,41.6000 -87.3376,41.6004 -87.3380,41.6004</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </Placemark>
  </Folder>
  <Placemark><name>Broadway</name><LineString><coordinates>-87.337,41.58 -87.337,41.62</coordinates></LineString></Placemark>
  <Placemark><name>Wings</name><MultiGeometry>
    <Polygon><outerBoundaryIs><LinearRing><coordinates>-87.30,41.60 -87.29,41.60 -87.29,41.61 -87.30,41.60</coordinates></LinearRing></outerBoundaryIs></Polygon>
    <Polygon><outerBoundaryIs><LinearRing><coordinates>-87.28,41.60 -87.27,41.60 -87.27,41.61 -87.28,41.60</coordinates></LinearRing></outerBoundaryIs></Polygon>
  </MultiGeometry></Placemark>
  <Placemark><name>Walk</name><gx:Track><when>2020-01-01</when><gx:coord>-87.33 41.60 0</gx:coord><gx:coord>-87.32 41.61 0</gx:coord></gx:Track></Placemark>
  <GroundOverlay><name>Sanborn 1925 sheet 14</name><LatLonBox><north>41.61</north><south>41.60</south><east>-87.33</east><west>-87.34</west></LatLonBox></GroundOverlay>
</Document></kml>`;

await t('Google Earth: placemarks, holes, folders, data, multi, track, overlay', () => {
	assert.ok(looksLikeKml(EARTH));
	const fc = kmlToGeoJSON(EARTH);
	const by = (name: string) => fc.features.find((f) => f.properties?.name === name)!;
	assert.equal(fc.features.length, 6);
	const hotel = by('Hotel Gary');
	assert.equal(hotel.geometry.type, 'Polygon');
	assert.equal((hotel.geometry as GeoJSON.Polygon).coordinates.length, 2, 'outer ring and a hole');
	assert.deepEqual((hotel.geometry as GeoJSON.Polygon).coordinates[0][0], [-87.3372, 41.601], 'heights dropped');
	assert.equal(hotel.properties?.description, 'Opened <b>1927</b>');
	assert.equal(hotel.properties?.floors, '10');
	assert.equal(hotel.properties?.folder, 'Buildings');
	assert.equal(by('Broadway').geometry.type, 'LineString');
	assert.equal(by('Wings').geometry.type, 'MultiPolygon');
	assert.equal(by('Walk').geometry.type, 'LineString');
	assert.equal(by('Sanborn 1925 sheet 14').geometry.type, 'Polygon');
});

await t('pasting KML where one shape goes', () => {
	const bare = `<Placemark><name>x</name><Point><coordinates>-87.337,41.601,12</coordinates></Point></Placemark>`;
	const r = readGeometry(bare);
	assert.ok('geometry' in r);
	assert.deepEqual((r as { geometry: GeoJSON.Point }).geometry, { type: 'Point', coordinates: [-87.337, 41.601] });
	// several areas: saved together, as with GeoJSON
	const two = readGeometry(`<kml><Document>${EARTH.match(/<Folder>[\s\S]*<\/Folder>/)![0]}</Document></kml>`);
	assert.ok('geometry' in two && two.geometry.type === 'MultiPolygon');
	// mixed kinds: explained, as with GeoJSON
	const mixed = readGeometry(EARTH);
	assert.ok('error' in mixed && /mixes kinds/.test(mixed.error));
});

await t('pasting KML areas as spaces: one each, named', () => {
	const r = readAreas(`<kml><Folder><name>Storefronts</name>
		<Placemark><name>Kresge</name><Polygon><outerBoundaryIs><LinearRing><coordinates>-87.3372,41.6010 -87.3370,41.6010 -87.3370,41.6012 -87.3372,41.6010</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
		<Placemark><name>Woolworth</name><ExtendedData><SchemaData schemaUrl="#s"><SimpleData name="floor">1</SimpleData></SchemaData></ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>-87.3368,41.6010 -87.3366,41.6010 -87.3366,41.6012 -87.3368,41.6010</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
	</Folder></kml>`);
	assert.ok('areas' in r);
	const areas = (r as { areas: { props: Record<string, unknown> }[] }).areas;
	assert.deepEqual(areas.map((a) => a.props.name), ['Kresge', 'Woolworth']);
	assert.equal(areas[1].props.floor, '1');
});

await t('prefixed tags (kml:), entities, and errors that say why', () => {
	const fc = kmlToGeoJSON(`<kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Placemark><kml:name>A &lt;b&gt; &#38; C</kml:name><kml:Point><kml:coordinates>-87,41</kml:coordinates></kml:Point></kml:Placemark></kml:kml>`);
	assert.equal(fc.features[0].properties?.name, 'A <b> & C');
	const none = readGeometry('<kml><Document><name>empty</name></Document></kml>');
	assert.ok('error' in none && /no placemarks/.test(none.error));
	const bad = readGeometry('<Placemark><Point><coordinates>abc,def</coordinates></Point></Placemark>');
	assert.ok('error' in bad && /coordinate/.test(bad.error));
	const neither = readGeometry('hello');
	assert.ok('error' in neither && /GeoJSON or KML/.test(neither.error));
	// GeoJSON still works
	assert.ok('geometry' in readGeometry('{"type":"Point","coordinates":[-87,41]}'));
});

await t('KMZ: the KML inside', async () => {
	const zip = zipSync({ 'doc.kml': strToU8('<kml><Placemark><Point><coordinates>-87,41</coordinates></Point></Placemark></kml>'), 'files/a.png': new Uint8Array([1]) });
	const text = await kmzText(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
	assert.equal(kmlToGeoJSON(text).features.length, 1);
});

await t('a bundle shape given as KML', () => {
	const { bundle, problems } = normalizeBundle({ pages: [{ name: 'X', kind: 'building', shapes: [{ role: 'footprint', geometry: '<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>-87.33,41.60 -87.32,41.60 -87.32,41.61 -87.33,41.60</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>', from: '1925' }] }] });
	assert.deepEqual(problems, []);
	assert.equal((bundle.pages[0].shapes[0] as { geometry: GeoJSON.Geometry }).geometry.type, 'Polygon');
});

console.log(`${n} KML tests passed${process.exitCode ? ', some failed' : ''}`);
