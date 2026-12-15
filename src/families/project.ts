import { z } from 'zod';
import { PlanePointSchema, PlanePolygonSchema, PlaneRectSchema } from '../geometry.js';
import { defs } from './define.js';

/**
 * Guide commands to screens, in plane mm. Without `screenId` a command goes to
 * every screen with a table surface; Ludidux never needs to know how many
 * projectors there are, or whether there are any.
 */
const target = { layer: z.string().min(1), screenId: z.string().optional() };

export const RegionSchema = z.discriminatedUnion('shape', [
  z.object({ shape: z.literal('rect'), rect: PlaneRectSchema }),
  z.object({ shape: z.literal('circle'), centre: PlanePointSchema, radiusMm: z.number().positive() }),
  z.object({ shape: z.literal('polygon'), points: PlanePolygonSchema }),
]);

export const project = defs('project', {
  'project.layer': {
    kind: 'command',
    schema: z.object({
      ...target,
      content: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('svg'), svg: z.string() }),
        z.object({ kind: z.literal('image'), imageRef: z.string() }),
      ]),
      placement: PlaneRectSchema,
    }),
  },
  'project.highlight': {
    kind: 'command',
    schema: z.object({
      ...target,
      regions: z.array(RegionSchema).min(1),
      style: z.enum(['pulse', 'outline', 'fill']),
      colour: z.string().optional(),
    }),
  },
  'project.arrow': {
    kind: 'command',
    schema: z.object({ ...target, from: PlanePointSchema, to: PlanePointSchema, style: z.string().optional(), colour: z.string().optional() }),
  },
  'project.clear': { kind: 'command', schema: z.object(target) },
});

export const PROJECT_TYPES = Object.keys(project) as (keyof typeof project)[];
