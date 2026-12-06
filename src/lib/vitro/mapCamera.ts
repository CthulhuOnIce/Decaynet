// Vitro's camera on a MapLibre map: the map seen from exactly where the photo was taken.
// MapLibre's pitch is 0 looking straight down and 90 at the horizon; ours is 0 at the horizon and
// negative looking down. Its field of view is vertical, as ours is.
import type { LngLat, Map as MapLibre } from 'maplibre-gl';
import { cameraAxes, type VitroCamera } from './camera';

const DEG = Math.PI / 180;

/**
 * Let the map look anywhere a photo can (up to straight up) and stand at any height. A flat terrain
 * (one tile of height 0, for every tile) makes MapLibre honour the height of the point it turns about,
 * which it otherwise ignores when drawing, so the camera can stand at eye height and look up.
 */
export function freeTheCamera(map: MapLibre) {
	map.setMaxPitch(179);
	map.setMaxZoom(24);
	map.setCenterClampedToGround(false);
	if (!map.getSource('vitro-flat')) {
		const c = document.createElement('canvas');
		c.width = c.height = 256;
		const ctx = c.getContext('2d')!;
		// Mapbox's terrain-RGB: height = −10000 + (R·65536 + G·256 + B) / 10, so 0 m is (1, 134, 160)
		ctx.fillStyle = 'rgb(1,134,160)';
		ctx.fillRect(0, 0, 256, 256);
		map.addSource('vitro-flat', { type: 'raster-dem', tiles: [c.toDataURL('image/png')], tileSize: 256, encoding: 'mapbox', maxzoom: 10 });
	}
	map.setTerrain({ source: 'vitro-flat', exaggeration: 1 });
}

/**
 * Put the map's camera where the photo's was. The map turns about a centre: it's put on the camera's
 * line of sight, where that meets the ground (or 100 m ahead when it looks up), so the map's near
 * plane stays close; a centre far off (as MapLibre picks when the camera stands at eye height)
 * clips away the street in front of it.
 */
export function applyCamera(map: MapLibre, c: VitroCamera) {
	if (Math.abs(map.getVerticalFieldOfView() - c.fov) > 1e-3) map.setVerticalFieldOfView(c.fov);
	const height = Math.max(0.3, c.height);
	const { forward } = cameraAxes({ heading: c.heading, pitch: Math.max(-89.5, Math.min(89, c.pitch)), roll: 0 });
	const d = forward[2] < -1e-3 ? Math.max(15, Math.min(600, height / -forward[2])) : 100;
	const lat0 = c.lat * DEG;
	const mx = 111320 * Math.cos(lat0);
	const my = 110574;
	const to: [number, number] = [c.lon + (forward[0] * d) / mx, c.lat + (forward[1] * d) / my];
	// (it takes any LngLatLike, though it's typed as a LngLat)
	const ll = (p: [number, number]) => p as unknown as LngLat;
	const o = map.calculateCameraOptionsFromTo(ll([c.lon, c.lat]), height, ll(to), height + forward[2] * d);
	// MapLibre's roll turns the other way
	map.jumpTo({ ...o, roll: -c.roll });
}
