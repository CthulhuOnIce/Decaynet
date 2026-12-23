// A page inside one of the map's windows, talking to the map around it. Both are this site, but a
// frame is its own world: they pass each other short messages.
//   page → map   { decaynet: 'page', url, title }   where the window is now
//                { decaynet: 'dirty' }              something typed and not saved
//                { decaynet: 'go', url }            for the map (/?sel=…) or for a full page (/login)
//   map → page   { decaynet: 'open', url }          go there
import { browser } from '$app/environment';

export type FrameMessage = { decaynet: 'page'; url: string; title: string } | { decaynet: 'dirty' } | { decaynet: 'go'; url: string } | { decaynet: 'open'; url: string };

/** what the map names its windows' frames: how a page knows it's in one (the Doctor frames the map itself) */
export const FRAME_NAME = 'decaynet-window';

/** This page is in one of the map's windows. */
export const inWindow = (): boolean => browser && window.parent !== window && window.name.startsWith(FRAME_NAME);

export const tellMap = (m: FrameMessage) => window.parent.postMessage(m, location.origin);

export function readMessage(e: MessageEvent): FrameMessage | null {
	const d = e.data as FrameMessage | null;
	return e.origin === location.origin && d && typeof d === 'object' && typeof d.decaynet === 'string' ? d : null;
}
