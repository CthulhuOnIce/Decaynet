/**
 * Coordinates typed or pasted into a search box, in the forms people copy them in:
 *   41.7123, -86.8912            (latitude, longitude: Google Maps' order)
 *   41.7123 N 86.8912 W · 41.7123°N, 86.8912°W
 *   41°42'44.3"N 86°53'28.3"W   (degrees, minutes, seconds) · 41°42.738'N 86°53.472'W
 *   a Google Maps, OpenStreetMap, Apple Maps or Bing link · geo:41.71,-86.89
 *   POINT(-86.8912 41.7123)      (WKT: longitude first) · {"type":"Point","coordinates":[-86.89,41.71]}
 * A bare pair with no letters is read as latitude, longitude unless that can't be (|first| > 90).
 * When both orders could be right, `swapped` is the other reading.
 */
export type Coords = { lat: number; lon: number; swapped?: { lat: number; lon: number } };

const ok = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** a pair whose order is known */
function fixed(lat: number, lon: number): Coords | null {
	return ok(lat, lon) ? { lat, lon } : null;
}

/** a bare pair: latitude first, unless only the other order fits */
function pair(a: number, b: number): Coords | null {
	if (ok(a, b)) return ok(b, a) && a !== b ? { lat: a, lon: b, swapped: { lat: b, lon: a } } : { lat: a, lon: b };
	return fixed(b, a);
}

const NUM = String.raw`[-+−]?\d+(?:[.,]\d+)?`;
const num = (s: string) => Number(s.replace('−', '-').replace(',', '.'));

/** degrees, then optional minutes and seconds */
function dms(nums: string[]): number | null {
	if (!nums.length || nums.length > 3) return null;
	const [d, m = '0', sec = '0'] = nums;
	const deg = num(d);
	if (Number(m) >= 60 || Number(sec) >= 60) return null;
	const v = Math.abs(deg) + Number(m) / 60 + Number(sec) / 3600;
	return /^[-−]/.test(d) ? -v : v;
}

