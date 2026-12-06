/**
 * Fixed object pool. Every slot is allocated once at construction.
 * `offPool` is `allocated - live - free` and stays 0 when every slot is either
 * in use or on the free list (AC-INF-11).
 */

export interface PoolCensus {
  live: number;
  free: number;
  allocated: number;
  offPool: number;
}

export class ObjectPool<T extends object> {
  private readonly free: T[] = [];
  private readonly freeSet = new Set<T>();
  readonly capacity: number;

  constructor(capacity: number, create: () => T) {
    this.capacity = capacity;
    for (let i = 0; i < capacity; i++) {
      const slot = create();
      this.free.push(slot);
      this.freeSet.add(slot);
    }
  }

  acquire(): T | null {
    const slot = this.free.pop();
    if (!slot) {
      return null;
    }
    this.freeSet.delete(slot);
    return slot;
  }

  /** A second release of the same slot is ignored so a compact pass cannot duplicate it. */
  release(slot: T): void {
    if (this.freeSet.has(slot)) {
      return;
    }
    this.free.push(slot);
    this.freeSet.add(slot);
  }

  get freeCount(): number {
    return this.free.length;
  }

  /** `live` is the caller's in-use count (the array that holds checked-out slots). */
  census(live: number): PoolCensus {
    const free = this.free.length;
    return {
      live,
      free,
      allocated: this.capacity,
      offPool: this.capacity - live - free,
    };
  }
}
