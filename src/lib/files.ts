/** Handing the viewer a file, or text on the clipboard, from the browser. */

/** Download a blob as a file. */
export function saveBlob(blob: Blob, filename: string, revokeAfter = 0) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = filename;
	a.click();
	if (revokeAfter) setTimeout(() => URL.revokeObjectURL(a.href), revokeAfter);
	else URL.revokeObjectURL(a.href);
}

/** Copy text; false if the clipboard can't be reached at all. */
export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		// Clipboard API needs a secure context; fall back to the old way
		const ta = document.createElement('textarea');
		ta.value = text;
		ta.style.position = 'fixed';
		ta.style.opacity = '0';
		document.body.appendChild(ta);
		ta.select();
		const ok = document.execCommand('copy');
		ta.remove();
		return ok;
	}
}
