/** The names of everything somebody can wear and of the bodies there are. Lists only, so that a page need not load what makes them. */
export const WARDROBE = {
  build: ['regular', 'strong', 'slight', 'broad', 'tall', 'small', 'stout', 'big'],
  hair: ['none', 'buzz', 'short', 'parted', 'spiky', 'curls', 'afro', 'bob', 'long', 'ponytail', 'bun', 'balding'],
  beard: ['none', 'full', 'moustache', 'goatee'],
  top: ['vest', 'tee', 'shirt', 'jumper', 'hoodie', 'jacket', 'raincoat', 'dress'],
  bottom: ['shorts', 'cargo', 'trousers', 'jeans', 'joggers', 'dungarees', 'skirt'],
  shoes: ['trainers', 'canvas', 'boots', 'walkers', 'sandals', 'barefoot'],
  hat: ['cap', 'backwards', 'beanie', 'straw', 'bucket', 'visor', 'headband', 'helmet'],
  glasses: ['none', 'round', 'square', 'sun', 'up'],
  extras: ['backpack', 'hipbag', 'camera', 'scarf', 'watch', 'whistle', 'bow'],
  print: ['plain', 'stripes', 'hoops', 'band', 'checks', 'dots', 'stars', 'fade', 'sun', 'buoy', 'number', 'palms', 'garden', 'fruit'],
} as const;
export type Worn = keyof typeof WARDROBE;
export type Name<K extends Worn> = (typeof WARDROBE)[K][number];
