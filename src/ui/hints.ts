/** Which key does what, over the picture. Each goes away for good as soon as it was used, so nobody has to close anything. */
import { make, style } from './style.ts';

export interface Hint {
  name: string;
  /** Key caps, one for each word: 'W A S D'. */
  key: string;
  /** Inline SVG for a touch screen. Without one the hint is not shown there, because the buttons on the glass speak for themselves. */
  touch?: string;
  text: string;
}
export interface Hints {
  /** Replaces what is shown. What was used before stays away. */
  show(list: Hint[]): void;
  /** Cheap enough to call every tick. */
  used(name: string): void;
  clear(): void;
}

export function hints(options: { touch?: boolean; parent?: HTMLElement } = {}): Hints {
  style();
  const touch = options.touch ?? matchMedia('(pointer: coarse)').matches;
  const box = make('div', touch ? 'ui-hints ui-touch' : 'ui-hints');
  (options.parent ?? document.body).append(box);
  const shown = new Map<string, HTMLElement>(), known = new Set<string>();
  const clear = () => { shown.clear(); box.replaceChildren(); };
  return {
    show(list) {
      clear();
      for (const h of list) {
        if (known.has(h.name) || (touch && !h.touch)) continue;
        const one = make('span');
        if (touch) one.innerHTML = h.touch!;
        else for (const cap of h.key.split(' ')) one.append(make('kbd', '', cap));
        one.append(h.text);
        shown.set(h.name, one);
        box.append(one);
      }
    },
    used(name) {
      if (known.has(name)) return;
      known.add(name);
      const one = shown.get(name);
      if (!one) return;
      shown.delete(name);
      one.classList.add('ui-out');
      setTimeout(() => one.remove(), 350);
    },
    clear,
  };
}
