/** Why the referee closes a socket. In a file of its own, so that a room does not load the referee for it. */
export const CLOSE = { bad: 4400, twin: 4401, none: 4404, full: 4409, old: 4410, taken: 4411, empty: 4412, limit: 4429 } as const;
