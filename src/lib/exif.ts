/**
 * The date a JPEG says it was made (EXIF DateTimeOriginal, else DateTime), read in the browser from
 * the start of the file. For a scan that's when it was scanned, not when the photo was taken, so it
 * is offered, never filled in by itself.
 */
export async function exifDate(file: File): Promise<string | null> {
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
		// not readable: no date
	}
	return null;
}

function readTiff(v: DataView, start: number): string | null {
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
	const root = ifd(u32(4));
	const exif = root.get(0x8769);
	const sub = exif ? ifd(u32(exif[2])) : null;
	const raw = text(sub?.get(0x9003)) ?? text(sub?.get(0x9004)) ?? text(root.get(0x0132));
	const m = raw?.match(/^(\d{4}):(\d{2}):(\d{2})/);
	if (!m || m[1] === '0000') return null;
	return `${m[1]}-${m[2]}-${m[3]}`;
}
