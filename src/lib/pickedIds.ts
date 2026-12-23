/*
 * The pages picked on the map, in a Records link (?ids=…). Written out, a few hundred ids make an
 * address longer than servers take, so a long list is packed: '~', then 22 characters a page.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** as many as fit in an address, packed, with room for the rest of the request (16 KB in all) */
export const MAX_PICKED = 400;
const PLAIN = 50;

const pack = (id: string) =>
	btoa(String.fromCharCode(...id.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16))))
		.slice(0, 22)
		.replace(/\+/g, '-')
		.replace(/\//g, '_');
const unpack = (s: string) => {
	const hex = [...atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==')].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
	return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
};

export function writeIds(ids: string[]): string {
	const list = ids.filter((s) => UUID.test(s)).slice(0, MAX_PICKED);
	return list.length > PLAIN ? '~' + list.map(pack).join('') : list.join(',');
}

export function readIds(v: string | null): string[] {
	if (!v) return [];
	if (v[0] !== '~') return v.split(',').filter((s) => UUID.test(s)).slice(0, 1000);
	return (v.slice(1).match(/[\w-]{22}/g) ?? []).map(unpack).slice(0, 1000);
}
