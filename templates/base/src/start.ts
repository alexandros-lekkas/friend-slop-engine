// How a game begins. Alone it is a button; `npx three-speedrun add party` puts one with friends in this file's place.
// `play(session)` starts a game and `play()` goes back to here.
import { solo, testing } from 'three-speedrun';
import type { Page } from './main.ts';
import { rules } from './rules.ts';

export function start({ play, controls }: Page): void {
  const form = document.getElementById('start') as HTMLFormElement;
  const begin = () => {
    form.hidden = true;
    play(solo(rules));
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    begin();
    void controls.lock();
  };
  // `look` and other scripts go straight in.
  if (testing()) begin(); else form.hidden = false;
}
