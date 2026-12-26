/** Steering by turning the phone. Feed `steer` to controls.lean, or read it yourself. */
import { ease, tiltAngle, tiltSteer } from './feel.ts';

/** How far the picture is turned. iPhones before iOS 16.4 only have the old name. */
const turned = () => screen.orientation?.angle ?? (globalThis as { orientation?: number }).orientation ?? 0;

export class Tilt {
  /** How quickly it steers. 1 is full lock at 30 degrees. */
  sense = 1;
  private angle?: number;
  private value = 0;
  private stopper?: AbortController;

  /**
   * Call it straight from a tap: iPhones ask for permission, and only then. False when refused, or when nothing is measured within
   * 1.5 seconds (a computer), so that the game can show buttons instead.
   */
  async start(): Promise<boolean> {
    if (this.stopper) return true;
    const Kind = globalThis.DeviceOrientationEvent as (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }) | undefined;
    if (!Kind) return false;
    const { signal } = (this.stopper = new AbortController());
    try {
      if (Kind.requestPermission && (await Kind.requestPermission()) !== 'granted') throw new Error('refused');
    } catch {
      this.stop();
      return false;
    }
    if (signal.aborted) return false;
    const seen = await new Promise<boolean>((done) => {
      window.addEventListener('deviceorientation', (e) => {
        if (e.beta === null || e.gamma === null) return;
        this.angle = tiltAngle(e.beta, e.gamma, turned());
        done(true);
      }, { signal });
      signal.addEventListener('abort', () => done(false));
      setTimeout(() => done(false), 1500);
    });
    if (!seen) this.stop();
    return seen;
  }
  stop(): void {
    this.stopper?.abort();
    this.stopper = undefined;
    this.angle = undefined;
    this.value = 0;
  }
  /** False while the phone lies too flat to tell which way it is turned, or nothing is measured: let another control steer. */
  get held(): boolean { return this.angle !== undefined; }
  /** -1 left to 1 right. Ask once for every frame. */
  steer(dt: number): number {
    if (this.angle === undefined) return (this.value *= 1 - ease(1.25, dt));
    const off = tiltSteer(this.angle, this.sense) - this.value;
    // A shaking hand is smoothed over 50 ms, a real turn passes in 12: the delay would make a car weave.
    const real = Math.min(1, Math.max(0, (Math.abs(off) - 0.02) / 0.04));
    this.value += off * ease(1 / (0.05 - 0.038 * real), dt);
    return Math.abs(this.value) < 0.002 ? 0 : this.value;
  }
}
