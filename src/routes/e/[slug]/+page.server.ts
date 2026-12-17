import { videoCopies } from '$lib/server/videoArchive';
import { error, fail } from '@sveltejs/kit';
import { entityBySlug, requirePermission } from '$lib/server/db';
import { dbMessage } from '$lib/server/forms';
import { renderArticleWithToc } from '$lib/server/markdown';
import { pageBanners } from '$lib/server/banners';
import { extractCitations } from '$lib/sources';
import { yearToDate } from '$lib/time';
import type { EntitySnapshot, EntityTag, RelationRow, SourceRow, Space, TimelineRow } from '$lib/types';
import type { Actions, PageServerLoad } from './$types';

/** Fixes the timeline cleanup would apply by default, leaving out what someone ignored (none before 0032). */
async function waitingFixes(sb: App.Locals['supabase'], id: string): Promise<number> {
	const [plan, ignored] = await Promise.all([sb.rpc('timeline_plan', { p_entity: id }), sb.rpc('timeline_dismissed_keys', { p_entity: id })]);
	const skip = new Set(ignored.error ? [] : ((ignored.data ?? []) as string[]));
	return ((plan.data ?? []) as { key: string; op: string; default: boolean }[]).filter((f) => f.op !== 'note' && f.default && !skip.has(f.key)).length;
}

