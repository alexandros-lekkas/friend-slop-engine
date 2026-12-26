/**
 * Walking through a menu with arrow keys or a gamepad. Up and down go from row to row, left and right change
 * the row they are on. The browser's own arrow keys would change a slider with up and down as well.
 */
const PICK = 'button:not(:disabled), input:not(:disabled), a[href], select:not(:disabled)';
export type Way = 'up' | 'down' | 'left' | 'right';

/** Of a group of radio buttons only the chosen one counts, so a group is one step. */
export function stops(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(PICK)].filter((e) => {
    const input = e as HTMLInputElement;
    return !(input.type === 'radio' && !input.checked) && !e.closest('[hidden]');
  });
}

export function move(root: ParentNode, way: Way): void {
  const now = document.activeElement as HTMLInputElement | null;
  if (way === 'left' || way === 'right') {
    const by = way === 'left' ? -1 : 1;
    if (!now || !root.contains(now)) return;
    if (now.type === 'range') {
      if (by > 0) now.stepUp(); else now.stepDown();
      now.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (now.type === 'radio') {
      const all = [...root.querySelectorAll<HTMLInputElement>(`input[name="${CSS.escape(now.name)}"]`)];
      const next = all[Math.min(all.length - 1, Math.max(0, all.indexOf(now) + by))];
      if (next !== now) { next.focus(); next.click(); }
    } else if (now.type === 'checkbox' && now.checked !== by > 0) now.click();
    return;
  }
  const all = stops(root), at = all.indexOf(now as HTMLElement), step = way === 'up' ? -1 : 1;
  all[at < 0 ? 0 : (at + step + all.length) % all.length]?.focus({ focusVisible: true } as FocusOptions);
}

export type PadPress = 'yes' | 'back' | Way;
const PADS: [number, PadPress][] = [[0, 'yes'], [1, 'back'], [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right']];

/** Tells what was pressed on a gamepad since the last look. A direction that is held repeats, the others do not. */
export class PadKeys {
  private held = new Map<PadPress, number>();

  /** Everything that is down now has to be let go first. */
  swallow(): void { this.read(0, () => undefined); for (const key of this.held.keys()) this.held.set(key, Infinity); }

  read(now: number, tell: (key: PadPress) => void, pads = PadKeys.pads()): void {
    const down = new Set<PadPress>();
    for (const pad of pads) {
      if (!pad?.connected || pad.mapping !== 'standard') continue;
      for (const [i, key] of PADS) if (pad.buttons[i]?.pressed) down.add(key);
      const [x = 0, y = 0] = pad.axes;
      if (Math.max(Math.abs(x), Math.abs(y)) > 0.6) down.add(Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : y < 0 ? 'up' : 'down');
    }
    for (const key of this.held.keys()) if (!down.has(key)) this.held.delete(key);
    for (const key of down) {
      const next = this.held.get(key);
      if (next !== undefined && now < next) continue;
      this.held.set(key, ['up', 'down', 'left', 'right'].includes(key) ? now + (next === undefined ? 400 : 110) : Infinity);
      tell(key);
    }
  }

  static pads(): (Gamepad | null)[] {
    // A page that embeds the game may forbid gamepads, and then this throws.
    try { return navigator.getGamepads?.() ?? []; } catch { return []; }
  }
}
