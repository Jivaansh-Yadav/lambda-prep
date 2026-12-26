import { describe, expect, it } from "vitest";
import { PdfRenderQueue } from "./pdf-render-queue";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("PdfRenderQueue", () => {
  it("runs at most maxConcurrent jobs and prioritizes pages closest to activePage", async () => {
    const queue = new PdfRenderQueue(1);
    queue.setActivePage(5);

    const started: number[] = [];
    const gates = new Map<number, ReturnType<typeof deferred>>();

    const makeJob = (page: number) => async () => {
      started.push(page);
      const gate = deferred();
      gates.set(page, gate);
      await gate.promise;
    };

    queue.enqueue(1, makeJob(1));
    // Page 1 starts immediately since queue was idle.
    expect(started).toEqual([1]);

    queue.enqueue(9, makeJob(9)); // dist 4
    queue.enqueue(5, makeJob(5)); // dist 0 (should go next!)
    queue.enqueue(4, makeJob(4)); // dist 1
    expect(queue.runningCount).toBe(1);
    expect(queue.pendingCount).toBe(3);

    gates.get(1)!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([1, 5]);

    gates.get(5)!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([1, 5, 4]);

    gates.get(4)!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([1, 5, 4, 9]);

    gates.get(9)!.resolve();
    await Promise.resolve();
  });

  it("aborts stale pending jobs when re-enqueuing the same page", async () => {
    const queue = new PdfRenderQueue(1);
    const gate = deferred();
    queue.enqueue(1, async () => {
      await gate.promise;
    });

    let staleRan = false;
    let freshRan = false;
    let staleAborted = false;

    queue.enqueue(2, async (signal) => {
      if (signal.aborted) {
        staleAborted = true;
        return;
      }
      staleRan = true;
    });

    queue.enqueue(2, async () => {
      freshRan = true;
    });

    expect(queue.pendingCount).toBe(1);
    gate.resolve();
    await new Promise((r) => setTimeout(r, 10));

    expect(staleRan).toBe(false);
    expect(freshRan).toBe(true);
    // Replaced job was aborted before execution.
    expect(staleAborted).toBe(false);
  });

  it("cancels jobs cleanly via returned disposer and clear()", async () => {
    const queue = new PdfRenderQueue(1);
    const gate = deferred();
    queue.enqueue(1, async () => {
      await gate.promise;
    });

    let cancelledRan = false;
    const dispose = queue.enqueue(3, async () => {
      cancelledRan = true;
    });
    dispose();
    expect(queue.pendingCount).toBe(0);

    queue.enqueue(4, async () => {
      cancelledRan = true;
    });
    queue.clear();
    expect(queue.pendingCount).toBe(0);

    gate.resolve();
    await new Promise((r) => setTimeout(r, 10));
    expect(cancelledRan).toBe(false);
  });
});
