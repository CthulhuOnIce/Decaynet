/** Writing CSV (RFC 4180: comma-separated, quoted where needed, CRLF), the way spreadsheets read it. */

const cell = (v: unknown): string => {
	if (v == null) return '';
	const s = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
	// a leading = + - @ would be run as a formula by a spreadsheet
	const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
	return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(headers: string[], rows: Record<string, unknown>[]): string {
	return [headers.map(cell).join(','), ...rows.map((r) => headers.map((h) => cell(r[h])).join(','))].join('\r\n') + '\r\n';
}
