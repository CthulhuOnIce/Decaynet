/**
 * What the selection's bulk form holds. It lives as long as the workbench page (not the panel, which
 * comes and goes with the selection), so the year, source and note carry over to the next batch from
 * the same aerial.
 */

export type BulkMode = 'gone' | 'condition' | 'standing' | 'name';

export type BulkResult = {
	action: 'gone' | 'condition' | 'standing' | 'name' | 'notyet';
	at: string;
	status?: string;
	name?: string;
	starts?: string;
	done: number;
	skipped: { id: string; name: string; slug: string; reason: string }[];
	cited?: number;
};

export class BulkForm {
	/** the source the selection's changes are cited to (kept for the next batch from the same aerial) */
	source = $state('');
	detail = $state('');
	result = $state<BulkResult | null>(null);
	/** what the selection gets: gone by a year, a condition from a year, still standing in a year, or a name from a year */
	mode = $state<BulkMode>('gone');
	name = $state('');
	/** "Gone by": demolished (it was there, now gone), or not there yet (built after this map) */
	goneKind = $state<'demolished' | 'notyet'>('demolished');
	condition = $state('abandoned');
	busy = $state(false);
	/** typed in the year and note boxes (null: the default from the scan's year) */
	yearInput = $state<string | null>(null);
	noteInput = $state<string | null>(null);

	notYet = $derived(this.mode === 'gone' && this.goneKind === 'notyet');
}
