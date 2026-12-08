import { queueMediaArchive } from '$lib/server/archive';
import { fail, redirect } from '@sveltejs/kit';
import { entityBySlug, loadTags, requireEditor } from '$lib/server/db';
import { FormError, dbMessage, fuzzyPair, geometryFromForm, required, slugify, str, temporalFromForm } from '$lib/server/forms';
import { discardSource, madeSource, resolveInlineSource, sourceOptions, type MadeSource } from '$lib/server/sources';
import { areaProp, readAreas } from '$lib/geojson';
import type { RelationRow, Space } from '$lib/types';
import { isTone, parseBannerLinks } from '$lib/banners';
import { MEDIA_TYPES, typeForFile } from '$lib/media';
import { bannerTemplates, pageBanners } from '$lib/server/banners';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/** Component tables that share the temporal header and can be edited generically. */
const COMPONENTS = ['entity_names', 'entity_states', 'entity_attributes', 'addresses', 'relations', 'entity_geometries', 'entity_tags'] as const;
type Component = (typeof COMPONENTS)[number];
const isComponent = (t: string | null): t is Component => !!t && (COMPONENTS as readonly string[]).includes(t);

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const { user } = await locals.safeGetSession();
	if (!user) redirect(303, `/login?next=/e/${params.slug}/facts`);
	const sb = locals.supabase;
	const entity = await entityBySlug(sb, params.slug);
	const id = entity.id;

	const [names, states, attributes, addresses, relations, geoms, sources, event, media, entityTags, tags, spaces, banners, bannerLibrary] = await Promise.all([
		sb.from('entity_names').select('*').eq('entity_id', id).order('valid_from', { nullsFirst: true }),
		sb.from('entity_states').select('*, lifecycle_statuses(label, color)').eq('entity_id', id).order('valid_from', { nullsFirst: true }),
		sb.from('entity_attributes').select('*, attribute_keys(label, unit)').eq('entity_id', id).order('key'),
		sb.from('addresses').select('*, street:entities!addresses_street_id_fkey(id, name, slug)').eq('entity_id', id).order('valid_from', { nullsFirst: true }),
		sb.rpc('entity_relations', { p_entity: id }),
		sb.from('entity_geometries_geojson').select('*').eq('entity_id', id).order('valid_from', { nullsFirst: true }),
		sourceOptions(sb, id),
		sb.from('event_details').select('*').eq('entity_id', id).maybeSingle(),
		sb.from('media_items').select('*').eq('entity_id', id).maybeSingle(),
		sb.from('entity_tags').select('*').eq('entity_id', id).order('valid_from', { nullsFirst: true }),
		loadTags(sb),
		['building', 'site'].includes(entity.kind)
			? sb.rpc('building_spaces', { p_building: id, p_at: null })
			: Promise.resolve({ data: [] }),
		pageBanners(sb, id, entity.name),
		bannerTemplates(sb)
	]);
	// a district's type (city, historic district, neighborhood…)
	const district = entity.kind === 'district' ? (await sb.from('district_details').select('district_type').eq('entity_id', id).maybeSingle()).data : null;

	// "Merge into…" from Admin → Duplicates: the page to move this one's links to
	const mergeSlug = url.searchParams.get('merge_into');
	const mergeInto = mergeSlug ? ((await sb.from('entities').select('id, name, slug').eq('slug', mergeSlug).maybeSingle()).data ?? null) : null;
	// the addresses it had before (they lead here)
	const { data: oldSlugs } = await sb.from('slug_redirects').select('old_slug').eq('entity_id', id).order('created_at', { ascending: false });

	return {
		entity,
		mergeInto,
		oldSlugs: (oldSlugs ?? []).map((r) => r.old_slug as string),
		districtType: (district?.district_type as string | undefined) ?? null,
		names: names.data ?? [],
		states: states.data ?? [],
		attributes: attributes.data ?? [],
		addresses: addresses.data ?? [],
		relations: (relations.data ?? []) as RelationRow[],
		geoms: geoms.data ?? [],
		sources,
		event: event.data,
		media: media.data,
		entityTags: entityTags.data ?? [],
		spaces: (spaces.data ?? []) as Space[],
		tags,
		banners: banners.rows.map((r, i) => ({ row: r, shown: banners.rendered[i] })),
		bannerLibrary
	};
};

