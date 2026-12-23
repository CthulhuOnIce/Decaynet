import type { ActionData, PageData } from '../../routes/$types';
import type { librarySources } from '$lib/server/sources';

/** What the workbench's windows work from: the map page's data, and the sources they can cite. */
export type BenchData = PageData & { sources: Awaited<ReturnType<typeof librarySources>> };
/** What the last save said. */
export type BenchForm = ActionData;
/** The shape-drawing tools. */
export type DrawMode = 'polygon' | 'line' | 'point';
