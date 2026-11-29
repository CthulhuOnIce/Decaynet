import { getContext, setContext } from 'svelte';
import type { Choices, QField } from '$lib/query';

/** What every row of a query builder needs: the fields, the choices, and names of pages it names. */
export interface BuilderContext {
	fields: QField[];
	choices: Choices;
	/** page slug → name (filled in as pages are picked) */
	names: Record<string, string>;
	/** what "then" means here: "1950", or "the year searched" */
	thenLabel: string;
	/** a simpler form: no NOT, no brackets */
	simple: boolean;
}

const KEY = Symbol('query-builder');
export const setBuilder = (cx: BuilderContext) => setContext(KEY, cx);
export const builder = () => getContext<BuilderContext>(KEY);
