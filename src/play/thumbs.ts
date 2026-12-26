/**
 * What a phone shows: a stick wherever the left thumb lands, the game's buttons for the right thumb, and a small one to pause. Every
 * finger belongs to what it landed on until it is lifted, wherever it slides. Controls makes this by itself; a game never has to.
 */
import type { Buttons } from './input.ts';
import { ThumbStick, thumbSlots, thumbTurn } from './feel.ts';

/** What the thumbs can do to the game. */
export interface Hands {
  readonly active: boolean;
  turn(yaw: number, pitch: number): void;
  press(id: string, bits: number): void;
  lift(id: string): void;
  unlock(): void;
}
export interface ThumbLook { shown?: boolean; icon?: string; lit?: boolean }

/** Off the sprint button sooner than this, in ms, it was a tap: he runs on until the stick is let go. */
const TAP = 300;
/** A thumb on a button rolls this many pixels without meaning to look. */
const SLACK = 9;

// Smoked glass with a bright edge, and a dark hairline that keeps it visible on snow and sky. No blur and no fades: each would be
// laid over every picture again. The game can set --touch-ink, --touch-glass and --touch-lit on the page.
const STYLE = `
:host{position:fixed;z-index:5;pointer-events:none;color:var(--touch-ink,#fff);--u:1;
 --l:max(16px,env(safe-area-inset-left));--r:max(14px,env(safe-area-inset-right));--t:max(10px,env(safe-area-inset-top));--b:max(14px,env(safe-area-inset-bottom))}
:host([hidden]){display:none}
*{box-sizing:border-box;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
button{position:absolute;display:grid;place-items:center;margin:0;padding:0;border:0;border-radius:50%;color:inherit;pointer-events:auto;touch-action:none;
 width:calc(var(--s)*var(--u)*1px);height:calc(var(--s)*var(--u)*1px);right:calc(var(--r) + var(--x)*var(--u)*1px);bottom:calc(var(--b) + var(--y)*var(--u)*1px);
 background:var(--touch-glass,rgba(12,13,17,.4));box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.34),0 0 0 1px rgba(0,0,0,.22)}
button[hidden]{display:none}
button::after{content:"";position:absolute;inset:-6px;border-radius:50%}
button svg{width:46%;height:46%;pointer-events:none}
button.lit{background:var(--touch-lit,rgba(232,176,60,.72))}
button.down,button.on{background:rgba(255,255,255,.34);box-shadow:inset 0 0 0 2px #fff,0 0 0 1px rgba(0,0,0,.22)}
.pause{--s:44;right:var(--r);top:var(--t);bottom:auto;width:44px;height:44px}
.stick{position:absolute;left:calc(var(--l) + var(--u)*66px);bottom:calc(var(--b) + var(--u)*62px);width:0;height:0;opacity:.6}
.stick.on{opacity:1}
.stick::before,.stick i{content:"";position:absolute;border-radius:50%}
.stick::before{inset:calc(var(--u)*-58px);background:var(--touch-glass,rgba(12,13,17,.3));box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.34),0 0 0 1px rgba(0,0,0,.22)}
.stick i{inset:calc(var(--u)*-26px);background:rgba(255,255,255,.3);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.75),0 0 0 1px rgba(0,0,0,.22)}
.stick.on i{background:rgba(255,255,255,.62)}
.stick.run::before{box-shadow:inset 0 0 0 3px #fff,0 0 0 1px rgba(0,0,0,.22)}
@media(orientation:portrait){:host{--b:max(34px,calc(env(safe-area-inset-bottom) + 14px))}}
`;
const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/></svg>';

export class Thumbs {
  readonly stick = new ThumbStick();
  private host = document.createElement('div');
  private root: ShadowRoot;
  private base: HTMLElement;
  private knob: HTMLElement;
  private keys = new Map<string, HTMLButtonElement>();
  private box = { left: 0, top: 0, width: 1, height: 1 };
  private walk = -1;
  private look = { id: -1, x: 0, y: 0, time: 0, slack: 0 };
  /** Which button each finger holds. */
  private fingers = new Map<number, string>();
  private run = { id: -1, at: 0, was: false, on: false };
  private awake?: WakeLockSentinel;
  private surface: HTMLElement;
  private hands: Hands;
  private buttons: Buttons;
  private sprint?: string;
  private size = 1;

