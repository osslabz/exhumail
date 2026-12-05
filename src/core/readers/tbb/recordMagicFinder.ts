import { elementAt } from '../../indexedAccess';
import { indexOfPattern } from '../byteCursor';
import { TBB_RECORD_MAGIC } from './magic';

/** Finds record magics in overlapping stretches of a file while searching each byte once. */
export class RecordMagicFinder {
  /** Every magic that starts below this, and not below the last window, is in `starts`. */
  private searchedUpTo = 0;
  private readonly starts: number[] = [];

  /** How many magic starts the finder holds; dropping those behind the window keeps this bounded. */
  get knownStartCount(): number {
    return this.starts.length;
  }

  /** Whether a record magic starts in [from, to). `window` holds the file from `windowOffset` to three bytes past `to`, or to its end; no later call has a lower `windowOffset`. */
  startsWithin(
    window: Uint8Array,
    windowOffset: number,
    { from, to }: { from: number; to: number },
  ): boolean {
    this.starts.splice(0, this.firstStartAtOrAfter(windowOffset));
    this.searchedUpTo = Math.max(this.searchedUpTo, windowOffset);
    const known = this.starts[this.firstStartAtOrAfter(from)];
    if (known !== undefined) return known < to;
    while (this.searchedUpTo < to) {
      const found = indexOfPattern(
        window.subarray(
          this.searchedUpTo - windowOffset,
          to - windowOffset + TBB_RECORD_MAGIC.length - 1,
        ),
        TBB_RECORD_MAGIC,
      );
      if (found === -1) {
        this.searchedUpTo = to;
        return false;
      }
      const start = this.searchedUpTo + found;
      this.starts.push(start);
      this.searchedUpTo = start + 1;
      if (start >= from) return true;
    }
    return false;
  }

  private firstStartAtOrAfter(position: number): number {
    let low = 0;
    let high = this.starts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (elementAt(this.starts, middle) < position) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
