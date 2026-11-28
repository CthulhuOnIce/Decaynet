/**
 * Banners: message boxes at the top of a page ("This page is a stub."), from a reusable template
 * or written for one page. See migration 0055. The HTML here is the same wherever a banner shows:
 * above a page, or where an article says {{stub}}.
 */

export const BANNER_TONES = [
	{ id: 'notice', label: 'Notice (blue)' },
	{ id: 'content', label: 'Content (orange)' },
	{ id: 'style', label: 'Style (yellow)' },
	{ id: 'warning', label: 'Warning (red)' },
	{ id: 'success', label: 'Good (green)' },
	{ id: 'info', label: 'Info (grey)' },
	{ id: 'history', label: 'History (purple)' }
] as const;
export type BannerTone = (typeof BANNER_TONES)[number]['id'];
export const isTone = (s: unknown): s is BannerTone => BANNER_TONES.some((t) => t.id === s);

export interface BannerLink {
	label: string;
	href: string;
}

export interface BannerTemplate {
	id: string;
	label: string;
	description: string | null;
	tone: BannerTone;
	icon: string | null;
	title: string | null;
	body: string;
	links_title: string | null;
	links: BannerLink[];
	sort: number;
}

/** A banner on one page: a template (and what it changes about it), or the page's own. */
export interface PageBanner {
	id: string;
	entity_id: string;
	template_id: string | null;
	tone: BannerTone | null;
	icon: string | null;
	title: string | null;
	body: string | null;
	note: string | null;
	links_title: string | null;
	links: BannerLink[] | null;
	sort: number;
	created_at: string;
}

/** What's shown: the page's own words over the template's, with the placeholders filled in. */
export interface BannerContent {
	template_id: string | null;
	label: string;
	tone: BannerTone;
	icon: string | null;
	title: string;
	body: string;
	links_title: string | null;
	links: BannerLink[];
}

/** Ready to show: the title and body as HTML (rendered and sanitised on the server). */
export interface RenderedBanner extends Omit<BannerContent, 'title' | 'body'> {
	id: string;
	titleHtml: string;
	bodyHtml: string;
}

/** {{page}}, {{since}} and {{note}} filled in. A note with nowhere to go goes on a line of its own. */
export function fillBanner(text: string, ctx: { page?: string; note?: string | null; since?: string | null }, allowLoose = true): string {
	const note = ctx.note?.trim();
	let out = text
		.replace(/\{\{\s*page\s*\}\}/g, ctx.page ?? 'this page')
		.replace(/\{\{\s*since\s*\}\}/g, ctx.since ? new Date(ctx.since).toLocaleDateString('en', { month: 'long', year: 'numeric' }) : '');
	if (/\{\{\s*note\s*\}\}/.test(out)) out = out.replace(/\{\{\s*note\s*\}\}/g, note ? ` (${note})` : '');
	else if (note && allowLoose) out = `${out}\n\n*${note}*`;
	return out;
}

/** The page's banner over its template. */
export function bannerContent(b: Partial<PageBanner>, t: BannerTemplate | null | undefined, page: string): BannerContent {
	const ctx = { page, note: b.note, since: b.created_at };
	return {
		template_id: t?.id ?? null,
		label: t?.label ?? 'Notice',
		tone: (b.tone ?? t?.tone ?? 'notice') as BannerTone,
		icon: b.icon ?? t?.icon ?? null,
		title: fillBanner(b.title ?? t?.title ?? '', { ...ctx, note: null }, false),
		body: fillBanner(b.body ?? t?.body ?? '', ctx),
		links_title: b.links_title ?? t?.links_title ?? null,
		links: (b.links ?? t?.links ?? []).filter((l) => l && l.label && l.href)
	};
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A link in the side box: a path, a web address, an #anchor, or a page's slug. */
export function bannerHref(href: string): string | null {
	const h = href.trim();
	if (/^(https?:\/\/|\/|#)/.test(h)) return h;
	if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(h)) return `/e/${h}`;
	return null;
}

/** A banner as HTML (titleHtml and bodyHtml must already be safe). */
export function bannerHtml(b: Pick<RenderedBanner, 'tone' | 'icon' | 'label' | 'titleHtml' | 'bodyHtml' | 'links_title' | 'links'>): string {
	const links = b.links.map((l) => ({ label: l.label, href: bannerHref(l.href) })).filter((l) => l.href);
	return (
		`<div class="mbox mbox-${esc(b.tone)}" role="note" aria-label="${esc(b.label)}">` +
		`<div class="mbox-icon" aria-hidden="true">${b.icon ? esc(b.icon) : ''}</div>` +
		`<div class="mbox-text">${b.titleHtml ? `<p class="mbox-title">${b.titleHtml}</p>` : ''}${b.bodyHtml}</div>` +
		(links.length
			? `<div class="mbox-links">${b.links_title ? `<p class="mbox-links-title">${esc(b.links_title)}</p>` : ''}<ul>${links
					.map((l) => `<li><a href="${esc(l.href!)}">${esc(l.label)}</a></li>`)
					.join('')}</ul></div>`
			: '') +
		`</div>`
	);
}

/** {{stub}} or {{unsourced|the 1950s}} on a line of its own, in an article */
export const BANNER_CALL = /^\{\{([a-z0-9]+(?:-[a-z0-9]+)*)(?:\|([^}\n]*))?\}\}[ \t]*$/gm;

/** The side box's links typed one a line, "Label | /path or slug or https://…". */
export function parseBannerLinks(text: string | null | undefined): BannerLink[] {
	return (text ?? '')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => {
			const [label, ...rest] = l.split('|');
			const href = rest.join('|').trim() || label.trim();
			return { label: label.trim(), href };
		})
		.filter((l) => l.label && bannerHref(l.href));
}
export const bannerLinksText = (links: BannerLink[] | null | undefined) => (links ?? []).map((l) => `${l.label} | ${l.href}`).join('\n');
