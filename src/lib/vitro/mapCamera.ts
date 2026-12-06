// Vitro's camera on a MapLibre map: the map seen from exactly where the photo was taken.
// MapLibre's pitch is 0 looking straight down and 90 at the horizon; ours is 0 at the horizon and
// negative looking down. Its field of view is vertical, as ours is.
import type { Map as MapLibre } from 'maplibre-gl';
import type { VitroCamera } from './camera';

/** Let the map look anywhere a photo can (up to straight up) and stand at any height. */
export function freeTheCamera(map: MapLibre) {
	map.setMaxPitch(179);
	map.setMaxZoom(24);
	map.setCenterClampedToGround(false);
}

/** Put the map's camera where the photo's was. */
export function applyCamera(map: MapLibre, c: VitroCamera) {
	if (Math.abs(map.getVerticalFieldOfView() - c.fov) > 1e-3) map.setVerticalFieldOfView(c.fov);
	const pitch = Math.max(0.5, Math.min(179, 90 + c.pitch));
	const o = map.calculateCameraOptionsFromCameraLngLatAltRotation([c.lon, c.lat], Math.max(0.3, c.height), c.heading, pitch, c.roll);
	map.jumpTo(o);
}
