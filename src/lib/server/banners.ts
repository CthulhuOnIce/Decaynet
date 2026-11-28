import type { SupabaseClient } from '@supabase/supabase-js';
import { bannerContent, type BannerTemplate, type PageBanner, type RenderedBanner } from '$lib/banners';
import { renderBanners } from './markdown';

type Row = PageBanner & { banner_templates: BannerTemplate | null };

/** A page's banners, in order, ready to show (none before migration 0055). */
export async function pageBanners(sb: SupabaseClient, entityId: string, pageName: string): Promise<{ rows: Row[]; rendered: RenderedBanner[] }> {
	const { data, error } = await sb
		.from('page_banners')
		.select('*, banner_templates(*)')
		.eq('entity_id', entityId)
		.order('sort')
		.order('created_at');
	if (error) return { rows: [], rendered: [] };
	const rows = (data ?? []) as Row[];
	const rendered = await renderBanners(
		sb,
		rows.map((r) => ({ id: r.id, content: bannerContent(r, r.banner_templates, pageName) }))
	);
	return { rows, rendered };
}

/** The template library, in order (none before migration 0055). */
export async function bannerTemplates(sb: SupabaseClient): Promise<BannerTemplate[]> {
	const { data, error } = await sb.from('banner_templates').select('*').order('sort').order('label');
	return error ? [] : ((data ?? []) as BannerTemplate[]);
}