  constructor(surface: HTMLElement, hands: Hands, buttons: Buttons, sprint: string | undefined, pause: boolean, signal: AbortSignal) {
    this.surface = surface;
    this.hands = hands;
    this.buttons = buttons;
    this.sprint = sprint;
    this.host.hidden = true;
    this.root = this.host.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>${STYLE}</style><div class="stick"><i></i></div>`;
    this.base = this.root.querySelector('.stick')!;
    this.knob = this.base.firstElementChild as HTMLElement;
    const shown = buttons.names.filter((n) => buttons.plan[n].touch);
    const slots = thumbSlots(shown.length);
    shown.forEach((name, i) => {
      const b = this.button(buttons.plan[name].touch!, buttons.plan[name].label ?? name);
      for (const [key, v] of [['--x', slots[i].right], ['--y', slots[i].bottom], ['--s', slots[i].size]] as const) b.style.setProperty(key, String(v));
      b.dataset.name = name;
      b.addEventListener('pointerdown', (e) => this.push(name, b, e));
      this.keys.set(name, b);
    });
    if (pause) {
      const b = this.button(PAUSE, 'Pause');
      b.className = 'pause';
      // When the finger comes off, and still on it: a look round may begin there.
      b.addEventListener('pointerdown', (e) => { if (hands.active && this.look.id < 0) this.aim(e, SLACK); });
      b.addEventListener('pointerup', (e) => {
        const at = b.getBoundingClientRect();
        // Whoever looked round and ends up here did not mean it.
        if (this.look.id === e.pointerId && !this.look.slack) return;
        if (hands.active && e.clientX > at.left - 6 && e.clientX < at.right + 6 && e.clientY > at.top - 6 && e.clientY < at.bottom + 6) hands.unlock();
      });
    }
    // Inside whatever may be shown full screen together with the picture.
    (surface.parentElement ?? document.body).append(this.host);

    surface.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') this.land(e); }, { signal });
    window.addEventListener('pointermove', (e) => this.move(e), { signal });
    for (const name of ['pointerup', 'pointercancel'] as const) window.addEventListener(name, (e) => this.leave(e, name === 'pointerup'), { signal });
    // No scrolling, no magnifying glass, no clicks made up by the browser. While a menu is open it all works as ever.
    const stop = (e: Event) => { if (hands.active && e.cancelable) e.preventDefault(); };
    for (const place of [surface, this.host]) place.addEventListener('touchstart', stop, { passive: false, signal });
    for (const name of ['touchmove', 'dblclick', 'gesturestart']) document.addEventListener(name, stop, { passive: false, signal });
    // Turning the phone lets go. Bars of the browser that come or go must not stop a run.
    let upright = innerHeight > innerWidth;
    addEventListener('resize', () => {
      this.measure();
      if (upright === innerHeight > innerWidth) return;
      upright = !upright;
      this.rest();
    }, { signal });
    signal.addEventListener('abort', () => {
      this.host.remove();
      this.sleep();
    });
  }
  private button(picture: string, label: string): HTMLButtonElement {
    const b = Object.assign(document.createElement('button'), { type: 'button', tabIndex: -1, innerHTML: picture, ariaLabel: label });
    this.root.append(b);
    return b;
  }

  start(): void {
    this.host.hidden = false;
    this.measure();
    void this.wake();
  }
  stop(): void {
    this.host.hidden = true;
    this.rest();
    this.sleep();
  }
  /** A button that is not there cannot stay pressed. */
  set(name: string, { shown, icon, lit }: ThumbLook): void {
    const b = this.keys.get(name);
    if (!b) throw new Error(`controls.touchButton('${name}'): there is no such button on the screen. Give it a \`touch\` picture in buttons().`);
    if (icon !== undefined && b.dataset.icon !== icon) b.innerHTML = b.dataset.icon = icon;
    if (lit !== undefined) b.classList.toggle('lit', lit);
    if (shown === undefined || b.hidden === !shown) return;
    b.hidden = !shown;
    if (!shown) for (const [id, held] of this.fingers) if (held === name) this.release(id, false);
  }

  private measure(): void {
    const { left, top, width, height } = this.surface.getBoundingClientRect();
    this.box = { left, top, width, height };
    const short = Math.min(width, height);
    // Tablets have room, small phones on their side have none.
    this.size = short >= 700 ? 1.4 : short < 340 ? 0.84 : 1;
    this.host.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;--u:${this.size}`;
  }
  /** Phones go dark while a thumb rests on the glass, and then drop out of a match. */
  private async wake(): Promise<void> {
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (this.host.hidden || this.awake) await lock?.release();
      else this.awake = lock;
    } catch { /* Low battery, or an old phone. */ }
  }
  private sleep(): void {
    void this.awake?.release().catch(() => undefined);
    this.awake = undefined;
  }

  /** Takes every finger off. */
  rest(): void {
    for (const id of [...this.fingers.keys()]) this.release(id, false);
    this.look.id = this.run.id = -1;
    this.unstick();
  }

  // --- Fingers --------------------------------------------------------------------------------------

  private land(e: PointerEvent): void {
    if (!this.hands.active) return;
    const { left, top, width, height } = this.box;
    const [x, y, tall] = [e.clientX - left, e.clientY - top, height > width];
    if (this.walk < 0 && x < width * (tall ? 0.5 : 0.42) && y > height * (tall ? 0.4 : 0.25)) {
      this.walk = e.pointerId;
      this.base.classList.add('on');
      this.stick.lift();
      // Where the thumb lands is rest. Were it the middle of the ring, which stays on the glass, a thumb near the rim would walk at once.
      const s = this.size;
      Object.assign(this.stick, { wide: width / s, tall: height / s });
      this.stick.land(x / s, y / s);
      this.show();
    } else if (this.look.id < 0) this.aim(e, 0);
  }
  private aim(e: PointerEvent, slack: number): void {
    this.look = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, slack };
  }
  private move(e: PointerEvent): void {
    if (e.pointerId === this.walk) {
      this.stick.steer((e.clientX - this.box.left) / this.size, (e.clientY - this.box.top) / this.size);
      return this.show();
    }
    const { look } = this;
    if (e.pointerId !== look.id) return;
    const [dx, dy] = [e.clientX - look.x, e.clientY - look.y];
    const far = Math.hypot(dx, dy);
    if (far <= look.slack) return;
    // Only the slack is lost: a quick swipe may come as one single move.
    const rate = thumbTurn(dx, dy, e.timeStamp - look.time) * (1 - look.slack / far);
    Object.assign(look, { x: e.clientX, y: e.clientY, time: e.timeStamp, slack: 0 });
    this.hands.turn(-dx * rate, dy * rate * 0.8);
  }
  private push(name: string, b: HTMLElement, e: PointerEvent): void {
    if (!this.hands.active || this.fingers.has(e.pointerId)) return;
    e.preventDefault();
    // The same finger can go on to look round: aim and shoot with one thumb.
    if (this.look.id < 0) this.aim(e, SLACK);
    this.fingers.set(e.pointerId, name);
    b.classList.add('down');
    navigator.vibrate?.(8);
    if (name !== this.sprint) return this.hands.press(`touch ${name}`, this.buttons.bit[name]);
    this.run = { id: e.pointerId, at: e.timeStamp, was: this.run.on, on: true };
    this.show();
  }
  private leave(e: PointerEvent, meant: boolean): void {
    if (e.pointerId === this.walk) this.unstick();
    if (e.pointerId === this.look.id) this.look.id = -1;
    if (this.fingers.has(e.pointerId)) this.release(e.pointerId, meant, e.timeStamp);
  }
  private release(id: number, meant: boolean, time = 0): void {
    const name = this.fingers.get(id)!;
    this.fingers.delete(id);
    // Another finger may still be on it.
    if ([...this.fingers.values()].includes(name)) return;
    this.keys.get(name)!.classList.remove('down');
    if (name !== this.sprint) return this.hands.lift(`touch ${name}`);
    // Held, he runs until the finger is off. Tapped, until the stick is let go or a second tap.
    this.run.on = meant && !this.run.was && time - this.run.at < TAP;
    this.run.id = -1;
    this.show();
  }
  private unstick(): void {
    this.walk = -1;
    this.stick.lift();
    if (this.run.id < 0) this.run.on = false;
    this.base.classList.remove('on');
    this.show();
  }
  private show(): void {
    const { stick, base, walk, size } = this;
    // The ring stays on the glass, wherever the push began.
    const inside = (v: number, most: number) => Math.max(46, Math.min(most - 46, v)) * size;
    base.style.cssText = walk < 0 ? '' : `left:${inside(stick.cx, stick.wide)}px;top:${inside(stick.cy, stick.tall)}px;bottom:auto`;
    this.knob.style.transform = `translate(${stick.knobX * size}px,${stick.knobY * size}px)`;
    const key = this.sprint === undefined ? undefined : this.keys.get(this.sprint);
    // Without a button of its own, running is pushing the stick well past its rim.
    const runs = this.sprint !== undefined && (key ? this.run.on && walk >= 0 : stick.rim);
    key?.classList.toggle('on', this.run.on);
    base.classList.toggle('run', runs);
    if (runs) this.hands.press('thumb', this.buttons.bit[this.sprint!]);
    else this.hands.lift('thumb');
  }
}
