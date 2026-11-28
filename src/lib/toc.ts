/** A page's table of contents: the article's headings and the page's own sections. */
import { slugifyClient } from './slug';

export interface TocItem {
	/** the heading's id, to link to */
	id: string;
	text: string;
	/** 1 = top level; deeper headings nest under it */
	depth: number;
}

/** Ids the page uses for its own sections, so an article heading called "Timeline" doesn't take one. */
export const PAGE_SECTION_IDS = ['contents', 'spaces', 'timeline', 'connections', 'media', 'sources', 'main'];

/**
 * Gives headings unique ids: "History", "History" → history, history-2. An id is never empty, never
 * starts with a digit (so it works as a CSS selector), and never takes one of `reserved`.
 */
export function headingIds(reserved: string[] = PAGE_SECTION_IDS) {
	const used = new Set(reserved);
	return (text: string) => {
		let base = slugifyClient(text) || 'section';
		if (/^\d/.test(base)) base = `s-${base}`;
		let id = base;
		for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
		used.add(id);
		return id;
	};
}

/** Headings as written (# … ####) brought to depth 1 for the shallowest, so an article that starts at ## isn't all indented. */
export function normaliseDepths(items: TocItem[]): TocItem[] {
	if (!items.length) return items;
	const min = Math.min(...items.map((i) => i.depth));
	return items.map((i) => ({ ...i, depth: i.depth - min + 1 }));
}
