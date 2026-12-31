/**
 * Adaptive 1-Euro Filter for low-jitter, low-latency motion smoothing.
 * Steady when still, snappy during fast movements.
 */
class LowPassFilter {
  private y: number | null = null;
  private s: number | null = null;

  public filter(value: number, alpha: number): number {
    if (this.y === null || this.s === null) {
      this.s = value;
    } else {
      this.s = alpha * value + (1 - alpha) * this.s;
    }
    this.y = value;
    return this.s;
  }

  public lastRaw(): number {
    return this.y ?? 0;
  }

  public hasLast(): boolean {
    return this.y !== null;
  }

  public reset(): void {
    this.y = null;
    this.s = null;
  }
}

export class OneEuroFilter {
  private readonly x = new LowPassFilter();
  private readonly dx = new LowPassFilter();
  private lastTimeSec: number | null = null;

  private smoothingFactor(dt: number, cutoffHz: number): number {
    const r = 2 * Math.PI * cutoffHz * dt;
    return r / (r + 1);
  }

  public filter(
    value: number,
    timestampSec: number,
    minCutoff = 1.2,
    beta = 0.04,
    dCutoff = 1.0
  ): number {
    if (this.lastTimeSec === null) {
      this.lastTimeSec = timestampSec;
      return this.x.filter(value, 1.0);
    }

    const dt = Math.max(timestampSec - this.lastTimeSec, 1 / 240);
    this.lastTimeSec = timestampSec;

    const dValue = this.x.hasLast() ? (value - this.x.lastRaw()) / dt : 0;
    const edValue = this.dx.filter(dValue, this.smoothingFactor(dt, dCutoff));
    const cutoff = minCutoff + beta * Math.abs(edValue);
    return this.x.filter(value, this.smoothingFactor(dt, cutoff));
  }

  public reset(): void {
    this.x.reset();
    this.dx.reset();
    this.lastTimeSec = null;
  }
}

/**
 * 1-Euro filter for a 3D vector (root position smoothing).
 */
export class OneEuroFilterVec3 {
  private readonly fx = new OneEuroFilter();
  private readonly fy = new OneEuroFilter();
  private readonly fz = new OneEuroFilter();

  public filter(
    x: number,
    y: number,
    z: number,
    timestampSec: number,
    minCutoff: number,
    beta: number
  ): [number, number, number] {
    return [
      this.fx.filter(x, timestampSec, minCutoff, beta),
      this.fy.filter(y, timestampSec, minCutoff, beta),
      this.fz.filter(z, timestampSec, minCutoff, beta),
    ];
  }

  public reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}
