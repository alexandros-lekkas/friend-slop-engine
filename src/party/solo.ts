/** The same rules without a network. */
import { HostSession } from './session.ts';
import type { Rules, Session, Who, World } from './types.ts';

/** A game for one. Later the same rules can be played with friends without a change. `world`: go on from a saved one. */
export function solo<W extends World, A, E>(rules: Rules<W, A, E>, who: Partial<Who> = {}, world?: W): Session<W, A, E> {
  return new HostSession(rules, 0, { name: who.name ?? 'You', look: who.look ?? 0, back: world?.players.some((p) => p.id === 0) }, { world });
}
