/**
 * Delivery ETA (PRD 6.3).
 *   travel minutes = straight-line km × ROAD_FACTOR ÷ AVERAGE_SPEED_KMH × 60, rounded up
 *   ETA            = prep minutes + travel minutes
 */
export const ROAD_FACTOR = 1.3;
export const AVERAGE_SPEED_KMH = 20;

export interface Point {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function haversineKm(a: Point, b: Point): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function travelMinutes(from: Point, to: Point): number {
  return Math.ceil(((haversineKm(from, to) * ROAD_FACTOR) / AVERAGE_SPEED_KMH) * 60);
}

export function etaMinutes(prepMinutes: number, from: Point, to: Point): number {
  return prepMinutes + travelMinutes(from, to);
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}
