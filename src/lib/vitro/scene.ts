// Vitro's 3D model: the city as it stood in a year, from the map's own data. Buildings are their
// traced footprints raised to their height then (building_heights); storefronts and other spaces
// are drawn as divisions on the facades (where one space meets the next); streets lie on the ground.
// Also the points a click snaps to when placing a photo: building corners at the ground and the
// roofline, storefront divisions, street crossings.
//
// three.js works in (x, y, z) = (east, up, south); the local frame (camera.ts) is (east, north, up).
import * as THREE from 'three';
import type { Frame } from './camera';

export interface SnapPoint {
	/** local metres: east, north, up */
	p: [number, number, number];
	label: string;
}
/** what's under the pointer: the page, and what to say about it */
export interface Hit {
	id: string;
	slug: string;
	name: string;
	kind: string;
	detail: string | null;
	/** for a picture's legend: who was in it that year, and its state */
	occupant?: string | null;
	status?: string | null;
}

export interface VitroModel {
	group: THREE.Group;
	/** solid, for the pointer and for clicks (buildings, then spaces) */
	pickables: THREE.Object3D[];
	/** the outlines: buildings' edges, storefront divisions, streets */
	lines: THREE.Group;
	/** the buildings' faces */
	solids: THREE.Group;
	snaps: SnapPoint[];
	dispose: () => void;
}

/** local (east, north, up) to three.js */
export const toThree = (p: [number, number, number]) => new THREE.Vector3(p[0], p[2], -p[1]);
/** three.js to local (east, north, up) */
export const fromThree = (v: THREE.Vector3): [number, number, number] => [v.x, -v.z, v.y];

type Ring = [number, number][];
const polysOf = (g: GeoJSON.Geometry): Ring[][] =>
	g.type === 'Polygon' ? [g.coordinates as Ring[]] : g.type === 'MultiPolygon' ? (g.coordinates as Ring[][]) : [];
const linesOf = (g: GeoJSON.Geometry): Ring[] =>
	g.type === 'LineString' ? [g.coordinates as Ring] : g.type === 'MultiLineString' ? (g.coordinates as Ring[]) : [];

/** where two segments cross, if they do */
function crossing(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): [number, number] | null {
	const r = [b[0] - a[0], b[1] - a[1]];
	const s = [d[0] - c[0], d[1] - c[1]];
	const den = r[0] * s[1] - r[1] * s[0];
	if (Math.abs(den) < 1e-9) return null;
	const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
	const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
	return t >= -0.02 && t <= 1.02 && u >= -0.02 && u <= 1.02 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
}

/**
 * Build the model of what's within `radius` metres of the frame's origin.
 * `storeyM`: a storefront's height (one storey) when a space doesn't say its floor.
 */
