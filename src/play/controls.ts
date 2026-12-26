/** Keyboard and mouse, thumbs, or a gamepad: whichever the player picks up. */
import { expose, testing } from '../core/flags.ts';
import { clamp } from './exact.ts';
import { falseJumps, padStick, padTurn } from './feel.ts';
import type { Buttons, Input } from './input.ts';
import { Thumbs, type ThumbLook } from './thumbs.ts';

export interface ControlsOptions {
  yaw?: number;
  /** How far up and down one can look, in radians. Down is positive. */
  up?: number;
  down?: number;
  /** Keys that walk. Default: WASD and the arrows. */
  move?: { ahead?: readonly string[]; back?: readonly string[]; left?: readonly string[]; right?: readonly string[] };
  /** The button that a stick pushed past its rim, or a click on the left stick of a gamepad, holds down. Default: 'sprint', if there is one. */
  sprint?: string;
  /** Clicking the surface starts to play. Default true. */
  click?: boolean;
  /** A small pause button on phones, which have no Escape. Default true. */
  pause?: boolean;
}

const MOUSE = ['Click', 'MiddleClick', 'RightClick', 'Mouse4', 'Mouse5'];
/** The browser would scroll, press a button that has the focus, or leave the page. */
const TAKEN = ['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
/** Start, and the click of the left stick. */
const [START, STICK] = [9, 10];
const typing = (e: Event) => {
  const at = e.composedPath()[0] as HTMLElement | undefined;
  return !!at && (['INPUT', 'TEXTAREA', 'SELECT'].includes(at.tagName) || at.isContentEditable);
};

export class Controls {
  yaw: number;
  pitch = 0;
  /** How far the view turns. 1 is normal. For the settings. */
  sense = { mouse: 1, touch: 1, pad: 1 };
  /** Pushing up looks down. */
  flip = false;
  /** Less than 1 while one aims. Set by the game, not by the player. */
  slow = 1;
  /** Added to where the player looks when the game reads it: from over the shoulder the body aims a little beside the camera. See ThirdPerson. */
  lead = { yaw: 0, pitch: 0 };
  /** Added to sideways, -1 to 1: for tilt steering (Tilt) or a steering wheel. */
  lean = 0;
  /** How far the mouse wheel has turned in all, in notches, downwards positive. Compare it with what it was. */
  wheel = 0;
  /** Playing has begun or stopped (Escape, another window, the pause button). */
  onLock?: (playing: boolean) => void;
  /** At once, not at the next tick: for sounds and menus. The game itself uses read(). */
  onButton?: (name: string, down: boolean) => void;
  /**
   * Whether keys belong to the game now. Default: while one plays. Set it for a game with panels of its own, where the mouse is free but
   * keys still press things: `() => !menu.open && (controls.active || seated())`. Such keys reach onButton, and read() stays at rest.
   */
  owns?: () => boolean;
  /** What the player has found out so far, with keys, thumbs or a gamepad. For hints that go once they are not needed. */
  tried = { walk: false, look: false };
  /** Return true to take the move of the mouse or the right stick, for a round menu. In pixels. */
  onLook?: (dx: number, dy: number) => boolean;
  /** Fingers are used now, not a mouse. */
  touch = false;

  private surface: HTMLElement;
  private buttons: Buttons;
  private options: ControlsOptions;
  private stopper = new AbortController();
  private thumbs?: Thumbs;
  /** How one plays without a caught mouse. `free`: the browser refuses to catch it, so moving it turns, and at the side of the window the view turns on. */
  private way: '' | 'touch' | 'pad' | 'free' | 'test' = '';
  private wants = false;
  private asking = 0;
  /** Refused for good before: no need to wait and see again. */
  private denied = false;
  private told = false;
  /** What holds which buttons down, by key or finger. Apart from each other, so that a gamepad that goes away lets go of no key. */
  private held = new Map<string, number>();
  /** Pressed since the last read(), and pressed again after a gap that the game has not seen. */
  private taps = 0;
  private again = 0;
  private last = 0;
  private walkKeys: Map<string, 'ahead' | 'back' | 'left' | 'right'>;
  private codes = new Map<string, number>();
  private pads = new Map<number, number>();
  private padDown = new Set<number>();
  private padWalk = { x: 0, y: 0 };
  private padMoved = 0;
  private padLoop = 0;
  private side = 0;
  private freeLoop = 0;

  constructor(surface: HTMLElement, buttons: Buttons, options: ControlsOptions = {}) {
    this.surface = surface;
    this.buttons = buttons;
    this.options = options;
    this.yaw = options.yaw ?? 0;
    if (options.sprint !== undefined && !(options.sprint in buttons.bit)) throw new Error(`Controls: sprint is '${options.sprint}', but there is no such button.`);
    const { ahead = ['KeyW', 'ArrowUp'], back = ['KeyS', 'ArrowDown'], left = ['KeyA', 'ArrowLeft'], right = ['KeyD', 'ArrowRight'] } = options.move ?? {};
    this.walkKeys = new Map();
    for (const [way, keys] of Object.entries({ ahead, back, left, right })) for (const key of keys) this.walkKeys.set(key, way as 'ahead');
    for (const name of buttons.names) {
      const { keys, pad } = buttons.plan[name];
      for (const key of keys) this.codes.set(key, (this.codes.get(key) ?? 0) | buttons.bit[name]);
      for (const n of pad === undefined ? [] : typeof pad === 'number' ? [pad] : pad) this.pads.set(n, (this.pads.get(n) ?? 0) | buttons.bit[name]);
    }
    this.touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
    this.listen();
    if (this.touch) this.build();
    // Tests cannot catch the mouse, so they play at once.
    if (testing()) {
      this.way = 'test';
      this.told = true;
      if (this.touch) this.thumbs!.start();
    }
    expose({ controls: this });
  }

  private get sprint(): string | undefined { return this.options.sprint ?? ('sprint' in this.buttons.bit ? 'sprint' : undefined); }
  /** Does the player play right now, or is there a menu? */
  get active(): boolean { return this.way !== '' || document.pointerLockElement === this.surface; }

  private listen(): void {
    const { surface } = this;
    const { signal } = this.stopper;
    const on = <E extends Event>(at: EventTarget, name: string, f: (e: E) => void, more: AddEventListenerOptions = {}) => at.addEventListener(name, f as EventListener, { ...more, signal });

    on<KeyboardEvent>(window, 'keydown', (e) => {
      const { active } = this;
      if (!(this.owns ? this.owns() : active) || typing(e) || e.metaKey || (e.ctrlKey && !active)) return;
      if (e.code === 'Escape' && this.way) return this.unlock();
      const bits = this.codes.get(e.code) ?? 0;
      const mine = bits !== 0 || this.walkKeys.has(e.code);
      // Many crouch with Control out of habit. That must not save the page or swallow the other keys.
      if ((mine || TAKEN.includes(e.code) || e.ctrlKey) && !e.altKey) e.preventDefault();
      if (mine && !e.repeat) this.press(e.code, bits);
    });
    on<KeyboardEvent>(window, 'keyup', (e) => {
      this.lift(e.code);
      // A Mac never says which keys came up while Command was down.
      if (e.code.startsWith('Meta')) this.letGo();
    });
    on(window, 'blur', () => {
      // As when a caught mouse is lost.
      if (this.way === 'free') this.unlock();
      this.letGo();
      this.thumbs?.rest();
    });
    on(document, 'visibilitychange', () => { if (document.hidden && this.way && this.way !== 'test') this.unlock(); });

    // A laptop with a touch screen: whatever was used last.
    on<PointerEvent>(window, 'pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.touch) {
        this.touch = true;
        this.build();
        if (this.active) this.thumbs!.start();
      } else if (e.pointerType === 'mouse' && this.touch) {
        this.touch = false;
        this.thumbs?.stop();
        if (this.way === 'touch') void this.lock();
      }
    }, { capture: true });
    on<MouseEvent>(window, 'mousedown', (e) => {
      if (!this.active || this.touch || !e.composedPath().includes(surface)) return;
      // Back from the gamepad to the mouse.
      if (this.way === 'pad') return void this.lock();
      // It may have been refused only because nobody had clicked yet.
      if (this.way === 'free') void this.ask();
      // The buttons at the side would go back a page, the wheel would scroll.
      if (e.button) e.preventDefault();
      this.press(MOUSE[e.button], this.codes.get(MOUSE[e.button]) ?? 0);
    });
    on<MouseEvent>(window, 'mouseup', (e) => {
      if (e.button > 2 && this.active) e.preventDefault();
      this.lift(MOUSE[e.button]);
      // A trackpad decides by fingers and Control which button it is, and can change its mind. Once it is up, nothing stays down.
      if (!e.buttons) for (const name of MOUSE) this.lift(name);
    });
    on(surface, 'click', () => { if (!this.active && this.options.click !== false) void this.lock(); });
    on(surface, 'contextmenu', (e) => e.preventDefault());
    on<WheelEvent>(window, 'wheel', (e) => {
      if (!this.active) return;
      // Two fingers on a trackpad would scroll, zoom or go back a page.
      e.preventDefault();
      this.wheel += e.deltaY / (e.deltaMode === 0 ? 100 : e.deltaMode === 1 ? 3 : 1);
    }, { passive: false });

    const wrong = falseJumps();
    on<MouseEvent>(window, 'mousemove', (e) => {
      if (!this.active || this.touch || this.way === 'pad') return;
      if (this.way === 'free') this.side = clamp((e.clientX / innerWidth) * 2 - 1, -1, 1);
      if (wrong(e.movementX, e.movementY, e.timeStamp)) return;
      const rate = 0.0022 * this.sense.mouse * this.slow;
      if (!this.onLook?.(e.movementX, e.movementY)) this.turn(-e.movementX * rate, e.movementY * rate);
    });
    on(document, 'mouseleave', () => { this.side = 0; });
    on(document, 'pointerlockchange', () => {
      const caught = document.pointerLockElement === surface;
      // Caught in the middle of playing: the click that did it counts, and what is held stays held.
      if (caught) {
        if (this.way === '') this.clear();
        this.way = '';
        this.denied = false;
      } else if (this.way === '') {
        this.wants = false;
        this.clear();
      }
      this.tell();
    });
    on(window, 'gamepadconnected', () => this.watchPads());
    // Plugged in before the game was opened.
    if (this.gamepad()) this.watchPads();
  }

  private tell(again = false): void {
    if (this.told === this.active && !again) return;
    this.told = this.active;
    this.onLock?.(this.told);
  }

  // --- Buttons ---------------------------------------------------------------------------------------

  private mask(): number {
    let bits = 0;
    for (const b of this.held.values()) bits |= b;
    return bits;
  }
  private press(id: string, bits: number): void {
    if (this.held.has(id)) return;
    const fresh = bits & ~this.mask();
    this.held.set(id, bits);
    // Let go and pressed again since the last read: the game has to see the gap, or a quick double tap is one long press.
    if (this.active) {
      this.again |= fresh & this.last;
      this.taps |= fresh;
    }
    this.say(fresh, true);
  }
  private lift(id: string): void {
    const bits = this.held.get(id);
    if (bits === undefined) return;
    this.held.delete(id);
    this.say(bits & ~this.mask(), false);
  }
  private say(bits: number, down: boolean): void {
    if (bits && this.onButton) for (const name of this.buttons.names) if (bits & this.buttons.bit[name]) this.onButton(name, down);
  }
  /** Keys, mouse and fingers. A gamepad does not lose its buttons when the window does. */
  private letGo(): void {
    for (const id of [...this.held.keys()]) if (!id.startsWith('pad')) this.lift(id);
  }
  private clear(): void {
    for (const id of [...this.held.keys()]) this.lift(id);
    this.taps = this.again = this.last = 0;
  }
  /** Of two opposite keys, the one pressed last counts. */
  private axis(plus: string, minus: string): number {
    let way = 0;
    for (const id of this.held.keys()) {
      const to = this.walkKeys.get(id);
      if (to === plus) way = 1;
      else if (to === minus) way = -1;
    }
    return way;
  }

  private turn(yaw: number, pitch: number): void {
    this.tried.look = true;
    this.yaw += yaw;
    this.pitch = clamp(this.pitch + (this.flip ? -pitch : pitch), this.options.up ?? -1.35, this.options.down ?? 1.4);
  }

  // --- Begin and stop --------------------------------------------------------------------------------

  /**
   * Starts to play: catches the mouse, or shows the thumbs. Call it from a click. The promise is settled when it is decided, but
   * wait for onLock, which also hears of everything later. If the browser does not give the mouse, one plays with a free one.
   */
  async lock(): Promise<void> {
    this.wants = true;
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (testing()) this.way = 'test';
    if (this.touch) {
      if (!this.way || this.way === 'pad') this.way = 'touch';
      this.thumbs!.start();
    }
    if (this.touch || this.way === 'test') return this.tell();
    if (document.pointerLockElement === this.surface) return;
    const nth = ++this.asking;
    const settled = () => nth !== this.asking || !this.wants || this.touch || document.pointerLockElement === this.surface;
    // Nobody clicked here just now, such as when a friend started the match, and without that browsers keep the mouse free: play at
    // once, the first click catches it.
    const unasked = navigator.userActivation?.isActive === false && document.hasFocus();
    if (this.denied || unasked) this.free();
    await this.ask();
    // Chrome refuses for about a second after Escape. Others say nothing at all, or lock a moment later.
    for (const wait of this.denied || unasked ? [] : [300, 1200, 300]) {
      if (settled()) break;
      await new Promise((done) => setTimeout(done, wait));
      if (!settled() && wait !== 300) await this.ask();
    }
    // Nobody may be stuck on the pause screen. In a window behind others the pause stays.
    if (!settled() && document.hasFocus()) {
      this.denied = true;
      this.free();
    }
    if (nth === this.asking) this.tell(!this.active);
  }
  private async ask(): Promise<void> {
    try {
      // Straight from the mouse, without the system's acceleration, where the browser can.
      await this.surface.requestPointerLock({ unadjustedMovement: true });
    } catch (e) {
      if ((e as DOMException)?.name === 'NotSupportedError') await Promise.resolve(this.surface.requestPointerLock()).catch(() => undefined);
    }
  }
  private free(): void {
    if (this.way === 'free' || document.pointerLockElement === this.surface) return;
    this.way = 'free';
    this.side = 0;
    const cursor = this.surface.style.cursor;
    this.surface.style.cursor = 'none';
    let before = 0;
    const turn = (now: number) => {
      if (this.way !== 'free') {
        this.surface.style.cursor = cursor;
        return;
      }
      const far = clamp((Math.abs(this.side) - 0.75) / 0.25, 0, 1) * Math.sign(this.side);
      if (before && far) this.turn(-far * 2.6 * this.sense.mouse * Math.min(0.05, (now - before) / 1000), 0);
      before = now;
      this.freeLoop = requestAnimationFrame(turn);
    };
    this.freeLoop = requestAnimationFrame(turn);
    this.tell();
  }

  /** Stops playing, for a menu. */
  unlock(): void {
    this.wants = false;
    this.asking++;
    this.way = '';
    this.thumbs?.stop();
    this.clear();
    if (document.pointerLockElement === this.surface) document.exitPointerLock();
    else this.tell();
  }

  // --- Thumbs ----------------------------------------------------------------------------------------

  private build(): void {
    const { surface, stopper } = this;
    if (this.thumbs) return;
    const me = this;
    this.thumbs = new Thumbs(surface, {
      get active() { return me.active; },
      turn: (yaw, pitch) => me.turn(yaw * me.sense.touch * me.slow, pitch * me.sense.touch * me.slow),
      press: (id, bits) => me.press(id, bits),
      lift: (id) => me.lift(id),
      unlock: () => me.unlock(),
    }, this.buttons, this.sprint, this.options.pause !== false, stopper.signal);
    const { touchAction, userSelect } = surface.style;
    Object.assign(surface.style, { touchAction: 'none', userSelect: 'none' });
    stopper.signal.addEventListener('abort', () => Object.assign(surface.style, { touchAction, userSelect }));
  }
  /** Shows, hides, lights up or repaints a button on the screen of a phone, for what can be done right now. Elsewhere it does nothing. */
  touchButton(name: string, look: ThumbLook): void { this.thumbs?.set(name, look); }

  // --- Gamepad ---------------------------------------------------------------------------------------

  private gamepad(): Gamepad | undefined {
    if (!document.hasFocus()) return undefined;
    try {
      // The one in use, not the one asleep on the shelf.
      return navigator.getGamepads?.().filter((p) => p?.connected && p.mapping === 'standard').sort((a, b) => b!.timestamp - a!.timestamp)[0] ?? undefined;
    } catch {
      // A page that this game is embedded in may forbid it.
      return undefined;
    }
  }
  /** Gamepads have to be asked, once for every picture so that looking round is smooth. */
  private watchPads(): void {
    cancelAnimationFrame(this.padLoop);
    let before = 0;
    const loop = (now: number) => {
      this.readPad(now, before ? Math.min(0.05, (now - before) / 1000) : 0);
      before = now;
      this.padLoop = requestAnimationFrame(loop);
    };
    this.padLoop = requestAnimationFrame(loop);
  }
  private readPad(now: number, dt: number): void {
    const pad = this.gamepad();
    const pressed = new Set<number>();
    // The triggers count from halfway.
    pad?.buttons.forEach((b, n) => { if (b.pressed && (b.value === 0 || b.value > 0.5)) pressed.add(n); });
    const bit = this.sprint === undefined ? 0 : this.buttons.bit[this.sprint];
    for (const n of pressed) {
      if (this.padDown.has(n)) continue;
      if (n === START && !this.pads.has(START)) this.start();
      else if (this.active && this.pads.has(n)) this.press(`pad ${n}`, this.pads.get(n)!);
    }
    for (const n of this.padDown) if (!pressed.has(n)) this.lift(`pad ${n}`);
    this.padDown = pressed;
    this.padWalk = pad && this.active ? padStick(pad.axes[0], pad.axes[1]) : { x: 0, y: 0 };
    // Click the stick once to run until you stop. Flicking it right round passes the middle for a moment.
    if (Math.hypot(this.padWalk.x, this.padWalk.y) >= 0.3) this.padMoved = now;
    if (this.active && pressed.has(STICK) && bit && (this.pads.get(STICK) ?? bit) === bit) this.press('pad run', bit);
    else if (now - this.padMoved > 150) this.lift('pad run');
    if (!pad) {
      if (this.way === 'pad' && document.hasFocus()) this.unlock();
      return;
    }
    if (!this.active) return;
    const look = padStick(pad.axes[2], pad.axes[3]);
    if ((look.x || look.y) && !this.onLook?.(look.x * 900 * dt, look.y * 900 * dt)) {
      const turn = padTurn(Math.hypot(look.x, look.y)) * this.sense.pad * this.slow * dt;
      this.turn(-look.x * turn, look.y * turn * 0.7);
    }
  }
  /** Start stops the game, and starts it again without a mouse. */
  private start(): void {
    if (this.active) return this.unlock();
    this.way = testing() ? 'test' : 'pad';
    this.wants = true;
    this.tell();
  }
  /** Shakes the gamepad, or the phone. Strong is the slow heavy motor, weak the fine one, both 0 to 1. */
  rumble(strong: number, weak = strong, ms = 120): void {
    if (this.touch) return void navigator.vibrate?.(Math.round(ms * Math.min(1, Math.max(strong, weak))));
    const motor = this.gamepad()?.vibrationActuator;
    void motor?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) })?.catch(() => undefined);
  }

  // --- For the game ----------------------------------------------------------------------------------

  /** What the player wants now. Call it once for every tick, not for every picture: it uses up the taps. */
  read(): Input {
    const input: Input = { mx: 0, mz: 0, yaw: this.yaw + this.lead.yaw, pitch: this.pitch + this.lead.pitch, buttons: 0 };
    if (this.active) {
      const stick = this.touch ? this.thumbs?.stick : undefined;
      const ahead = this.axis('ahead', 'back') - (stick?.y ?? 0) - this.padWalk.y;
      const side = this.axis('right', 'left') + (stick?.x ?? 0) + this.padWalk.x + this.lean;
      const size = Math.max(1, Math.hypot(ahead, side));
      const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
      input.mx = (s * ahead - c * side) / size;
      input.mz = (c * ahead + s * side) / size;
      if (Math.hypot(ahead, side) > 0.5) this.tried.walk = true;
      // A tap can start and end between two reads.
      input.buttons = (this.mask() | this.taps) & ~this.again;
    }
    this.taps = this.again;
    this.again = 0;
    this.last = input.buttons;
    return input;
  }

  dispose(): void {
    this.onLock = this.onButton = undefined;
    this.unlock();
    cancelAnimationFrame(this.padLoop);
    cancelAnimationFrame(this.freeLoop);
    this.surface.style.cursor = '';
    this.stopper.abort();
  }
}
