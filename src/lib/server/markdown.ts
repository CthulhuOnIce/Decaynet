import { Marked, type TokenizerAndRendererExtension, type Tokens } from 'marked';
import sanitizeHtml from 'sanitize-html';
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractCitations } from '$lib/sources';
import { headingIds, normaliseDepths, type TocItem } from '$lib/toc';
import { BANNER_CALL, bannerContent, bannerHtml, type BannerTemplate, type RenderedBanner } from '$lib/banners';

const WIKI_LINK = /\[\[([a-z0-9]+(?:-[a-z0-9]+)*)(?:\|([^\]]+))?\]\]/g;

const escapeHtml = (s: string) =>
	s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** All [[slug]] targets referenced by a body of markdown. */
export function extractWikiLinks(md: string): string[] {
	return [...new Set([...md.matchAll(WIKI_LINK)].map((m) => m[1]))];
}

interface WikiLinkToken extends Tokens.Generic {
	slug: string;
	label: string;
}

interface CiteToken extends Tokens.Generic {
	id: string;
	detail: string;
}

/** How article citations render: footnote numbers and titles for the sources they point at. */
export interface CiteContext {
	number: Record<string, number>;
	title: Record<string, string>;
}

/** Headings are given ids (and listed, for the page's table of contents) down to this depth. */
const TOC_DEPTH = 3;

/** {{template|note}} calls in the article, already rendered (by the call as written) */
type BannerCalls = Map<string, string>;

function makeRenderer(existing: Set<string>, cites: CiteContext = { number: {}, title: {} }, toc: TocItem[] = [], banners: BannerCalls | null = null) {
	const idFor = headingIds();
	// {{stub}} on a line of its own: that banner, here
	const banner: TokenizerAndRendererExtension = {
		name: 'banner',
		level: 'block',
		start: (src) => {
			const m = /(^|\n)\{\{/.exec(src);
			return m ? m.index + m[1].length : undefined;
		},
		tokenizer(src) {
			const m = /^\{\{([a-z0-9]+(?:-[a-z0-9]+)*)(?:\|([^}\n]*))?\}\}[ \t]*(?:\n+|$)/.exec(src);
			if (m && banners) return { type: 'banner', raw: m[0], call: m[0].trim() } as Tokens.Generic;
		},
		renderer(token) {
			const html = banners?.get((token as Tokens.Generic).call as string);
			return html ?? `<p class="mbox-missing">${escapeHtml((token as Tokens.Generic).call as string)}: there's no banner called that.</p>`;
		}
	};
	// [cite:<source id>] or [cite:<source id>|p. 42] → a footnote reference like [3]
	const cite: TokenizerAndRendererExtension = {
		name: 'cite',
		level: 'inline',
		start: (src) => {
			const i = src.indexOf('[cite:');
			return i < 0 ? undefined : i;
		},
		tokenizer(src) {
			const m = /^\[cite:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\|([^\]\n]*))?\]/i.exec(src);
			if (m) return { type: 'cite', raw: m[0], id: m[1].toLowerCase(), detail: (m[2] ?? '').trim() } as CiteToken;
		},
		renderer(token) {
			const t = token as CiteToken;
			const n = cites.number[t.id];
			const title = cites.title[t.id];
			if (!n || !title) return `<sup class="cite missing" title="Source not found">[?]</sup>`;
			const tip = escapeHtml(t.detail ? `${title}, ${t.detail}` : title);
			return `<sup class="cite"><a href="#source-${n}" title="${tip}">[${n}]</a></sup>`;
		}
	};

	const wikiLink: TokenizerAndRendererExtension = {
		name: 'wikilink',
		level: 'inline',
		start: (src) => src.indexOf('[['),
		tokenizer(src) {
			const m = /^\[\[([a-z0-9]+(?:-[a-z0-9]+)*)(?:\|([^\]]+))?\]\]/.exec(src);
			if (m) return { type: 'wikilink', raw: m[0], slug: m[1], label: m[2] ?? m[1] } as WikiLinkToken;
		},
		renderer(token) {
			const t = token as WikiLinkToken;
			const missing = !existing.has(t.slug);
			// Red links point at the create form, like on any good wiki
			const href = missing ? `/new?slug=${t.slug}` : `/e/${t.slug}`;
			return `<a class="wikilink${missing ? ' redlink' : ''}" href="${href}">${escapeHtml(t.label)}</a>`;
		}
	};
	return new Marked({
		gfm: true,
		breaks: false,
		extensions: [wikiLink, cite, banner],
		renderer: {
			// every heading gets an id to link to; the top ones are listed in the table of contents
			heading({ tokens, depth }) {
				const inner = this.parser.parseInline(tokens);
				// the heading's words, without links, footnote numbers or tags
				const text = inner
					.replace(/<sup class="cite[^>]*>.*?<\/sup>/g, '')
					.replace(/<[^>]+>/g, '')
					.replace(/&amp;/g, '&')
					.replace(/&lt;/g, '<')
					.replace(/&gt;/g, '>')
					.replace(/&quot;/g, '"')
					.replace(/&#39;/g, "'")
					.trim();
				const id = idFor(text);
				if (depth <= TOC_DEPTH && text) toc.push({ id, text, depth });
				return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
			}
		}
	});
}

const SANITIZE: sanitizeHtml.IOptions = {
	allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'figure', 'figcaption', 'del', 'ins', 'sup', 'sub']),
	allowedAttributes: {
		a: ['href', 'class', 'title'],
		sup: ['class', 'title'],
		img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
		div: ['class', 'role', 'aria-label', 'aria-hidden'],
		p: ['class'],
		'*': ['id']
	},
	// only the banners' own classes
	allowedClasses: { div: ['mbox', 'mbox-*'], p: ['mbox-*'] },
	allowedSchemes: ['http', 'https', 'mailto']
};

