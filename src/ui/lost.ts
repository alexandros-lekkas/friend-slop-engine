/**
 * Phones take the graphics card away under memory pressure or after a long time in the background. Three.js
 * uploads everything again once the browser gives it back. Until then this covers the frozen picture, and
 * offers to reload when nothing comes back.
 */
import { button, make, style } from './style.ts';

/** `patience`: milliseconds until the button to reload comes. */
export interface LostOptions { patience?: number }

/** Returns what takes it away again. */
export function lostCover(stage: { onLost(f: (lost: boolean) => void): () => void }, { patience = 8000 }: LostOptions = {}): () => void {
  style();
  const cover = make('div', 'ui-cover');
  cover.hidden = true;
  cover.style.display = 'none';
  cover.setAttribute('role', 'status');
  cover.ariaLabel = 'Restoring graphics';
  const reload = button('Reload', () => location.reload(), true);
  let timer = 0;
  const show = (on: boolean) => { cover.hidden = !on; cover.style.display = on ? '' : 'none'; };
  const off = stage.onLost((lost) => {
    clearTimeout(timer);
    show(lost);
    if (!lost) return;
    cover.replaceChildren(make('div', 'ui-wait'));
    timer = window.setTimeout(() => { cover.replaceChildren(reload); reload.focus(); }, patience);
  });
  document.body.append(cover);
  return () => {
    clearTimeout(timer);
    off();
    cover.remove();
  };
}