/** Wraps an action: auth, entity lookup, friendly errors. */
function action(fn: (ctx: { fd: FormData; entityId: string; event: RequestEvent }) => Promise<unknown>) {
	return async (event: RequestEvent) => {
		await requireEditor(event.locals);
		const entity = await entityBySlug(event.locals.supabase, event.params.slug);
		const fd = await event.request.formData();
		const section = str(fd, 'section') ?? 'general';
		let newSource: MadeSource | null = null;
		let said: unknown;
		try {
			// "New source…" in a fact form: create it for this page first
			newSource = await resolveInlineSource(event.locals.supabase, fd, entity.id);
			said = await fn({ fd, entityId: entity.id, event });
		} catch (e) {
			await discardSource(event.locals.supabase, newSource);
			if (e instanceof FormError) return fail(400, { section, error: e.message });
			throw e;
		}
		// the form switches from "New source…" to it, so saving again doesn't make another
		return { section, ok: true, message: typeof said === 'string' ? said : null, newSource: madeSource(newSource) };
	};
}

const check = (res: { error: { message: string; code?: string } | null }) => {
	if (res.error) throw new FormError(dbMessage(res.error));
};

/** A condition's public description: trimmed, at most 1000 characters (the database enforces it too). */
function conditionDescription(fd: FormData): string | null {
	const d = str(fd, 'description');
	if (d && d.length > 1000) throw new FormError('Keep the description under 1000 characters.');
	return d;
}

/** "office=Mayor, floor=2" or JSON → qualifiers object */
function parseQualifiers(s: string | null): Record<string, string | number> {
	if (!s) return {};
	if (s.trim().startsWith('{')) {
		try {
			return JSON.parse(s);
		} catch {
			throw new FormError('Qualifiers are not valid JSON.');
		}
	}
	const out: Record<string, string | number> = {};
	for (const part of s.split(',')) {
		const [k, ...rest] = part.split('=');
		if (!k?.trim() || !rest.length) throw new FormError('Qualifiers look like: office=Mayor, ward=3');
		const v = rest.join('=').trim();
		out[k.trim()] = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
	}
	return out;
}

/** A page's own banner (or what it changes about a template's): the form's fields, checked. */
function bannerFields(fd: FormData, custom: boolean) {
	const tone = str(fd, 'tone');
	if (tone && !isTone(tone)) throw new FormError('Pick one of the tones.');
	const icon = str(fd, 'icon');
	if (icon && [...icon].length > 4) throw new FormError('The icon is one emoji or symbol (up to 4 characters).');
	const fields = {
		tone: tone || null,
		icon: icon || null,
		title: str(fd, 'title'),
		body: str(fd, 'body'),
		links_title: str(fd, 'links_title'),
		links: fd.has('links') ? parseBannerLinks(str(fd, 'links')) : null
	};
	if (custom && !fields.title && !fields.body) throw new FormError('Give the banner a title or some text.');
	if ((fields.body?.length ?? 0) > 4000) throw new FormError('Keep a banner under 4000 characters.');
	return fields;
}

/** An attribute's value as its key stores it: a number for number and year keys, yes/no for booleans. */
async function attributeValue(sb: App.Locals['supabase'], key: string, raw: string): Promise<unknown> {
	const { data: ak } = await sb.from('attribute_keys').select('value_type').eq('id', key).single();
	if (ak?.value_type === 'number' || ak?.value_type === 'year') {
		const n = Number(raw.replace(/[$,\s]/g, ''));
		if (!Number.isFinite(n)) throw new FormError(`“${raw}” is not a number.`);
		return n;
	}
	if (ak?.value_type === 'boolean') return /^(y|yes|true|1)$/i.test(raw);
	return raw;
}