/**
 * Render article markdown to safe HTML, marking links to missing pages as red
 * links. Citations are numbered by `numbering` (the page's footnote list) when
 * given, otherwise in order of first appearance (editor preview).
 */
export async function renderArticle(supabase: SupabaseClient, md: string, numbering?: Record<string, number>, ctx: ArticleContext = {}): Promise<string> {
	return (await renderArticleWithToc(supabase, md, numbering, ctx)).html;
}

/** What an article is rendered for: the page it's on (for {{page}} in banners) */
export interface ArticleContext {
	page?: string;
	/** a banner's own text: {{…}} calls in it aren't expanded (no banners inside banners) */
	nested?: boolean;
}

/** One line of markdown as inline HTML (a banner's title). */
async function renderInline(supabase: SupabaseClient, md: string): Promise<string> {
	if (!md.trim()) return '';
	const html = await renderArticle(supabase, md, undefined, { nested: true });
	return html.replace(/^\s*<p>([\s\S]*?)<\/p>\s*$/, '$1');
}

/** Banners' titles and bodies rendered (sanitised, with wiki links), ready for bannerHtml. */
export async function renderBanners(
	supabase: SupabaseClient,
	items: { id: string; content: ReturnType<typeof bannerContent> }[]
): Promise<RenderedBanner[]> {
	return Promise.all(
		items.map(async ({ id, content: { title, body, ...rest } }) => ({
			id,
			...rest,
			titleHtml: await renderInline(supabase, title),
			bodyHtml: body.trim() ? await renderArticle(supabase, body, undefined, { nested: true }) : ''
		}))
	);
}

/** The {{template|note}} calls in an article, each rendered as its banner. */
async function bannerCalls(supabase: SupabaseClient, md: string, page: string | undefined): Promise<BannerCalls | null> {
	const calls = [...md.matchAll(BANNER_CALL)];
	if (!calls.length) return null;
	const ids = [...new Set(calls.map((m) => m[1]))];
	const { data } = await supabase.from('banner_templates').select('*').in('id', ids);
	const byId = new Map(((data ?? []) as BannerTemplate[]).map((t) => [t.id, t]));
	const out: BannerCalls = new Map();
	const found = calls.filter((m) => byId.has(m[1]));
	const rendered = await renderBanners(
		supabase,
		found.map((m, i) => ({ id: String(i), content: bannerContent({ note: m[2] ?? null }, byId.get(m[1]), page ?? 'this page') }))
	);
	found.forEach((m, i) => out.set(m[0].trim(), bannerHtml(rendered[i])));
	return out;
}

/** renderArticle, and the article's headings (for a table of contents). */
export async function renderArticleWithToc(
	supabase: SupabaseClient,
	md: string,
	numbering?: Record<string, number>,
	ctx: ArticleContext = {}
): Promise<{ html: string; toc: TocItem[] }> {
	const slugs = extractWikiLinks(md);
	const citeIds = extractCitations(md);
	const [pages, cited, banners] = await Promise.all([
		slugs.length ? supabase.from('entities').select('slug').in('slug', slugs) : Promise.resolve({ data: [] }),
		citeIds.length ? supabase.from('sources').select('id, title').in('id', citeIds) : Promise.resolve({ data: [] }),
		ctx.nested ? Promise.resolve(null) : bannerCalls(supabase, md, ctx.page)
	]);
	const existing = new Set((pages.data ?? []).map((r) => r.slug as string));
	const title = Object.fromEntries(((cited.data ?? []) as { id: string; title: string }[]).map((s) => [s.id, s.title]));
	const number = numbering ?? Object.fromEntries(citeIds.filter((id) => title[id]).map((id, i) => [id, i + 1]));
	const toc: TocItem[] = [];
	const html = await makeRenderer(existing, { number, title }, toc, banners).parse(md);
	return { html: sanitizeHtml(html, SANITIZE), toc: normaliseDepths(toc) };
}