/** Two angles in degrees (minutes, seconds), each with its N/S/E/W if given. */
function angles(s: string): { v: number; hemi: string | null }[] | null {
	// symbols become spaces; hemisphere letters become tokens of their own
	const t = s
		.replace(/\b(?:deg|min|sec)\b/gi, ' ')
		.replace(/[°º'′’"″”]/g, ' ')
		.replace(/([NSEWnsew])/g, ' $1 ')
		.trim();
	const parts = t.split(/\s+|(?=,)|(?<=,)/).filter(Boolean);
	const letters = parts.filter((x) => /^[NSEW]$/i.test(x));
	const groups: { nums: string[]; hemi: string | null }[] = [];
	if (letters.length) {
		if (letters.length !== 2) return null;
		const prefix = /^[NSEW]$/i.test(parts[0]);
		let cur: { nums: string[]; hemi: string | null } = { nums: [], hemi: null };
		for (const x of parts) {
			if (x === ',' || x === ';') continue;
			if (/^[NSEW]$/i.test(x)) {
				if (prefix) {
					if (cur.hemi) groups.push(cur);
					cur = { nums: [], hemi: x.toUpperCase() };
				} else {
					cur.hemi = x.toUpperCase();
					groups.push(cur);
					cur = { nums: [], hemi: null };
				}
			} else if (/^[-+−]?\d+(?:[.,]\d+)?$/.test(x)) cur.nums.push(x);
			else return null;
		}
		if (prefix && cur.hemi) groups.push(cur);
		else if (cur.nums.length) return null;
	} else {
		const nums = parts.filter((x) => x !== ',' && x !== ';');
		if (!nums.every((x) => /^[-+−]?\d+(?:\.\d+)?$/.test(x))) return null;
		if (parts.includes(',') || parts.includes(';')) {
			const i = parts.findIndex((x) => x === ',' || x === ';');
			groups.push({ nums: parts.slice(0, i), hemi: null }, { nums: parts.slice(i + 1).filter((x) => x !== ',' && x !== ';'), hemi: null });
		} else if (nums.length % 2 === 0 && nums.length <= 6) {
			groups.push({ nums: nums.slice(0, nums.length / 2), hemi: null }, { nums: nums.slice(nums.length / 2), hemi: null });
		} else return null;
	}
	if (groups.length !== 2) return null;
	const out = groups.map((g) => {
		const v = dms(g.nums);
		return v == null ? null : { v: g.hemi === 'S' || g.hemi === 'W' ? -Math.abs(v) : v, hemi: g.hemi };
	});
	return out[0] && out[1] ? (out as { v: number; hemi: string | null }[]) : null;
}

export function parseCoords(input: string): Coords | null {
	const q = input.trim();
	if (!q || q.length > 400) return null;

	// links: Google (@lat,lon or q=/ll=/query=lat,lon or !3dlat!4dlon), OSM (#map=z/lat/lon, mlat/mlon), Apple, Bing (cp=lat~lon)
	if (/^https?:\/\//i.test(q)) {
		const pick = [
			new RegExp(String.raw`!3d(${NUM})!4d(${NUM})`),
			new RegExp(String.raw`@(${NUM}),(${NUM})`),
			new RegExp(String.raw`[?&](?:q|ll|query|sll|daddr|destination|center)=(?:loc:)?(${NUM})(?:,|%2C)\s*(${NUM})`, 'i'),
			new RegExp(String.raw`#map=\d+(?:\.\d+)?/(${NUM})/(${NUM})`),
			new RegExp(String.raw`[?&]cp=(${NUM})~(${NUM})`)
		];
		for (const re of pick) {
			const m = q.match(re);
			if (m) return fixed(num(m[1]), num(m[2]));
		}
		const lat = q.match(new RegExp(String.raw`[?&]mlat=(${NUM})`));
		const lon = q.match(new RegExp(String.raw`[?&]mlon=(${NUM})`));
		if (lat && lon) return fixed(num(lat[1]), num(lon[1]));
		return null;
	}

	let m = q.match(new RegExp(String.raw`^geo:(${NUM}),(${NUM})`, 'i'));
	if (m) return fixed(num(m[1]), num(m[2]));

	// WKT and GeoJSON put longitude first
	m = q.match(new RegExp(String.raw`^POINT\s*Z?\s*\(\s*(${NUM})\s+(${NUM})`, 'i'));
	if (m) return fixed(num(m[2]), num(m[1]));
	if (q.startsWith('{') || q.startsWith('[')) {
		try {
			const j = JSON.parse(q);
			const c = j?.type === 'Feature' ? j.geometry?.coordinates : j?.type === 'Point' ? j.coordinates : Array.isArray(j) ? j : null;
			if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') return fixed(c[1], c[0]);
		} catch {
			/* not JSON */
		}
		return null;
	}

	// labelled: "lat 41.7 lon -86.8", "latitude: 41.7, longitude: -86.8"
	const lat = q.match(new RegExp(String.raw`\blat(?:itude)?\s*[:=]?\s*(${NUM})`, 'i'));
	const lon = q.match(new RegExp(String.raw`\b(?:lon|lng|long|longitude)\s*[:=]?\s*(${NUM})`, 'i'));
	if (lat && lon) return fixed(num(lat[1]), num(lon[1]));

	// two plain decimals ("41.7123, -86.8912", "41.7123 -86.8912"): a decimal point in each, so a
	// street address ("326 E US 20") never reads as coordinates
	m = q.match(/^\(?\s*([-+−]?\d{1,3}\.\d+)\s*[,;\s]\s*([-+−]?\d{1,3}\.\d+)\s*\)?$/);
	if (m) return pair(num(m[1]), num(m[2]));

	// with degrees, minutes, seconds or N/S/E/W
	if (!/[°º'′"″]|\d\s*[NSEW]\b|\b[NSEW]\s*\d/i.test(q) || /[a-z]{2,}/i.test(q.replace(/\b(?:deg|min|sec)\b/gi, ''))) return null;
	const a = angles(q);
	if (!a) return null;
	const [x, y] = a;
	const isLat = (h: string | null) => h === 'N' || h === 'S';
	const isLon = (h: string | null) => h === 'E' || h === 'W';
	if (isLat(x.hemi) && (isLon(y.hemi) || !y.hemi)) return fixed(x.v, y.v);
	if (isLon(x.hemi) && (isLat(y.hemi) || !y.hemi)) return fixed(y.v, x.v);
	if (!x.hemi && isLon(y.hemi)) return fixed(x.v, y.v);
	if (!x.hemi && isLat(y.hemi)) return fixed(y.v, x.v);
	if (!x.hemi && !y.hemi) return pair(x.v, y.v);
	return null;
}

/** "41.71230, -86.89120" */
export const coordsLabel = (c: { lat: number; lon: number }) => `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`;

/** The reading nearest a point (the site's centre), when the order was ambiguous; the other as `other`. */
export function nearestReading(c: Coords, near: { lat: number; lon: number } | null): { lat: number; lon: number; other: { lat: number; lon: number } | null } {
	const main = { lat: c.lat, lon: c.lon };
	if (!c.swapped) return { ...main, other: null };
	if (!near) return { ...main, other: c.swapped };
	const d = (p: { lat: number; lon: number }) => (p.lat - near.lat) ** 2 + (p.lon - near.lon) ** 2;
	const [best, other] = d(c.swapped) < d(main) ? [c.swapped, main] : [main, c.swapped];
	// the other reading only when it's somewhere near the site too (within ~5°), not the far side of the world
	return { ...best, other: d(other) < 25 ? other : null };
}