export const actions: Actions = {
	/** A media page's file and details: its type, who made it, rights, link, which way the camera faced, or a new file. */
	updateMedia: action(async ({ fd, entityId, event }) => {
		const sb = event.locals.supabase;
		const { data: old } = await sb.from('media_items').select('storage_path').eq('entity_id', entityId).maybeSingle();
		const chosen = str(fd, 'media_type') ?? 'photo';
		if (!MEDIA_TYPES.includes(chosen)) throw new FormError('Pick one of the types.');
		// a photo replaced by a video becomes a video (and so on), whatever the box still said
		const type = str(fd, 'storage_path') ? typeForFile(str(fd, 'mime_type'), chosen) : chosen;
		const link = str(fd, 'external_url');
		if (link && !/^https?:\/\//.test(link)) throw new FormError('A link must start with http(s)://');
		const bearing = str(fd, 'bearing');
		if (bearing && !/^\d{1,3}(\.\d+)?$/.test(bearing)) throw new FormError('Facing is degrees from north: 0 to 359.');
		const newPath = str(fd, 'storage_path');
		const row = {
			entity_id: entityId,
			media_type: type,
			creator: str(fd, 'creator'),
			rights: str(fd, 'rights'),
			external_url: link,
			bearing: bearing ? Math.round(Number(bearing)) % 360 : null,
			...(newPath ? { storage_path: newPath, mime_type: str(fd, 'mime_type') } : {}),
			...(fd.get('drop_file') === '1' && !newPath ? { storage_path: null, mime_type: null } : {})
		};
		if (!newPath && fd.get('drop_file') === '1' && !link) throw new FormError('Give it a link before taking the file off: a media page needs one or the other.');
		// an update (an insert-or-update checks the insert, which may have no file, first)
		const res = await sb.from('media_items').update(row).eq('entity_id', entityId).select('entity_id');
		check(res);
		if (!res.data?.length) check(await sb.from('media_items').insert(row));
		// the file it replaced, from storage (best effort: a moderator can tidy up what's left)
		if (old?.storage_path && (newPath || fd.get('drop_file') === '1') && old.storage_path !== newPath) await sb.storage.from('media').remove([old.storage_path]);
		// a file that's only a link: save it to the Internet Archive (in the background)
		if (link) queueMediaArchive(entityId, sb);
		return newPath ? 'File replaced.' : 'Saved.';
	}),

	/** Put a banner on the page: a template (with a note for this page), or one written for it. */
	addBanner: action(async ({ fd, entityId, event }) => {
		const sb = event.locals.supabase;
		const template = str(fd, 'template_id');
		const { data: last } = await sb.from('page_banners').select('sort').eq('entity_id', entityId).order('sort', { ascending: false }).limit(1).maybeSingle();
		const sort = ((last?.sort as number | undefined) ?? 0) + 10;
		const res = template
			? await sb.from('page_banners').insert({ entity_id: entityId, template_id: template, note: str(fd, 'note'), sort })
			: await sb.from('page_banners').insert({ entity_id: entityId, ...bannerFields(fd, true), links: parseBannerLinks(str(fd, 'links')), sort });
		if (res.error?.code === '23505') throw new FormError('That banner is already on this page.');
		check(res);
		return 'Banner added.';
	}),
	/** Change a banner's note (a template's), or its words (the page's own). */
	updateBanner: action(async ({ fd, event }) => {
		const id = required(fd, 'id', 'Banner');
		const custom = fd.get('custom') === '1';
		check(
			await event.locals.supabase
				.from('page_banners')
				.update(custom ? bannerFields(fd, true) : { note: str(fd, 'note') })
				.eq('id', id)
		);
		return 'Banner saved.';
	}),
	removeBanner: action(async ({ fd, event }) => {
		check(await event.locals.supabase.from('page_banners').delete().eq('id', required(fd, 'id', 'Banner')));
		return 'Banner taken down.';
	}),
	/** Up or down among the page's banners. */
	moveBanner: action(async ({ fd, entityId, event }) => {
		const sb = event.locals.supabase;
		const id = required(fd, 'id', 'Banner');
		const { data } = await sb.from('page_banners').select('id, sort').eq('entity_id', entityId).order('sort').order('created_at');
		const ids = (data ?? []).map((r) => r.id as string);
		const i = ids.indexOf(id);
		const j = i + (fd.get('dir') === 'up' ? -1 : 1);
		if (i < 0 || j < 0 || j >= ids.length) return;
		[ids[i], ids[j]] = [ids[j], ids[i]];
		for (const [k, bid] of ids.entries()) check(await sb.from('page_banners').update({ sort: (k + 1) * 10 }).eq('id', bid));
	}),

	updateEntity: action(async ({ fd, entityId, event }) => {
		const life = fuzzyPair(fd, 'exists_from', 'exists_to');
		const conf = str(fd, 'lifespan_confidence') ?? 'probable';
		check(
			await event.locals.supabase
				.from('entities')
				.update({
					name: required(fd, 'name', 'Name'),
					summary: str(fd, 'summary'),
					exists_from: life.from,
					exists_from_precision: life.fromPrecision,
					exists_to: life.to,
					exists_to_precision: life.toPrecision,
					lifespan_confidence: life.approximate && conf === 'probable' ? 'approximate' : conf,
					...(fd.has('has_private') ? { is_private: fd.get('is_private') === 'on' } : {})
				})
				.eq('id', entityId)
		);
		const eventType = str(fd, 'event_type');
		if (eventType) {
			check(await event.locals.supabase.from('event_details').upsert({ entity_id: entityId, event_type: eventType }));
		}
		// a district's type: chosen, or none ("District")
		if (fd.has('has_district_type')) {
			const dt = str(fd, 'district_type');
			if (dt) check(await event.locals.supabase.from('district_details').upsert({ entity_id: entityId, district_type: dt }));
			else check(await event.locals.supabase.from('district_details').delete().eq('entity_id', entityId));
		}
	}),

	addName: action(async ({ fd, entityId, event }) => {
		check(
			await event.locals.supabase.from('entity_names').insert({
				entity_id: entityId,
				name: required(fd, 'name', 'Name'),
				name_type: str(fd, 'name_type') ?? 'official',
				...temporalFromForm(fd)
			})
		);
	}),

	addState: action(async ({ fd, entityId, event }) => {
		check(
			await event.locals.supabase.from('entity_states').insert({
				entity_id: entityId,
				status: required(fd, 'status', 'Status'),
				description: conditionDescription(fd),
				...temporalFromForm(fd)
			})
		);
	}),

	addAttribute: action(async ({ fd, entityId, event }) => {
		const key = required(fd, 'key', 'Attribute');
		const value = await attributeValue(event.locals.supabase, key, required(fd, 'value', 'Value'));
		check(
			await event.locals.supabase.from('entity_attributes').insert({ entity_id: entityId, key, value, ...temporalFromForm(fd) })
		);
	}),

	addAddress: action(async ({ fd, entityId, event }) => {
		const street = str(fd, 'street_id');
		const rawAddress = str(fd, 'raw_address');
		if (!street && !rawAddress) throw new FormError('Pick a street or type the address as written in the source.');
		check(
			await event.locals.supabase.from('addresses').insert({
				entity_id: entityId,
				street_id: street,
				house_number: str(fd, 'house_number'),
				unit: str(fd, 'unit'),
				postal_code: str(fd, 'postal_code'),
				raw_address: rawAddress,
				...temporalFromForm(fd)
			})
		);
	}),

	addRelation: action(async ({ fd, entityId, event }) => {
		const other = required(fd, 'other_id', 'The other page');
		if (other === entityId) throw new FormError('A page cannot relate to itself.');
		const reversed = str(fd, 'direction') === 'in';
		check(
			await event.locals.supabase.from('relations').insert({
				subject_id: reversed ? other : entityId,
				object_id: reversed ? entityId : other,
				predicate: required(fd, 'predicate', 'Relationship'),
				qualifiers: parseQualifiers(str(fd, 'qualifiers')),
				...temporalFromForm(fd)
			})
		);
	}),

	addGeometry: action(async ({ fd, entityId, event }) => {
		const geom = geometryFromForm(fd);
		if (!geom) throw new FormError('Draw a shape on the map (or paste GeoJSON).');
		const t = temporalFromForm(fd);
		check(
			await event.locals.supabase.rpc('add_geometry', {
				p_entity: entityId,
				p_geojson: geom,
				p_role: str(fd, 'role') ?? 'shape',
				p_valid_from: t.valid_from,
				p_valid_from_precision: t.valid_from_precision,
				p_valid_to: t.valid_to,
				p_valid_to_precision: t.valid_to_precision,
				p_confidence: t.confidence,
				p_source_id: t.source_id,
				p_source_detail: t.source_detail,
				p_note: t.note
			})
		);
	}),

	/** Tag with an existing tag, or create a new sub-trait under a parent and tag with that. */
	addTag: action(async ({ fd, entityId, event }) => {
		const sb = event.locals.supabase;
		let tagId = str(fd, 'tag_id');
		const newLabel = str(fd, 'new_label');
		if (newLabel) {
			const parentId = str(fd, 'new_parent_id');
			let facet = str(fd, 'new_facet');
			if (parentId) {
				const { data: parent } = await sb.from('tags').select('facet').eq('id', parentId).single();
				facet = parent?.facet ?? facet;
			}
			if (!facet) throw new FormError('Pick a facet or a parent tag for the new trait.');
			const { data: created, error } = await sb
				.from('tags')
				.insert({ facet, parent_id: parentId, label: newLabel, slug: slugify(newLabel) })
				.select('id')
				.single();
			if (error) throw new FormError(dbMessage(error));
			tagId = created.id;
		}
		if (!tagId) throw new FormError('Choose a tag, or name a new one.');
		check(await sb.from('entity_tags').insert({ entity_id: entityId, tag_id: tagId, ...temporalFromForm(fd) }));
	}),

	/** Draw a space (storefront, suite, hall) inside this building's footprint; pasted GeoJSON
	 *  with several areas makes one space each, with the title, first name, address, unit and
	 *  floor from its row (prefilled from the features' properties). */
	addSpace: action(async ({ fd, entityId, event }) => {
		const life = fuzzyPair(fd, 'valid_from', 'valid_to');
		const floorOf = (v: string | null | undefined) => (v != null && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
		const floor = floorOf(str(fd, 'floor'));
		const pastedText = str(fd, 'geojson_text');
		const areas = pastedText ? readAreas(pastedText) : null;
		let spaces: { name: string; geojson: GeoJSON.Geometry; floor: number | null; unit_label: string | null; first_name: string | null; address: string | null }[];
		if (areas && 'areas' in areas && areas.areas.length > 1) {
			let rows: Record<string, string>[] = [];
			try {
				rows = JSON.parse(str(fd, 'spaces_json') ?? '[]');
			} catch {
				rows = [];
			}
			const base = str(fd, 'space_name') ?? 'Space';
			spaces = areas.areas.map((a, i) => {
				const row = rows[i] ?? {};
				const pick = (field: 'name' | 'first_name' | 'address' | 'unit' | 'floor') => (row[field] ?? '').trim() || areaProp(a.props, field);
				const first = pick('first_name');
				const address = pick('address');
				return {
					// a space with no title of its own goes by its first name, its address, or a number
					name: pick('name') ?? first ?? address ?? `${base} ${i + 1}`,
					geojson: a.geometry,
					floor: floorOf(pick('floor')) ?? floor,
					unit_label: pick('unit'),
					first_name: first,
					address
				};
			});
		} else {
			const geom = geometryFromForm(fd);
			if (!geom) throw new FormError('Draw the space as a polygon inside the footprint.');
			spaces = [
				{
					name: required(fd, 'space_name', 'Space name'),
					geojson: geom,
					floor,
					unit_label: str(fd, 'unit_label'),
					first_name: str(fd, 'first_name'),
					address: str(fd, 'address')
				}
			];
		}
		check(
			await event.locals.supabase.rpc('add_spaces', {
				p_building: entityId,
				p_spaces: spaces,
				p_from: life.from,
				p_from_precision: life.fromPrecision,
				p_to: life.to,
				p_to_precision: life.toPrecision
			})
		);
		if (spaces.length > 1) return `Added ${spaces.length} spaces: ${spaces.map((x) => x.name).join(', ')}.`;
	}),

	/** Every component shares the temporal header, so one action edits them all. */
	updateFact: action(async ({ fd, entityId, event }) => {
		const sb = event.locals.supabase;
		const table = str(fd, 'table');
		if (!isComponent(table)) throw new FormError('Unknown fact type.');
		const id = required(fd, 'id');
		// the value itself, where it's edited in place: a condition, a name, an attribute's value
		const extra: Record<string, unknown> = {};
		if (table === 'entity_states') {
			if (fd.has('status')) extra.status = required(fd, 'status', 'Condition');
			// conditions also carry a public description (an empty box clears it)
			if (fd.has('description')) extra.description = conditionDescription(fd);
		} else if (table === 'entity_names' && fd.has('name')) {
			extra.name = required(fd, 'name', 'Name');
			extra.name_type = str(fd, 'name_type') ?? 'official';
		} else if (table === 'entity_attributes' && fd.has('value')) {
			const { data: row } = await sb.from('entity_attributes').select('key').eq('id', id).single();
			if (!row) throw new FormError('That fact is gone; reload the page.');
			extra.value = await attributeValue(sb, row.key as string, required(fd, 'value', 'Value'));
		}
		// only this page's facts (a relation belongs to it from either end)
		let q = sb.from(table).update({ ...temporalFromForm(fd), ...extra }).eq('id', id);
		q = table === 'relations' ? q.or(`subject_id.eq.${entityId},object_id.eq.${entityId}`) : q.eq('entity_id', entityId);
		const res = await q.select('id');
		check(res);
		if (!res.data?.length) throw new FormError('Not saved: you can’t edit that fact (or it’s gone; reload the page).');
	}),

	deleteFact: action(async ({ fd, event }) => {
		const table = str(fd, 'table');
		if (!isComponent(table)) throw new FormError('Unknown fact type.');
		const res = await event.locals.supabase.from(table).delete().eq('id', required(fd, 'id')).select('id');
		check(res);
		if (!res.data?.length) throw new FormError('Not deleted: only moderators or the person who added a fact can remove it.');
	}),

	/** A new address (slug); the old one keeps leading here. */
	reslug: async ({ locals, params, request }) => {
		await requireEditor(locals);
		const entity = await entityBySlug(locals.supabase, params.slug);
		const slug = String((await request.formData()).get('slug') ?? '').trim().toLowerCase();
		const { data, error } = await locals.supabase.rpc('reslug_entity', { p_id: entity.id, p_slug: slug });
		if (error) return fail(400, { section: 'danger', error: dbMessage(error) });
		redirect(303, `/e/${data as string}/facts?reslugged=${encodeURIComponent(entity.slug)}#danger`);
	},

	/** Move every link to or from this page onto another, then delete it (one step: all or nothing). */
	mergeRelationsAndDelete: async ({ locals, params, request }) => {
		await requireEditor(locals);
		const entity = await entityBySlug(locals.supabase, params.slug);
		const into = String((await request.formData()).get('into_id') ?? '');
		if (!/^[0-9a-f-]{36}$/i.test(into)) return fail(400, { section: 'danger', error: 'Pick the page to move the links to.' });
		const { data, error } = await locals.supabase.rpc('merge_relations_and_delete', { p_from: entity.id, p_into: into });
		if (error) return fail(400, { section: 'danger', error: dbMessage(error) });
		const { data: target } = await locals.supabase.from('entities').select('slug').eq('id', into).maybeSingle();
		const r = data as { moved: number; already: number; between: number };
		redirect(303, `/e/${target?.slug ?? ''}?merged=${r.moved}&already=${r.already}&from=${encodeURIComponent(entity.name)}`);
	},

	deleteEntity: async ({ locals, params }) => {
		await requireEditor(locals);
		const entity = await entityBySlug(locals.supabase, params.slug);
		const res = await locals.supabase.from('entities').delete().eq('id', entity.id).select('id');
		if (res.error || !res.data?.length)
			return fail(403, { section: 'danger', error: res.error ? dbMessage(res.error) : 'Only moderators or the creator can delete a page.' });
		redirect(303, '/browse');
	}
};