export const load: PageServerLoad = async ({ params, url, locals, parent }) => {
	const sb = locals.supabase;
	const [entity, { perms }] = await Promise.all([entityBySlug(sb, params.slug), parent()]);
	const nowYear = new Date().getFullYear();
	const yParam = Number(url.searchParams.get('y'));
	const year = Number.isInteger(yParam) && yParam > 0 ? yParam : nowYear;
	const canClean = (perms ?? []).includes('clean_timelines');

	// Everything that only needs the page, in one round
	const [article, snapshot, timeline, relations, geoms, mediaItem, mediaArchive, eventDetail, statusEvents, tags, spacesRes, timelineFixes, sheetsOver] = await Promise.all([
		sb.from('articles').select('*, article_statuses(label, color, description)').eq('entity_id', entity.id).maybeSingle(),
		sb.rpc('entity_snapshot', { p_entity: entity.id, p_at: yearToDate(year) }),
		sb.rpc('entity_timeline', { p_entity: entity.id }),
		sb.rpc('entity_relations', { p_entity: entity.id }),
		sb.from('entity_geometries_geojson').select('*').eq('entity_id', entity.id).order('valid_from', { nullsFirst: true }),
		sb.from('media_items').select('*').eq('entity_id', entity.id).maybeSingle(),
		// a linked file's archived copy (migration 0083; none on an older database)
		entity.kind === 'media'
			? sb.from('media_archives').select('link, archive_url, checked_at, error').eq('entity_id', entity.id).maybeSingle()
			: Promise.resolve({ data: null }),
		sb.from('event_details').select('*, event_types(label, color)').eq('entity_id', entity.id).maybeSingle(),
		sb.from('article_status_events').select('*').eq('entity_id', entity.id).order('created_at', { ascending: false }).limit(10),
		sb.rpc('tags_at', { p_entity: entity.id, p_at: null }),
		['building', 'site'].includes(entity.kind)
			? sb.rpc('building_spaces', { p_building: entity.id, p_at: yearToDate(year) })
			: Promise.resolve({ data: [] }),
		// for people who can clean up timelines: how many fixes this page has waiting
		canClean ? waitingFixes(sb, entity.id) : Promise.resolve(0),
		// the saved books (workbench sheets kept as base layers) with a sheet over its shapes
		entity.kind === 'media' ? Promise.resolve({ data: [] }) : sb.rpc('sheets_over', { p_entity: entity.id })
	]);
	for (const r of [snapshot, timeline, relations, geoms]) if (r.error) error(500, r.error.message);

	const rels = (relations.data ?? []) as RelationRow[];
	// once each (a space linked to the building twice mustn't show twice: the page keys them by id)
	const spaces = spacesRes.data ? [...new Map((spacesRes.data as Space[]).map((x) => [x.id, x])).values()] : null;
	const tl = (timeline.data ?? []) as TimelineRow[];
	const body = article.data?.body ?? '';

	// Then what depends on it: the gallery (media that depicts this page), and the footnotes
	// (every source cited by a fact or the article) with the article rendered against them
	const mediaIds = rels.filter((r) => r.other_kind === 'media' && r.predicate === 'depicts').map((r) => r.other_id);
	const sourceIds = [
		...new Set([...tl.map((r) => r.source_id), ...rels.map((r) => r.source_id), mediaItem.data?.source_id, ...extractCitations(body)].filter(Boolean))
	] as string[];
	const [{ data: gallery }, { sources, html, toc }, banners] = await Promise.all([
		mediaIds.length
			? sb.from('entities').select('id, slug, name, exists_from, exists_from_precision, media_items(*)').in('id', mediaIds).order('exists_from', { nullsFirst: false })
			: Promise.resolve({ data: [] }),
		(async () => {
			const { data: sources } = sourceIds.length ? await sb.from('sources').select('*').in('id', sourceIds).order('title') : { data: [] };
			const footnote = Object.fromEntries((sources ?? []).map((s, i) => [s.id as string, i + 1]));
			return { sources, ...(body ? await renderArticleWithToc(sb, body, footnote, { page: entity.name }) : { html: '', toc: [] }) };
		})(),
		pageBanners(sb, entity.id, entity.name)
	]);

	const geomFeatures: GeoJSON.Feature[] = (geoms.data ?? []).map((g) => ({
		type: 'Feature',
		geometry: g.geojson,
		properties: {
			id: g.id,
			role: g.role,
			from: g.valid_from ? Number(String(g.valid_from).slice(0, 4)) : null,
			to: g.valid_to ? Number(String(g.valid_to).slice(0, 4)) : null,
			current:
				(!g.valid_from || g.valid_from <= yearToDate(year)) &&
				(!g.valid_to || Number(g.valid_to.slice(0, 4)) >= year)
		}
	}));

	// a district's type (city, historic district, neighborhood…), shown beside its kind
	const district =
		entity.kind === 'district' ? (await sb.from('district_details').select('district_types(label, color)').eq('entity_id', entity.id).maybeSingle()).data : null;
	return {
		entity,
		year,
		article: article.data,
		html,
		toc,
		banners: banners.rendered,
		snapshot: snapshot.data as EntitySnapshot,
		timeline: tl,
		relations: rels,
		geomFeatures,
		/** saved books with a sheet over its shapes */
		sheetLayers: [...new Set(((sheetsOver.data ?? []) as { layer_id: string }[]).map((r) => r.layer_id))],
		media: mediaItem.data,
		/** the Internet Archive's copy of a file added as a link, if it's been saved (and is still its link) */
		mediaArchive: (mediaArchive.data && mediaArchive.data.link === mediaItem.data?.external_url ? mediaArchive.data : null) as {
			link: string;
			archive_url: string | null;
			checked_at: string;
			error: string | null;
		} | null,
		/** placed in the 3D model (a Camera (Vitro) fact): open it there */
		placed: entity.kind === 'media' ? ((await sb.from('entity_attributes').select('id').eq('entity_id', entity.id).eq('key', 'camera').limit(1)).data?.length ?? 0) > 0 : false,
		event: eventDetail.data,
		districtType: ((district as { district_types?: { label: string; color: string } | null } | null)?.district_types ?? null) as { label: string; color: string } | null,
		statusEvents: statusEvents.data ?? [],
		gallery: gallery ?? [],
		tags: (tags.data ?? []) as EntityTag[],
		spaces: (spaces ?? []) as Space[],
		sources: (sources ?? []) as SourceRow[],
		/** YouTube videos' copies on PreserveTube, by video id (migration 0084; none on an older database) */
		videoCopies: await videoCopies(sb, [...(sources ?? []).map((s) => s.url as string | null), mediaItem.data?.external_url]).catch((): Record<string, string | null> => ({})),
		timelineFixes
	};
};

export const actions: Actions = {
	/** Publish a private page, or take a public one back to private. */
	visibility: async ({ request, locals, params }) => {
		await requirePermission(locals, 'edit_content');
		const entity = await entityBySlug(locals.supabase, params.slug);
		const fd = await request.formData();
		const makePrivate = fd.get('private') === 'true';
		const { error: err } = await locals.supabase.from('entities').update({ is_private: makePrivate }).eq('id', entity.id);
		if (err) return fail(400, { error: dbMessage(err) });
		return { ok: makePrivate ? 'Page is now private.' : 'Published: the page is now public.' };
	},
	/** Moderators: lock or unlock the article without opening the editor. */
	lock: async ({ request, locals, params }) => {
		await requirePermission(locals, 'moderate');
		const entity = await entityBySlug(locals.supabase, params.slug);
		const locked = (await request.formData()).get('locked') === 'true';
		const { error: err } = await locals.supabase.from('articles').update({ locked }).eq('entity_id', entity.id);
		if (err) return fail(400, { error: dbMessage(err) });
		return { ok: locked ? 'Article locked: only moderators can edit it.' : 'Article unlocked.' };
	}
};
