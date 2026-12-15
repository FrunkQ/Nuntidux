import { z } from 'zod';

export const SeatId = z.string().min(1);
/** CSS colour string, for example '#e03c31'. */
export const Colour = z.string().min(1);
/** Who may see something: public = anyone; gm = GM-role clients only; seat = that seat's own device only. */
export const AudienceSchema = z.enum(['public', 'gm', 'seat']);
export type Audience = z.infer<typeof AudienceSchema>;
