/**
 * Lightweight priority render queue modeled after Firefox PDF.js's
 * `PDFRenderingQueue`.
 *
 * Ensures zooming or fast scrolling never triggers all mounted pages to
 * rasterize simultaneously on the CPU:
 * - Current / closest pages render first
 * - Bounded concurrency (`1` on low-end devices, `2` on desktop)
 * - Re-enqueuing the same page replaces any stale pending job cleanly
 */

export interface PdfRenderTaskEntry {
  pageNumber: number;
  run: (signal: AbortSignal) => Promise<void>;
}

interface InternalJob extends PdfRenderTaskEntry {
  controller: AbortController;
  seq: number;
}

export class PdfRenderQueue {
  private readonly maxConcurrent: number;
  private activePage = 1;
  private seq = 0;
  private readonly pending = new Map<number, InternalJob>();
  private readonly running = new Map<number, InternalJob>();

  constructor(maxConcurrent = 1) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
  }

  /** Updates the visible focal page so queued jobs re-prioritize immediately. */
  setActivePage(pageNumber: number): void {
    if (Number.isFinite(pageNumber) && pageNumber >= 1) {
      this.activePage = Math.floor(pageNumber);
    }
  }

  /** Queues a render job for `pageNumber`, replacing any stale queued job for it. */
  enqueue(pageNumber: number, run: (signal: AbortSignal) => Promise<void>): () => void {
    const prevPending = this.pending.get(pageNumber);
    if (prevPending) {
      prevPending.controller.abort();
      this.pending.delete(pageNumber);
    }
    const prevRunning = this.running.get(pageNumber);
    if (prevRunning) {
      prevRunning.controller.abort();
    }

    const job: InternalJob = {
      pageNumber,
      run,
      controller: new AbortController(),
      seq: (this.seq += 1),
    };
    this.pending.set(pageNumber, job);
    this.pump();

    return () => {
      const queued = this.pending.get(pageNumber);
      if (queued && queued.seq === job.seq) {
        queued.controller.abort();
        this.pending.delete(pageNumber);
      }
      const active = this.running.get(pageNumber);
      if (active && active.seq === job.seq) {
        active.controller.abort();
      }
    };
  }

  /** Cancels any pending or active work for a specific page. */
  cancel(pageNumber: number): void {
    const queued = this.pending.get(pageNumber);
    if (queued) {
      queued.controller.abort();
      this.pending.delete(pageNumber);
    }
    const active = this.running.get(pageNumber);
    if (active) {
      active.controller.abort();
    }
  }

  /** Aborts and clears all queued and in-flight jobs (used on file switch/unmount). */
  clear(): void {
    for (const job of this.pending.values()) {
      job.controller.abort();
    }
    this.pending.clear();
    for (const job of this.running.values()) {
      job.controller.abort();
    }
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  get runningCount(): number {
    return this.running.size;
  }

  private pickNext(): InternalJob | null {
    let best: InternalJob | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const job of this.pending.values()) {
      // Do not run two versions of the same page concurrently.
      if (this.running.has(job.pageNumber)) continue;
      const dist = Math.abs(job.pageNumber - this.activePage);
      if (dist < bestDist || (dist === bestDist && best && job.seq > best.seq)) {
        best = job;
        bestDist = dist;
      }
    }
    return best;
  }

  private pump(): void {
    while (this.running.size < this.maxConcurrent) {
      const next = this.pickNext();
      if (!next) break;
      this.pending.delete(next.pageNumber);
      this.running.set(next.pageNumber, next);
      void this.execute(next);
    }
  }

  private async execute(job: InternalJob): Promise<void> {
    try {
      if (!job.controller.signal.aborted) {
        await job.run(job.controller.signal);
      }
    } finally {
      const current = this.running.get(job.pageNumber);
      if (current && current.seq === job.seq) {
        this.running.delete(job.pageNumber);
      }
      this.pump();
    }
  }
}
