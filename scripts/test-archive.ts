// Tests for archiving linked media and showing the archived copy: npm run test:archive
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { archiveMedia, rawSnapshot } from '../src/lib/server/archive.ts';
import { archivedSrc } from '../src/lib/media.ts';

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

/** Just enough of a Supabase client: rows by table, and what was upserted. */
function fakeDb(rows: Record<string, Record<string, unknown> | null>) {
	const upserts: Record<string, unknown>[] = [];
	const sb = {
		from(table: string) {
			const q = {
				select: () => q,
				eq: () => q,
				maybeSingle: async () => ({ data: rows[table] ?? null }),
				single: async () => ({ data: rows[table] ?? null }),
				upsert: async (r: Record<string, unknown>) => (upserts.push(r), { data: null, error: null })
			};
			return q;
		}
	};
	return { sb: sb as unknown as SupabaseClient, upserts };
}
const settings = { archive_sources: true, site_name: 'Test', source_code_url: 'https://example.org/src' };
const LINK = 'https://images.example.com/photos/broadway-1950.jpg';

await t('the raw image in a snapshot', () => {
	assert.equal(rawSnapshot('https://web.archive.org/web/20261103120000/https://x.org/a.jpg'), 'https://web.archive.org/web/20261103120000im_/https://x.org/a.jpg');
	assert.equal(rawSnapshot('https://web.archive.org/web/20261103120000id_/https://x.org/a.jpg'), 'https://web.archive.org/web/20261103120000im_/https://x.org/a.jpg');
});

await t('only links fall back to the archive', () => {
	assert.equal(archivedSrc(LINK), `/media/archived?url=${encodeURIComponent(LINK)}`);
	assert.equal(archivedSrc('/local.jpg'), null);
	assert.equal(archivedSrc('https://web.archive.org/web/2026im_/https://x.org/a.jpg'), null);
	assert.equal(archivedSrc(null), null);
});

await t('a linked photo is saved, reusing a recent snapshot', async () => {
	const { sb, upserts } = fakeDb({ media_items: { entity_id: 'm1', external_url: LINK, storage_path: null }, media_archives: null, site_settings: settings });
	const now = new Date('2026-12-08T00:00:00Z');
	const fetch = (async (u: string) => {
		assert.ok(String(u).includes(encodeURIComponent(LINK)), 'asks about the photo');
		return new Response(JSON.stringify({ archived_snapshots: { closest: { available: true, status: '200', url: `http://web.archive.org/web/20261001000000/${LINK}`, timestamp: '20261001000000' } } }));
	}) as typeof globalThis.fetch;
	assert.equal(await archiveMedia(sb, 'm1', { fetch, now: () => now }), 'archived');
	assert.equal(upserts[0].archive_url, `https://web.archive.org/web/20261001000000/${LINK}`);
	assert.equal(upserts[0].link, LINK);
	assert.equal(upserts[0].error, null);
});

await t('uploads, saved links and private links are left alone', async () => {
	const never = (async () => assert.fail('no request')) as unknown as typeof globalThis.fetch;
	const up = fakeDb({ media_items: { entity_id: 'm2', external_url: LINK, storage_path: '2026/x.jpg' }, site_settings: settings });
	assert.equal(await archiveMedia(up.sb, 'm2', { fetch: never }), 'skipped');
	const done = fakeDb({ media_items: { entity_id: 'm3', external_url: LINK, storage_path: null }, media_archives: { link: LINK, archive_url: 'https://web.archive.org/web/1/x' }, site_settings: settings });
	assert.equal(await archiveMedia(done.sb, 'm3', { fetch: never }), 'skipped');
	const off = fakeDb({ media_items: { entity_id: 'm4', external_url: LINK, storage_path: null }, site_settings: { ...settings, archive_sources: false } });
	assert.equal(await archiveMedia(off.sb, 'm4', { fetch: never }), 'skipped');
	const share = fakeDb({ media_items: { entity_id: 'm5', external_url: 'https://drive.google.com/file/d/abc/view', storage_path: null }, media_archives: null, site_settings: settings });
	assert.equal(await archiveMedia(share.sb, 'm5', { fetch: never }), 'skipped');
	assert.match(String(share.upserts[0].error), /share link/);
});

await t('a changed link is archived again', async () => {
	const { sb, upserts } = fakeDb({ media_items: { entity_id: 'm6', external_url: LINK, storage_path: null }, media_archives: { link: 'https://old.example.com/a.jpg', archive_url: 'https://web.archive.org/web/1/old' }, site_settings: settings });
	const fetch = (async () => new Response(JSON.stringify({ archived_snapshots: { closest: { available: true, status: '200', url: `https://web.archive.org/web/20261201000000/${LINK}`, timestamp: '20261201000000' } } }))) as unknown as typeof globalThis.fetch;
	assert.equal(await archiveMedia(sb, 'm6', { fetch, now: () => new Date('2026-12-08T00:00:00Z') }), 'archived');
	assert.equal(upserts[0].link, LINK);
});

console.log(`${n} archive tests passed${process.exitCode ? ', some failed' : ''}`);
