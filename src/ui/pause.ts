/**
 * The menu behind Escape, Start on a gamepad, or a mouse that was let go. It changes the settings of the store
 * and applies them to the controls and the sound, now and when the game opens again.
 * With friends the world goes on behind it; alone, pass `stops`, and it stands still.
 */
import { PadKeys, move } from './focus.ts';
import { button, make, style } from './style.ts';
import type { Basics, Store } from './store.ts';

type Quality = 'auto' | 'low' | 'medium' | 'high';
/** Only what the menu needs of each part, so a game may bring its own. */
export interface PauseOptions {
  stage: { quality: { readonly choice: Quality; choose(c: Quality): void }; pause(on: boolean): void };
  controls: { lock(): unknown; unlock(): void; onLock?: ((on: boolean) => void) | undefined; sense?: { mouse: number; touch: number; pad: number }; flip?: boolean };
  sound?: { volume(bus: 'world' | 'body' | 'music' | 'ui', v: number): void; pause?(on: boolean): void; resume?(): unknown };
  settings: Store<Basics>;
  /** Whether the world stands still while the menu is open. */
  stops?: () => boolean;
  /** Take the slider away when the game has no music. */
  music?: boolean;
  /** More buttons or rows, between Continue and the settings. */
  extra?: HTMLElement[];
  onOpen?: () => void;
  onClose?: () => void;
}

export interface PauseMenu {
  readonly open: boolean;
  show(): void;
  hide(): void;
  /** Off while there is nothing to pause, like before the game has begun. It starts on. */
  enabled: boolean;
  dispose(): void;
}

const row = (text: string, input: HTMLElement) => {
  const line = make('label', 'ui-row');
  line.append(make('span', '', text), input);
  return line;
};
/** A row for a number of the settings. Give more of them to the menu as `extra`. */
export function slider<T extends object, K extends keyof T>(settings: Store<T>, name: K, text: string, low = 0, high = 1): HTMLElement {
  const input = make('input');
  Object.assign(input, { type: 'range', min: String(low), max: String(high), step: '0.05' });
  input.oninput = () => settings.set(name, Number(input.value) as T[K]);
  settings.on((s) => { input.value = String(s[name]); });
  return row(text, input);
}

export function pauseMenu({ stage, controls, sound, settings, stops, music = true, extra = [], onOpen, onClose }: PauseOptions): PauseMenu {
  style();
  const menu = make('dialog', 'ui-menu'), board = make('div', 'ui-board');
  menu.ariaLabel = 'Pause';
  const shown: ((s: Readonly<Basics>) => void)[] = [];

  const quality = make('div', 'ui-row'), choice = make('div', 'ui-choice');
  choice.setAttribute('role', 'radiogroup');
  choice.ariaLabel = 'Quality';
  for (const [value, text] of [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Mid'], ['high', 'High']] as const) {
    const label = make('label'), input = make('input');
    Object.assign(input, { type: 'radio', name: 'ui-quality', value });
    input.onchange = () => stage.quality.choose(value);
    input.checked = stage.quality.choice === value;
    label.append(input, text);
    choice.append(label);
  }
  quality.append(make('span', '', 'Quality'), choice);

  const flip = make('input');
  flip.type = 'checkbox';
  flip.onchange = () => settings.set('flip', flip.checked);
  shown.push((s) => { flip.checked = s.flip; });

  board.append(button('Continue', () => close(true), true), ...extra, quality, ...(sound ? [slider(settings, 'sounds', 'Sounds')] : []), ...(sound && music ? [slider(settings, 'music', 'Music')] : []), slider(settings, 'look', 'Look', 0.2, 3), row('Invert', flip));
  menu.append(board);
  document.body.append(menu);

  const off = settings.on((s, changed) => {
    if (!changed || changed === 'sounds') for (const bus of ['world', 'body', 'ui'] as const) sound?.volume(bus, s.sounds);
    if (!changed || changed === 'music') sound?.volume('music', s.music);
    if (controls.sense) controls.sense.mouse = controls.sense.touch = controls.sense.pad = s.look;
    controls.flip = s.flip;
    for (const f of shown) f(s);
  });

  const pads = new PadKeys();
  let enabled = true, timer = 0, opened = 0, stopped = false;
  const show = () => {
    if (menu.open || !enabled) return;
    menu.showModal();
    // The key that opened it must not press something in it, or close it.
    pads.swallow();
    opened = performance.now();
    stopped = stops?.() ?? false;
    if (stopped) { stage.pause(true); sound?.pause?.(true); }
    controls.unlock();
    onOpen?.();
  };
  const close = (play: boolean) => {
    if (!menu.open) return;
    menu.close();
    if (stopped) { stage.pause(false); sound?.pause?.(false); }
    stopped = false;
    onClose?.();
    if (!play) return;
    void sound?.resume?.();
    // Chrome refuses the mouse for a second after Escape. A click on the picture takes it later.
    try { void Promise.resolve(controls.lock()).catch(() => undefined); } catch { /* The same. */ }
  };

  const old = controls.onLock;
  controls.onLock = (on) => { old?.(on); if (on) close(false); else show(); };
  // The browser would close the dialog by itself, without giving the mouse back to the game.
  const cancel = (e: Event) => { e.preventDefault(); if (performance.now() - opened > 100) close(true); };
  menu.addEventListener('cancel', cancel);
  menu.addEventListener('click', (e) => { if (e.target === menu) close(true); });
  menu.addEventListener('keydown', (e) => {
    const way = ({ ArrowUp: 'up', ArrowDown: 'down' } as const)[e.code as 'ArrowUp' | 'ArrowDown'];
    if (way) { e.preventDefault(); move(menu, way); }
    // What is pressed in the menu is not for the game.
    e.stopPropagation();
  });
  // Without a locked mouse (a phone's keyboard, a gamepad, a browser that refuses the lock) Escape comes as a key.
  const key = (e: KeyboardEvent) => { if (e.code === 'Escape' && !e.repeat && !menu.open && enabled && !document.querySelector('dialog[open]')) { e.preventDefault(); show(); } };
  addEventListener('keydown', key);

  // Start is for Controls: it lets go or catches, and that is heard above.
  const look = () => {
    pads.read(performance.now(), (press) => {
      if (!menu.open) return;
      if (press === 'back') close(true);
      else if (press === 'yes') (document.activeElement as HTMLElement | null)?.click();
      else move(menu, press);
    });
  };
  // Only once there is a gamepad. A clock of its own, because the game's frames stand still while it is paused.
  const plug = () => { timer ||= window.setInterval(look, 33); };
  addEventListener('gamepadconnected', plug);
  if (PadKeys.pads().some(Boolean)) plug();

  return {
    get open() { return menu.open; },
    show,
    hide: () => close(false),
    get enabled() { return enabled; },
    set enabled(on) { enabled = on; if (!on) close(false); },
    dispose() {
      off();
      clearInterval(timer);
      removeEventListener('keydown', key);
      removeEventListener('gamepadconnected', plug);
      controls.onLock = old;
      menu.remove();
    },
  };
}
