/** The bar while the game loads: `const bar = loading(); await stage.warm(bar.to); bar.done();` */
import { make, style } from './style.ts';

export interface Loading {
  /** From 0 to 1. It never goes back, whatever it is told. */
  to(share: number): void;
  done(): void;
}

export function loading(parent: HTMLElement = document.body): Loading {
  style();
  const cover = make('div', 'ui-cover'), bar = make('div', 'ui-bar'), fill = make('i');
  bar.setAttribute('role', 'progressbar');
  bar.ariaLabel = 'Loading';
  bar.ariaValueMin = '0';
  bar.ariaValueMax = '100';
  bar.append(fill);
  cover.append(bar);
  parent.append(cover);
  let most = 0;
  return {
    to(share) {
      if (!(share > most)) return;
      most = Math.min(1, share);
      fill.style.transform = `scaleX(${most})`;
      bar.ariaValueNow = String(Math.round(most * 100));
    },
    done() {
      cover.classList.add('ui-out');
      // By a clock and not by `transitionend`, which does not come when motion is reduced or the tab is hidden.
      setTimeout(() => cover.remove(), 400);
    },
  };
}
