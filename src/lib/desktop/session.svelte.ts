// The map's state: what the menus, the windows, the address and the workbench all read and change.
// One is made for each visit to the map page (also on the server, so nothing here may be shared).
import type { Map as MLMap } from 'maplibre-gl';
import { hasConfiguredView, type ColorBy } from '$lib/map/style';
import type { BaseChoice } from '$lib/map/baselayers';
import { readLook, readView, writeMapLink, type MapLook, type MapView, type StreetsMode } from '$lib/mapLink';
import { yearToDate } from '$lib/time';
import type { EntitySnapshot, SiteSettings } from '$lib/types';
import { desk } from './desk.svelte';
import { groupOf, type ToolId, type WindowId } from './windows';

export type Moment = { id: string; slug: string; kind: string; name: string; subtype: string; color?: string; from: string; from_precision: string; years_away?: number };

/** The map itself, once it's drawn. */
export interface MapHandle {
	map: MLMap;
	maplibre: typeof import('maplibre-gl');
	/** the shapes on it, as shown */
	shown: () => GeoJSON.FeatureCollection;
	/** fetch them again: something was saved */
	reload: () => void;
	flyTo: (lon: number, lat: number, zoom?: number) => void;
}

/** where a link asks the workbench to open: /workbench?tool=vitro&media=… */
export const WORKBENCH_PARAMS = ['tool', 'media', 'layer'];

export class MapSession {
	year = $state(0);
	readonly minYear: number;
	readonly maxYear: number;
	readonly settings: SiteSettings;
	readonly siteStreets: StreetsMode;

	// ---- the look
	base = $state<BaseChoice>({ streets: true, aerial: null, opacity: 1 });
	streets = $state<StreetsMode>('fade');
	threeD = $state(true);
	colorBy = $state<ColorBy>('condition');
	hiddenKinds = $state<string[]>([]);
	/** '' is districts with no type */
	hiddenDistrictTypes = $state<string[]>([]);
	ghosts = $state(true);
	moments = $state(true);
	tag = $state('');
	/** every shape off, for a clear look at the base layer (H); not in the address */
	showShapes = $state(true);

	// ---- where
	view = $state<MapView | undefined>();
	pin = $state<[number, number] | null>(null);
	selected = $state<string | null>(null);
	snap = $state<EntitySnapshot | null>(null);
	snapLoading = $state(false);
	/** the events and photos near this year */
	nearby = $state<Moment[]>([]);
	busy = $state(false);
	/** a placed photo open in the model (?vitro=<media page>) */
	vitro = $state<string | null>(null);

	// ---- working on it
	handle = $state.raw<MapHandle | null>(null);
	tool = $state<ToolId>('pan');
	/** an editor has used the workbench: it's loaded, and stays */
	workbench = $state(false);
	/** what a link asked it to open */
	asked = $state<{ media: string | null; layer: string | null }>({ media: null, layer: null });
	/** laid flat while something is drawn or lined up; 3D comes back after */
	flat = $state(false);
	/** a phone aligning a scan: the whole screen's for that */
	focused = $state(false);
	/** what the scan (above) and the bar (below) take from the map then, in pixels */
	inset = $state({ top: 0, bottom: 0 });
	/** the workbench is using the slider's arrow keys (nudging a selection) */
	arrows = $state(false);
	/** the workbench wants this click on the map */
	claims: ((e: MouseEvent) => boolean) | null = null;

	constructor(o: { settings: SiteSettings; minYear: number; maxYear: number; year: number; params: URLSearchParams; look: MapLook }) {
		this.settings = o.settings;
		this.minYear = o.minYear;
		this.maxYear = o.maxYear;
		this.siteStreets = o.settings.basemap_mode;
		this.year = this.clampYear(o.year);
		this.setLook(o.look);
		this.tag = o.params.get('tag') ?? '';
		this.selected = o.params.get('sel');
		this.vitro = o.params.get('vitro');
	}

