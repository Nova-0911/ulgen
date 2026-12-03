// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A set of non-negative integer ids stored as sorted, disjoint, non-adjacent
 * inclusive ranges. Exchange trade ids are contiguous, so a long live stream
 * collapses to one range: memory stays tiny and the common append is O(1).
 */
export class IdRangeSet {
  /** Flattened [lo0, hi0, lo1, hi1, ...], sorted ascending. */
  private r: number[] = [];

  get rangeCount(): number {
    return this.r.length / 2;
  }

  has(id: number): boolean {
    const i = this.indexOfRangeAtOrBefore(id);
    return i >= 0 && id <= this.r[2 * i + 1]!;
  }

  /** Adds `id`. Returns false when it was already present. */
  add(id: number): boolean {
    const r = this.r;
    const n = this.rangeCount;
    // Fast path: extends or follows the last range.
    if (n > 0) {
      const lastHi = r[2 * n - 1]!;
      if (id === lastHi + 1) {
        r[2 * n - 1] = id;
        return true;
      }
      if (id > lastHi + 1) {
        r.push(id, id);
        return true;
      }
    } else {
      r.push(id, id);
      return true;
    }

    const i = this.indexOfRangeAtOrBefore(id); // -1 when id precedes every range
    if (i >= 0 && id <= r[2 * i + 1]!) return false;

    const touchesPrev = i >= 0 && r[2 * i + 1]! + 1 === id;
    const next = i + 1;
    const touchesNext = next < n && r[2 * next]! - 1 === id;

    if (touchesPrev && touchesNext) {
      r[2 * i + 1] = r[2 * next + 1]!;
      r.splice(2 * next, 2);
    } else if (touchesPrev) {
      r[2 * i + 1] = id;
    } else if (touchesNext) {
      r[2 * next] = id;
    } else {
      r.splice(2 * next, 0, id, id);
    }
    return true;
  }

  /** Forgets every id below `floor`. */
  pruneBelow(floor: number): void {
    const r = this.r;
    let drop = 0;
    while (drop < r.length && r[drop + 1]! < floor) drop += 2;
    if (drop > 0) r.splice(0, drop);
    if (r.length > 0 && r[0]! < floor) r[0] = floor;
  }

  clear(): void {
    this.r = [];
  }

  /** Index of the last range whose lo <= id, or -1. */
  private indexOfRangeAtOrBefore(id: number): number {
    let lo = 0;
    let hi = this.rangeCount - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.r[2 * mid]! <= id) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }
}
