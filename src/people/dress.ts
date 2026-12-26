/** From a description to the parts somebody is made of. */
import { cut, join, limb, melt, type Shape } from './clay.ts';
import type { Body } from './body.ts';
import { dye, HAIR_COLOR, SKIN, type Looks } from './looks.ts';
import { BEARDS, BOTTOMS, EXTRAS, GLASSES, HAIR, HATS, SHOES, TOPS, type Cover, type Make, type Part, type Worn } from './wardrobe.ts';

/** Everything they are made of. */
export function dressed(looks: Looks, body: Body): { parts: Part[]; covers: Cover[]; skin: string } {
  const skin = looks.skin ?? SKIN;
  const { f, b } = body;
  const hat = looks.hat && HATS[looks.hat.kind](body, dye(looks.hat));
  const color = looks.hair?.color ?? HAIR_COLOR;
  // Hair stops at the edge of a hat.
  const tucked = (p: Part): Part => (hat && p.stuff === 'hair' ? { ...p, shape: cut(p.shape, hat.room, 0.006) } : p);
  const hair = looks.hair ? HAIR[looks.hair.kind](body, color) : [];
  const top: Worn = (TOPS[looks.top?.kind ?? 'tee'] as Make)(body, dye(looks.top), body.flesh);
  const cloth = top.cloth ?? body.flesh;
  const worn: Worn[] = [
    top,
    (BOTTOMS[looks.bottom?.kind ?? 'shorts'] as Make)(body, dye(looks.bottom), cloth),
    (SHOES[looks.shoes?.kind ?? 'trainers'] as Make)(body, dye(looks.shoes), cloth),
    ...(looks.extras ?? []).map((e) => (EXTRAS[e.kind] as Make)(body, dye(e), cloth)),
  ];
  const neck: Shape = limb([0, f.neck - 0.05, 0], [0, f.head - b.head[7], 0.004], b.neck * 0.98);
  return {
    skin,
    parts: [
      { color: 'skin', stuff: 'skin', on: 'head', fine: 0.9, layer: 0, shape: melt(0.024, body.skull, body.ears) },
      { color: 'skin', stuff: 'skin', fine: 0.72, layer: 0, shape: join(melt(0.03, body.flesh, neck)) },
      { color: 'skin', stuff: 'skin', on: 'legs', layer: 0, shape: body.legs },
      ...worn.flatMap((w) => w.parts).filter((p) => !p.belt || top.belt),
      ...hair.map(tucked),
      ...(looks.beard ? BEARDS[looks.beard](body, color) : []),
      ...[...(looks.glasses ? GLASSES[looks.glasses.kind](body, dye(looks.glasses)) : []), ...(hat?.parts ?? [])].map((p) => ({ ...p, thin: true })),
    ],
    covers: worn.flatMap((w) => w.covers ?? []),
  };
}
