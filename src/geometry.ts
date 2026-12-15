import { z } from 'zod';

/**
 * Two kinds of table millimetre, never mixed (contract 0.2, R3.1):
 *
 * - edgeMm: a distance along the table edge. Seats, LED overlays, seat.located.
 * - planeMm {x, y}: on the play surface seen from above. Origin is the corner
 *   of the play surface nearest the start of LED run 0; x runs along run 0's
 *   side, y along run 1's side. Cameras, board.pose, pointer.move, project.*.
 */
export const PlanePointSchema = z.object({ x: z.number(), y: z.number() });
export type PlanePoint = z.infer<typeof PlanePointSchema>;

export const PlaneRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type PlaneRect = z.infer<typeof PlaneRectSchema>;

export const PlanePolygonSchema = z.array(PlanePointSchema).min(3);
export type PlanePolygon = z.infer<typeof PlanePolygonSchema>;

/** Row-major 3x3 homography. Maps (x, y, 1) to (x', y', w'). */
export const HomographySchema = z.tuple([
  z.number(), z.number(), z.number(),
  z.number(), z.number(), z.number(),
  z.number(), z.number(), z.number(),
]);
export type Homography = z.infer<typeof HomographySchema>;

export const IDENTITY: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function applyHomography(h: Homography, p: PlanePoint): PlanePoint {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

/**
 * Data form of `edgeToPlane`: the perimeter as straight pieces. Each piece maps
 * edge distance [fromMm, toMm) linearly onto the plane segment from -> to.
 */
export const EdgePieceSchema = z.object({
  fromMm: z.number(),
  toMm: z.number(),
  from: PlanePointSchema,
  to: PlanePointSchema,
});
export type EdgePiece = z.infer<typeof EdgePieceSchema>;

export function edgeToPlane(pieces: readonly EdgePiece[], perimeterMm: number, edgeMm: number): PlanePoint | null {
  const mm = ((edgeMm % perimeterMm) + perimeterMm) % perimeterMm;
  for (const p of pieces) {
    if (mm >= p.fromMm && mm < p.toMm) {
      const t = (mm - p.fromMm) / (p.toMm - p.fromMm);
      return { x: p.from.x + (p.to.x - p.from.x) * t, y: p.from.y + (p.to.y - p.from.y) * t };
    }
  }
  return null;
}

/** Ray-casting point-in-polygon, for camera coverage and highlight hit tests. */
export function polygonContains(poly: readonly PlanePoint[], p: PlanePoint): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function rectToPolygon(r: PlaneRect): PlanePolygon {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
}
