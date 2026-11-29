import { loadTags, loadVocabulary } from '$lib/server/db';
import { bannerTemplates } from '$lib/server/banners';
import { librarySources } from '$lib/server/sources';
import { buildChoices, buildFields, type Choices, type QField } from '$lib/query';
import type { TagRow, Vocabulary } from '$lib/types';

export interface QueryContext {
	fields: QField[];
	choices: Choices;
	tags: TagRow[];
}

/** What a query can name on this site: its fields, and the values of its choice fields. */
export async function queryContext(
	sb: App.Locals['supabase'],
	have: { vocab?: Vocabulary; tags?: TagRow[]; banners?: { id: string; label: string }[]; sources?: { id: string; title: string }[] } = {}
): Promise<QueryContext> {
	const [vocab, tags, banners, sources] = await Promise.all([
		have.vocab ?? loadVocabulary(sb),
		have.tags ?? loadTags(sb),
		have.banners ?? bannerTemplates(sb),
		have.sources ?? librarySources(sb)
	]);
	return {
		fields: buildFields(vocab),
		choices: buildChoices(vocab, { tags, banners, sources: sources.map((s) => ({ id: s.id, title: s.title })) }),
		tags
	};
}
