import type { RoomTransport } from '../net/roomTransport';

const format = (n: number | null | undefined, decimals = 0) =>
  n == null ? '—' : n.toFixed(decimals);

/** Samples unclamped display times. No per-frame layout or sorting. */
export class PerformancePanel {
  private readonly panel = document.getElementById('performance-panel')!;
  private readonly rows = this.panel.querySelectorAll('dd');
  private samples: number[] = [];
  private elapsed = 0;
  private fps = 0;
  private p95 = 0;
  private inputToRenderMs: number | null = null;

  constructor() {
    this.panel.hidden = new URLSearchParams(location.search).get('perf') !== '1';
    window.addEventListener('keydown', this.toggle);
  }

  private toggle = (e: KeyboardEvent) => {
    if (e.code !== 'F3' || e.repeat) return;
    e.preventDefault();
    this.panel.hidden = !this.panel.hidden;
  };

  metrics() {
    return { fps: this.fps, frameP95Ms: this.p95, inputToRenderMs: this.inputToRenderMs };
  }

  update(delta: number, now: number, transport: RoomTransport, calls: number, inputAt: number | null): void {
    if (document.hidden || delta <= 0) return;
    if (transport.session.localRole !== 'B' || !transport.isSimActive()) this.inputToRenderMs = null;
    else if (inputAt !== null && now >= inputAt) this.inputToRenderMs = now - inputAt;
    this.samples.push(delta);
    this.elapsed += delta;
    if (this.elapsed < 500) return;
    this.fps = 1000 * this.samples.length / this.elapsed;
    this.samples.sort((a, b) => a - b);
    this.p95 = this.samples[Math.ceil(this.samples.length * 0.95) - 1];
    this.samples.length = this.elapsed = 0;
    if (this.panel.hidden) return;
    const net = transport.metrics?.(now);
    const values = [
      format(this.fps), format(this.p95, 1), String(calls),
      format(net?.rttMs), format(net?.jitterMs, 1), format(net?.snapshotHz),
      format(net?.snapshotAgeMs), format(net?.predictionError, 3),
      format(net?.pendingInputs), format(net?.serverTickMs, 3),
      format(this.inputToRenderMs, 1),
    ];
    this.rows.forEach((row, i) => {
      if (row.textContent !== values[i]) row.textContent = values[i];
    });
  }

  dispose(): void {
    window.removeEventListener('keydown', this.toggle);
    this.panel.hidden = true;
  }
}
