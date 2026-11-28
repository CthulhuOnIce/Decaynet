import { env } from '$env/dynamic/public';
import { browserClient } from '$lib/supabaseBrowser';

/** "840 KB", "12.4 MB", "1.20 GB" */
export const sizeLabel = (n: number) =>
	n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;

/** Where a new file goes in the media bucket: the year, and a random name with the file's extension. */
export function mediaPath(file: File): string {
	const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : 'bin';
	return `${new Date().getFullYear()}/${crypto.randomUUID()}.${ext}`;
}

/**
 * Uploads a file straight from the browser to the media bucket, reporting progress (a video can take
 * a while, and Supabase's own upload call has none). Returns null when done, or what went wrong.
 */
export async function uploadMedia(path: string, file: File, onprogress?: (fraction: number) => void): Promise<string | null> {
	const { data: sess } = await browserClient().auth.getSession();
	const token = sess.session?.access_token;
	if (!token) return 'You’re signed out; sign in again and retry.';
	const base = (env.PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '');
	return new Promise((resolve) => {
		const xhr = new XMLHttpRequest();
		xhr.open('POST', `${base}/storage/v1/object/media/${path}`);
		xhr.setRequestHeader('authorization', `Bearer ${token}`);
		xhr.setRequestHeader('apikey', env.PUBLIC_SUPABASE_ANON_KEY ?? '');
		xhr.setRequestHeader('x-upsert', 'false');
		xhr.setRequestHeader('cache-control', 'max-age=3600');
		if (file.type) xhr.setRequestHeader('content-type', file.type);
		if (onprogress) xhr.upload.onprogress = (e) => e.lengthComputable && onprogress(e.loaded / e.total);
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) return resolve(null);
			let msg = xhr.statusText || `error ${xhr.status}`;
			try {
				msg = JSON.parse(xhr.responseText).message ?? msg;
			} catch {
				/* not JSON */
			}
			if (xhr.status === 413 || /maximum allowed size|too large|payload/i.test(msg))
				msg = `at ${sizeLabel(file.size)} it's bigger than this site accepts (its upload limit; see Uploads in the README).`;
			resolve(msg);
		};
		xhr.onerror = () => resolve('the connection dropped; try again.');
		xhr.send(file);
	});
}