export function buildModel(fc: GeoJSON.FeatureCollection, frame: Frame, radius = 700, storeyM = 3.66): VitroModel {
	const group = new THREE.Group();
	const solids = new THREE.Group();
	const lines = new THREE.Group();
	group.add(solids, lines);
	const pickables: THREE.Object3D[] = [];
	const snaps: SnapPoint[] = [];
	const disposables: { dispose: () => void }[] = [];
	const edgeMat = new THREE.LineBasicMaterial({ color: 0xffe3a3 });
	const divMat = new THREE.LineBasicMaterial({ color: 0x9fd9ff });
	const streetMat = new THREE.LineBasicMaterial({ color: 0xd8c9a8 });
	disposables.push(edgeMat, divMat, streetMat);
	const near = (x: number, y: number) => Math.hypot(x, y) <= radius;
	const xy = (c: number[]) => frame.toXY(c[0], c[1]);

	const hitOf = (f: GeoJSON.Feature, detail: string | null): Hit => ({
		id: String(f.properties?.id),
		slug: String(f.properties?.slug ?? ''),
		name: String(f.properties?.name ?? 'Unnamed'),
		kind: String(f.properties?.kind ?? ''),
		detail,
		occupant: f.properties?.occupant ? String(f.properties.occupant) : f.properties?.tenant ? String(f.properties.tenant) : null,
		status: f.properties?.status_label ? String(f.properties.status_label) : f.properties?.vacant_space ? 'vacant' : null
	});

	const streetSegs: { a: [number, number]; b: [number, number]; name: string }[] = [];
	for (const f of fc.features) {
		const props = f.properties ?? {};
		if (!f.geometry || props.label_point || props.ghost) continue;
		const kind = props.kind as string;
		if ((kind === 'building' || kind === 'infrastructure') && /Polygon$/.test(f.geometry.type)) {
			const h = Math.max(2, Number(props.height_m) || storeyM);
			for (const poly of polysOf(f.geometry)) {
				const outer = poly[0]?.map(xy) ?? [];
				if (outer.length < 4 || !outer.some(([x, y]) => near(x, y))) continue;
				const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
				for (const hole of poly.slice(1)) shape.holes.push(new THREE.Path(hole.map(xy).map(([x, y]) => new THREE.Vector2(x, y))));
				const geom = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
				geom.rotateX(-Math.PI / 2);
				const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(String(props.color ?? '#9a8f80')), side: THREE.DoubleSide });
				const mesh = new THREE.Mesh(geom, mat);
				mesh.userData.hit = hitOf(f, props.height_m ? `${Math.round(Number(props.height_m) / 0.3048)} ft${props.height_basis === 'floors' ? ' (from its floors)' : props.height_basis === 'default' ? ' (one storey: no height on file)' : ''}` : null);
				solids.add(mesh);
				pickables.push(mesh);
				const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom, 20), edgeMat);
				lines.add(edges);
				disposables.push(geom, mat, edges.geometry);
				// corners at the ground and the roofline
				const name = String(props.name ?? 'a building');
				outer.slice(0, -1).forEach(([x, y]) => {
					snaps.push({ p: [x, y, 0], label: `${name}: a corner, at the ground` });
					snaps.push({ p: [x, y, h], label: `${name}: a corner, at the roof` });
				});
			}
		} else if (kind === 'space' && /Polygon$/.test(f.geometry.type)) {
			// a storefront or suite: on its floor (one storey when it doesn't say)
			const floor = Math.max(1, Math.round(Number(props.floor) || 1));
			const base = (floor - 1) * storeyM;
			const top = base + storeyM;
			for (const poly of polysOf(f.geometry)) {
				const outer = poly[0]?.map(xy) ?? [];
				if (outer.length < 4 || !outer.some(([x, y]) => near(x, y))) continue;
				const label = props.tenant ? `${props.tenant} (${props.name})` : String(props.name ?? 'a space');
				// the divisions: an upright at each corner, and the outline at the top
				const pts: THREE.Vector3[] = [];
				outer.slice(0, -1).forEach(([x, y]) => {
					pts.push(toThree([x, y, base]), toThree([x, y, top]));
					snaps.push({ p: [x, y, base], label: `${label}: a division${floor > 1 ? `, floor ${floor}` : ', at the ground'}` });
					snaps.push({ p: [x, y, top], label: `${label}: a division, at its top` });
				});
				for (let i = 0; i < outer.length - 1; i++) pts.push(toThree([...outer[i], top] as [number, number, number]), toThree([...outer[i + 1], top] as [number, number, number]));
				const g = new THREE.BufferGeometry().setFromPoints(pts);
				lines.add(new THREE.LineSegments(g, divMat));
				disposables.push(g);
				// for the pointer: the space as a box (not drawn)
				const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
				const box = new THREE.ExtrudeGeometry(shape, { depth: storeyM, bevelEnabled: false });
				box.rotateX(-Math.PI / 2);
				box.translate(0, base, 0);
				const ghostMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
				const m = new THREE.Mesh(box, ghostMat);
				m.userData.hit = hitOf(f, props.tenant ? String(props.tenant) : props.vacant_space ? 'vacant' : null);
				m.userData.space = true;
				group.add(m);
				pickables.push(m);
				disposables.push(box, ghostMat);
			}
		} else if (kind === 'street' && /LineString$/.test(f.geometry.type)) {
			for (const line of linesOf(f.geometry)) {
				const p = line.map(xy);
				if (!p.some(([x, y]) => near(x, y))) continue;
				const g = new THREE.BufferGeometry().setFromPoints(p.map(([x, y]) => toThree([x, y, 0.05])));
				lines.add(new THREE.Line(g, streetMat));
				disposables.push(g);
				for (let i = 0; i + 1 < p.length; i++) streetSegs.push({ a: p[i], b: p[i + 1], name: String(f.properties?.name ?? 'a street') });
			}
		}
	}
	// street crossings (for photos from above)
	const segs = streetSegs.filter((s) => near(s.a[0], s.a[1]) || near(s.b[0], s.b[1]));
	for (let i = 0; i < segs.length; i++)
		for (let j = i + 1; j < segs.length; j++) {
			if (segs[i].name === segs[j].name) continue;
			const x = crossing(segs[i].a, segs[i].b, segs[j].a, segs[j].b);
			if (x) snaps.push({ p: [x[0], x[1], 0], label: `${segs[i].name} & ${segs[j].name}` });
		}

	// the ground
	const groundGeom = new THREE.PlaneGeometry(radius * 4, radius * 4);
	groundGeom.rotateX(-Math.PI / 2);
	const groundMat = new THREE.MeshLambertMaterial({ color: 0x2a2520 });
	const ground = new THREE.Mesh(groundGeom, groundMat);
	ground.userData.ground = true;
	group.add(ground);
	pickables.push(ground);
	disposables.push(groundGeom, groundMat);

	return {
		group,
		pickables,
		lines,
		solids,
		snaps,
		dispose: () => disposables.forEach((d) => d.dispose())
	};
}
