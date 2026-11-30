export const TBB_FILE_MAGIC = Uint8Array.of(0x20, 0x06, 0x79, 0x19, 0x08, 0x0c);

export function hasTbbFileMagic(head: Uint8Array): boolean {
  return (
    head.length >= TBB_FILE_MAGIC.length &&
    TBB_FILE_MAGIC.every((byte, i) => head[i] === byte)
  );
}
