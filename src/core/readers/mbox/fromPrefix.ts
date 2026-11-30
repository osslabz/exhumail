const FROM_SPACE = [0x46, 0x72, 0x6f, 0x6d, 0x20];

/** Cheap reject before the full separator check; most body lines fail here. */
export function startsWithFromSpace(line: Uint8Array): boolean {
  return (
    line.length >= FROM_SPACE.length &&
    FROM_SPACE.every((byte, index) => line[index] === byte)
  );
}
