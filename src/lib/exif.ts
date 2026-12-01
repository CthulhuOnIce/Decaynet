/**
 * The date a JPEG says it was made (EXIF DateTimeOriginal, else DateTime), read in the browser from
 * the start of the file. For a scan that's when it was scanned, not when the photo was taken, so it
 * is offered, never filled in by itself.
 */
export async function exifDate(file: File): Promise<string | null> {
	return (await readExif(file))?.date ?? null;
}

/** Where a photo says it was taken (EXIF GPS), and which way the camera faced if it says. */
export async function exifPlace(file: File): Promise<{ lon: number; lat: number; bearing: number | null } | null> {
	return (await readExif(file))?.place ?? null;
}

type Exif = { date: string | null; place: { lon: number; lat: number; bearing: number | null } | null };

async function readExif(file: File): Promise<Exif | null> {
	if (!/jpe?g$/i.test(file.type) && !/\.jpe?g$/i.test(file.name)) return null;
	try {
		const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
		if (buf.getUint16(0) !== 0xffd8) return null;
		let off = 2;
		while (off + 4 < buf.byteLength) {
			const marker = buf.getUint16(off);
			const len = buf.getUint16(off + 2);
			if (marker === 0xffe1 && buf.getUint32(off + 4) === 0x45786966) return readTiff(buf, off + 10);
			if ((marker & 0xff00) !== 0xff00) return null;
			off += 2 + len;
		}
	} catch {
		// not readable: nothing
	}
	return null;
}

function readTiff(v: DataView, start: number): Exif {
	const little = v.getUint16(start) === 0x4949;
	const u16 = (o: number) => v.getUint16(start + o, little);
	const u32 = (o: number) => v.getUint32(start + o, little);
	const ascii = (o: number, n: number) => {
		let s = '';
		for (let i = 0; i < n; i++) {
			const c = v.getUint8(start + o + i);
			if (!c) break;
			s += String.fromCharCode(c);
		}
		return s;
	};
	/** the tags of one directory: tag → [type, count, value offset] */
	const ifd = (o: number) => {
		const out = new Map<number, [number, number, number]>();
		const n = u16(o);
		for (let i = 0; i < n; i++) {
			const e = o + 2 + i * 12;
			out.set(u16(e), [u16(e + 2), u32(e + 4), e + 8]);
		}
		return out;
	};
	const text = (t: [number, number, number] | undefined) => (t && t[0] === 2 ? ascii(t[1] > 4 ? u32(t[2]) : t[2], t[1]) : null);
	/** unsigned rationals (type 5), always stored elsewhere */
	const rationals = (t: [number, number, number] | undefined) => {
		if (!t || t[0] !== 5) return null;
		const at = u32(t[2]);
		return Array.from({ length: t[1] }, (_, i) => {
			const d = u32(at + i * 8 + 4);
			return d ? u32(at + i * 8) / d : 0;
		});
	};
	const root = ifd(u32(4));
	const exif = root.get(0x8769);
	const sub = exif ? ifd(u32(exif[2])) : null;
	const raw = text(sub?.get(0x9003)) ?? text(sub?.get(0x9004)) ?? text(root.get(0x0132));
	const m = raw?.match(/^(\d{4}):(\d{2}):(\d{2})/);
	const date = m && m[1] !== '0000' ? `${m[1]}-${m[2]}-${m[3]}` : null;

	let place: Exif['place'] = null;
	try {
		const gpsAt = root.get(0x8825);
		if (gpsAt) {
			const g = ifd(u32(gpsAt[2]));
			const dms = (r: number[] | null) => (r && r.length >= 3 ? r[0] + r[1] / 60 + r[2] / 3600 : null);
			// a one-letter reference (N/S, E/W) sits in the entry itself
			const ref = (tag: number) => (g.get(tag) ? String.fromCharCode(v.getUint8(start + g.get(tag)![2])) : '');
			let lat = dms(rationals(g.get(2)));
			let lon = dms(rationals(g.get(4)));
			if (lat != null && lon != null && (lat !== 0 || lon !== 0)) {
				if (ref(1) === 'S') lat = -lat;
				if (ref(3) === 'W') lon = -lon;
				const dir = rationals(g.get(17))?.[0];
				if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) place = { lat: +lat.toFixed(6), lon: +lon.toFixed(6), bearing: dir != null && Number.isFinite(dir) ? Math.round(dir) % 360 : null };
			}
		}
	} catch {
		// no usable position
	}
	return { date, place };
}

/**
 * When a phone or camera recorded an MP4 or QuickTime (.mov) video: the movie header's creation time.
 * The header can sit at the end of the file, so only the box headers are read on the way to it.
 */
export async function videoDate(file: File): Promise<string | null> {
	if (!/^video\/(mp4|quicktime|x-m4v|3gpp)/i.test(file.type) && !/\.(mp4|m4v|mov|3gp)$/i.test(file.name)) return null;
	try {
		const head = async (at: number, n: number) => new DataView(await file.slice(at, at + n).arrayBuffer());
		const type = (v: DataView, o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
		/** a box's size and type at `at` */
		const box = async (at: number) => {
			const v = await head(at, 16);
			if (v.byteLength < 8) return null;
			let size = v.getUint32(0);
			let hdr = 8;
			if (size === 1 && v.byteLength >= 16) {
				size = Number(v.getBigUint64(8));
				hdr = 16;
			} else if (size === 0) size = file.size - at;
			return size >= hdr ? { size, hdr, type: type(v, 4) } : null;
		};
		let at = 0;
		for (let n = 0; n < 64 && at < file.size; n++) {
			const b = await box(at);
			if (!b) return null;
			if (b.type === 'moov') {
				let inner = at + b.hdr;
				const end = at + b.size;
				for (let k = 0; k < 64 && inner < end; k++) {
					const c = await box(inner);
					if (!c) return null;
					if (c.type === 'mvhd') {
						const v = await head(inner + c.hdr, 12);
						const secs = v.getUint8(0) === 1 ? Number(v.getBigUint64(4)) : v.getUint32(4);
						if (!secs) return null;
						// seconds since 1904-01-01
						const d = new Date((secs - 2082844800) * 1000);
						const y = d.getUTCFullYear();
						if (y < 1980 || d.getTime() > Date.now() + 86400000) return null;
						return d.toISOString().slice(0, 10);
					}
					inner += c.size;
				}
				return null;
			}
			at += b.size;
		}
	} catch {
		// not readable: no date
	}
	return null;
}

/** The date a file records about itself: a photo's EXIF, or a video's header. */
export async function fileDate(file: File): Promise<string | null> {
	return (await exifDate(file)) ?? (await videoDate(file));
}
