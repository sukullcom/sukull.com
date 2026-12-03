/** Kıvılcım parçacıkları: sabit boyutlu havuz, sıfır çöp üretimi. */

const CAPACITY = 1400;

export class Sparks {
  private x = new Float32Array(CAPACITY);
  private y = new Float32Array(CAPACITY);
  private vx = new Float32Array(CAPACITY);
  private vy = new Float32Array(CAPACITY);
  private life = new Float32Array(CAPACITY);
  private maxLife = new Float32Array(CAPACITY);
  private hue = new Float32Array(CAPACITY);
  private size = new Float32Array(CAPACITY);
  private head = 0;
  /** Düşük performans modunda üretilen parçacık sayısını azaltır. */
  density = 1;

  emit(x: number, y: number, count: number, opts: { hue: number; speed?: number; dirX?: number; dirY?: number; spread?: number }): void {
    const n = Math.round(count * this.density);
    const speed = opts.speed ?? 260;
    const spread = opts.spread ?? Math.PI;
    const baseAngle = opts.dirX !== undefined && opts.dirY !== undefined ? Math.atan2(opts.dirY, opts.dirX) : 0;
    const omni = opts.dirX === undefined;
    for (let i = 0; i < n; i++) {
      const k = this.head;
      this.head = (this.head + 1) % CAPACITY;
      const ang = omni ? Math.random() * Math.PI * 2 : baseAngle + (Math.random() - 0.5) * spread;
      const sp = speed * (0.25 + Math.random() * 0.9);
      this.x[k] = x;
      this.y[k] = y;
      this.vx[k] = Math.cos(ang) * sp;
      this.vy[k] = Math.sin(ang) * sp - 40;
      this.maxLife[k] = this.life[k] = 0.35 + Math.random() * 0.75;
      this.hue[k] = opts.hue + (Math.random() - 0.5) * 40;
      this.size[k] = 0.8 + Math.random() * 1.6;
    }
  }

  /** Bir doğru parçası boyunca serpiştir. */
  emitAlong(ax: number, ay: number, bx: number, by: number, count: number, hue: number, speed = 160): void {
    const n = Math.round(count * this.density);
    for (let i = 0; i < n; i++) {
      const t = Math.random();
      this.emit(ax + (bx - ax) * t, ay + (by - ay) * t, 1 / Math.max(this.density, 0.01), { hue, speed });
    }
  }

  update(dt: number): void {
    const drag = Math.pow(0.12, dt);
    for (let k = 0; k < CAPACITY; k++) {
      if (this.life[k] <= 0) continue;
      this.life[k] -= dt;
      this.vx[k] *= drag;
      this.vy[k] = this.vy[k] * drag + 520 * dt;
      this.x[k] += this.vx[k] * dt;
      this.y[k] += this.vy[k] * dt;
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    ctx.lineCap = "round";
    for (let k = 0; k < CAPACITY; k++) {
      const life = this.life[k];
      if (life <= 0) continue;
      const t = life / this.maxLife[k];
      const len = 0.022;
      ctx.strokeStyle = `hsla(${this.hue[k]}, 100%, ${70 + 25 * t}%, ${Math.min(1, t * 1.4)})`;
      ctx.lineWidth = this.size[k] * (0.4 + t);
      ctx.beginPath();
      ctx.moveTo(this.x[k], this.y[k]);
      ctx.lineTo(this.x[k] - this.vx[k] * len, this.y[k] - this.vy[k] * len);
      ctx.stroke();
    }
  }

  clear(): void {
    this.life.fill(0);
  }
}