	clampYear = (y: number) => Math.max(this.minYear, Math.min(this.maxYear, y));
	setLook(l: MapLook) {
		this.base = { streets: true, aerial: l.aerial, opacity: l.opacity };
		this.streets = l.streets;
		this.threeD = l.threeD;
		this.colorBy = l.colorBy;
		this.hiddenKinds = l.hiddenKinds;
		this.hiddenDistrictTypes = l.hiddenDistrictTypes;
		this.ghosts = l.ghosts;
		this.moments = l.moments;
	}
	/** This map's address, as a query. */
	link(from?: URLSearchParams): string {
		return writeMapLink(
			{
				year: this.year,
				view: this.view,
				selected: this.selected,
				tag: this.tag,
				aerial: this.base.aerial,
				opacity: this.base.opacity,
				streets: this.streets,
				threeD: this.threeD,
				colorBy: this.colorBy,
				hiddenKinds: this.hiddenKinds,
				hiddenDistrictTypes: this.hiddenDistrictTypes,
				ghosts: this.ghosts,
				moments: this.moments
			},
			this.siteStreets,
			from
		);
	}

	toggleKind(id: string, on: boolean) {
		this.hiddenKinds = on ? this.hiddenKinds.filter((k) => k !== id) : [...this.hiddenKinds, id];
	}
	/** the 3D button: while it's laid flat for drawing, on means now */
	toggle3D() {
		if (this.flat) {
			this.flat = false;
			this.threeD = true;
		} else this.threeD = !this.threeD;
	}

	/** Open a place, and go to it. */
	pick(id: string, fly = true) {
		this.selected = id;
		desk.open('place');
		if (fly) void this.focusOn(id);
	}
	async focusOn(id: string) {
		try {
			const res = await fetch(`/api/entity/${id}?at=${yearToDate(this.year)}`);
			if (!res.ok) return;
			const s = (await res.json()) as EntitySnapshot | null;
			if (s?.location) this.handle?.flyTo(s.location.coordinates[0], s.location.coordinates[1], 15.5);
		} catch {
			/* its window still opens even if the map can't centre on it */
		}
	}
	dropPin(lon: number, lat: number) {
		this.selected = null;
		this.pin = [lon, lat];
		this.handle?.flyTo(lon, lat, 17.5);
	}
	/** the middle of the map as the site is set up, if it is */
	get home() {
		const s = this.settings;
		return hasConfiguredView(s) ? { lat: s.map_center_lat, lon: s.map_center_lon } : null;
	}

	/** A link to the map, followed while it's open: the map moves instead of the page loading. */
	follow(params: URLSearchParams) {
		const y = Number(params.get('y'));
		if (y) this.year = this.clampYear(y);
		if (params.has('tag')) this.tag = params.get('tag')!;
		if (params.has('base')) this.setLook(readLook(params, this.siteStreets));
		const v = readView(params);
		if (v) {
			this.pin = params.get('pin') ? v.center : null;
			this.handle?.map.flyTo({ center: v.center, zoom: v.zoom, ...(v.pitch !== undefined ? { pitch: v.pitch, bearing: v.bearing } : {}) });
		}
		const sel = params.get('sel');
		if (sel) this.pick(sel, !v);
		if (params.has('vitro')) this.vitro = params.get('vitro');
		if (WORKBENCH_PARAMS.some((p) => params.has(p))) this.startWorkbench(params);
	}

	// ---- the workbench
	/** Open one of its windows (and load it, the first time). */
	work(id: WindowId) {
		this.workbench = true;
		desk.open(id);
	}
	use(tool: ToolId) {
		if (tool !== 'pan') this.workbench = true;
		this.tool = tool;
		if (groupOf(tool) === 'draw') this.flat = true;
	}
	/** /workbench and its links: ?tool=trace, import or vitro (&media=…), ?layer=… */
	startWorkbench(params: URLSearchParams) {
		const tool = params.get('tool');
		this.asked = { media: params.get('media'), layer: params.get('layer') };
		if (tool === 'trace') {
			this.use('polygon');
			this.work('wb-new');
		} else if (tool === 'select') this.use('select');
		else if (tool === 'import') this.work('wb-import');
		else if (tool === 'vitro') this.work('wb-vitro');
		else this.work(tool && `wb-${tool}` in WB ? (`wb-${tool}` as WindowId) : 'wb-sheets');
	}
}

/** the windows ?tool= can name (the Workbench menu's links, on other pages) */
const WB = { 'wb-sheets': 1, 'wb-align': 1, 'wb-cut': 1, 'wb-order': 1, 'wb-layer-new': 1, 'wb-layer-add': 1, 'wb-new': 1, 'wb-existing': 1, 'wb-export': 1, 'wb-select': 1 };
