/**
 * One Euro Filter (Casiez et al., 2012).
 *
 * El izleme noktaları kare kare titrer. Sabit bir alçak geçiren filtre ya
 * titremeyi bırakır ya da hızlı harekette gecikme yaratır. One Euro filtresi
 * kesim frekansını hıza göre ayarlar: el yavaşken güçlü yumuşatma (titreme
 * yok), hızlıyken zayıf yumuşatma (gecikme yok). Tele vurma hissi için bu
 * ikisi birlikte şart.
 */
export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastT = 0;

  constructor(
    private minCutoff = 1.2,
    private beta = 0.02,
    private dCutoff = 1.0,
  ) {}

  private static alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  filter(value: number, tMs: number): number {
    if (this.x === null) {
      this.x = value;
      this.lastT = tMs;
      return value;
    }
    const dt = Math.max(1e-3, (tMs - this.lastT) / 1000);
    this.lastT = tMs;

    const rawDx = (value - this.x) / dt;
    const aD = OneEuroFilter.alpha(this.dCutoff, dt);
    this.dx = aD * rawDx + (1 - aD) * this.dx;

    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuroFilter.alpha(cutoff, dt);
    this.x = a * value + (1 - a) * this.x;
    return this.x;
  }
}
