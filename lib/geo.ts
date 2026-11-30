/** Rough envelope of the five boroughs, used to reject reports from elsewhere. */
export const NYC_BBOX = { west: -74.27, south: 40.48, east: -73.68, north: 40.93 } as const;
export const NYC_CENTER: [number, number] = [-73.95, 40.72];

export function inNyc(lng: number, lat: number): boolean {
  return lng >= NYC_BBOX.west && lng <= NYC_BBOX.east && lat >= NYC_BBOX.south && lat <= NYC_BBOX.north;
}

export function parseBbox(s: string | null): [number, number, number, number] | null {
  if (!s) return null;
  const p = s.split(",").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isFinite(n))) return null;
  const [w, so, e, n] = p;
  if (w >= e || so >= n) return null;
  return [w, so, e, n];
}
