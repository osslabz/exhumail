import { describe, expect, it } from 'vitest';
import { TBB_RECORD_MAGIC } from '../../../../../src/core/readers/tbb/magic';
import { RecordMagicFinder } from '../../../../../src/core/readers/tbb/recordMagicFinder';

const MAGICS = 1024;
const WINDOW = 64;
const STEP = 32;

describe('RecordMagicFinder', () => {
  it('holds no more starts than fit in one window', () => {
    const file = new Uint8Array(MAGICS * TBB_RECORD_MAGIC.length);
    for (let at = 0; at < file.length; at += TBB_RECORD_MAGIC.length) {
      file.set(TBB_RECORD_MAGIC, at);
    }
    const finder = new RecordMagicFinder();

    for (
      let windowOffset = 0;
      windowOffset + WINDOW <= file.length;
      windowOffset += STEP
    ) {
      const to = windowOffset + WINDOW - TBB_RECORD_MAGIC.length + 1;
      const window = file.subarray(
        windowOffset,
        to + TBB_RECORD_MAGIC.length - 1,
      );
      expect(
        finder.startsWithin(
          window,
          windowOffset,
          to - TBB_RECORD_MAGIC.length,
          to,
        ),
      ).toBe(true);
      expect(finder.knownStartCount).toBeLessThanOrEqual(
        WINDOW / TBB_RECORD_MAGIC.length,
      );
    }
  });
});
