/**
 * Ways to export a page, listed in its Export menu. To add one, add an entry
 * here and the route (or endpoint) its href points at.
 */
export interface ExportFormat {
	id: string;
	label: string;
	/** one line under the label in the menu */
	description: string;
	href: (slug: string) => string;
	/** open in a new tab (a page to print) rather than download */
	newTab?: boolean;
	/** only for these kinds of page (default: all) */
	kinds?: string[];
	/** the page's year doesn't matter to it (a data file has every year) */
	timeless?: boolean;
	/** a file to save, not a page to open */
	download?: boolean;
}

export const EXPORTS: ExportFormat[] = [
	{
		id: 'print',
		label: 'Printable page',
		description: 'Article, facts, timeline, shapes and sources on paper, or saved as a PDF',
		href: (slug) => `/e/${slug}/print`,
		newTab: true
	},
	{
		id: 'bundle',
		label: 'Page bundle (JSON)',
		description: 'Everything on the page, every year, as JSON that imports back in (Import › Pages)',
		href: (slug) => `/api/bundle?slug=${encodeURIComponent(slug)}`,
		timeless: true,
		download: true
	},
	{
		id: 'facts-csv',
		label: 'Facts (CSV)',
		description: 'One row a fact (names, conditions, links, shapes…) with its dates and source, for a spreadsheet',
		href: (slug) => `/api/bundle?slug=${encodeURIComponent(slug)}&format=facts.csv`,
		timeless: true,
		download: true
	}
];

export const exportsFor = (kind: string) => EXPORTS.filter((x) => !x.kinds || x.kinds.includes(kind));
