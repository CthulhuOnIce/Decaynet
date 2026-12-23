import { getRequestEvent } from '$app/server';
import { error, redirect } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Entity, Permission, SiteSettings, TagRow, Vocabulary } from '$lib/types';
import type { BaseLayerRow } from '$lib/map/baselayers';

export async function entityBySlug(supabase: SupabaseClient, slug: string): Promise<Entity> {
	const { data, error: err } = await supabase.from('entities').select('*').eq('slug', slug).maybeSingle();
	if (err) error(500, err.message);
	if (!data) {
		// an address the page had before it was renamed: go to where it is now
		const { data: now } = await supabase.rpc('slug_target', { p_slug: slug });
		if (typeof now === 'string' && now && now !== slug) {
			const { url, request } = getRequestEvent();
			if (request.method === 'GET' || request.method === 'HEAD') redirect(301, url.pathname.replace(`/e/${slug}`, `/e/${now}`) + url.search);
		}
		error(404, `No page called “${slug}” yet.`);
	}
	return data as Entity;
}

/*
 * Vocabulary and site settings are read on every page view (the root layout) but change only
 * when an admin edits them, and every visitor sees the same rows. Kept in memory for a minute
 * (so another app instance's edits show up soon); edits made here clear it at once.
 */
const SITE_DATA_TTL = 60_000;
let vocabCache: { at: number; value: Promise<Vocabulary> } | null = null;
let settingsCache: { at: number; value: Promise<SiteSettings> } | null = null;
let layersCache: { at: number; value: Promise<BaseLayerRow[]> } | null = null;

/** Call after changing site settings or the vocabulary. */
export function invalidateSiteData() {
	vocabCache = null;
	settingsCache = null;
	layersCache = null;
}

/** The base layers switched on (see baselayers.ts), for every map's picker. */
export function loadBaseLayers(supabase: SupabaseClient): Promise<BaseLayerRow[]> {
	return cached(
		layersCache,
		(s) => (layersCache = s),
		async () => {
			// all of them: a set draws its members even when they're switched off (aerialsFor offers only those on)
			const { data, error: err } = await supabase.from('base_layers').select('*').order('sort');
			// a database from before base layers (0085): none
			if (err) return [];
			return (data ?? []) as BaseLayerRow[];
		}
	);
}

function cached<T>(slot: { at: number; value: Promise<T> } | null, set: (s: { at: number; value: Promise<T> } | null) => void, load: () => Promise<T>) {
	if (slot && Date.now() - slot.at < SITE_DATA_TTL) return slot.value;
	const value = load();
	set({ at: Date.now(), value });
	// a failure isn't kept: the next request tries again
	value.catch(() => set(null));
	return value;
}

export function loadVocabulary(supabase: SupabaseClient): Promise<Vocabulary> {
	return cached(vocabCache, (s) => (vocabCache = s), () => fetchVocabulary(supabase));
}

export async function fetchVocabulary(supabase: SupabaseClient): Promise<Vocabulary> {
	const [kinds, statuses, relationTypes, eventTypes, attributeKeys, articleStatuses, tagFacets, districtTypes] = await Promise.all([
		supabase.from('entity_kinds').select('*').order('sort'),
		supabase.from('lifecycle_statuses').select('*').order('sort'),
		supabase.from('relation_types').select('*').order('sort'),
		supabase.from('event_types').select('*').order('sort'),
		supabase.from('attribute_keys').select('*').order('sort'),
		supabase.from('article_statuses').select('*').order('sort'),
		supabase.from('tag_facets').select('*').order('sort'),
		supabase.from('district_types').select('*').order('sort')
	]);
	const failed = [kinds, statuses, relationTypes, eventTypes, attributeKeys, articleStatuses, tagFacets].find((r) => r.error);
	if (failed?.error) error(500, `Could not load vocabulary: ${failed.error.message}`);
	return {
		kinds: kinds.data ?? [],
		statuses: statuses.data ?? [],
		relationTypes: relationTypes.data ?? [],
		eventTypes: eventTypes.data ?? [],
		attributeKeys: attributeKeys.data ?? [],
		articleStatuses: articleStatuses.data ?? [],
		tagFacets: tagFacets.data ?? [],
		// a database from before district types (0065) just has none
		districtTypes: districtTypes.error ? [] : (districtTypes.data ?? [])
	};
}

/** Every tag with its full path ("Food & drink › Restaurant › Soul food"), ordered as a tree. */
export async function loadTags(supabase: SupabaseClient): Promise<TagRow[]> {
	const { data, error: err } = await supabase.from('tag_index').select('*').order('facet').order('path');
	if (err) error(500, err.message);
	return (data ?? []) as TagRow[];
}

export async function requireEditor(locals: App.Locals) {
	const { user } = await locals.safeGetSession();
	if (!user) error(401, 'Sign in to contribute.');
	return user;
}

/** Server-side gate; RLS enforces the same rule in the database. */
export async function requirePermission(locals: App.Locals, permission: Permission) {
	const user = await requireEditor(locals);
	const { data } = await locals.supabase.rpc('has_permission', { p_permission: permission });
	if (!data) error(403, `You don't have the “${permission.replace('_', ' ')}” permission.`);
	return user;
}

/** Whether pages created by tools (media, tips, workbench, import) start private. */
export async function newPagesPrivate(supabase: SupabaseClient): Promise<boolean> {
	return !!(await loadSettings(supabase)).new_pages_private;
}

export function loadSettings(supabase: SupabaseClient): Promise<SiteSettings> {
	return cached(settingsCache, (s) => (settingsCache = s), () => fetchSettings(supabase));
}

export async function fetchSettings(supabase: SupabaseClient): Promise<SiteSettings> {
	const { data, error: err } = await supabase.from('site_settings').select('*').single();
	if (err) error(500, `Could not load site settings: ${err.message}`);
	return data as SiteSettings;
}

/** Public URL for an object in the media bucket. */
export function mediaUrl(supabase: SupabaseClient, path: string | null, external: string | null) {
	if (path) return supabase.storage.from('media').getPublicUrl(path).data.publicUrl;
	return external;
}
