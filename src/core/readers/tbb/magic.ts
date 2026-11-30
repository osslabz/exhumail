export const TBB_FILE_HEADER_LENGTH = 0x0c08;
export const TBB_FILE_SIGNATURE = Uint8Array.of(0x20, 0x06, 0x79, 0x19);
export const TBB_FILE_MAGIC = Uint8Array.of(
  ...TBB_FILE_SIGNATURE,
  TBB_FILE_HEADER_LENGTH & 0xff,
  TBB_FILE_HEADER_LENGTH >> 8,
);
export const TBB_RECORD_MAGIC = Uint8Array.of(0x21, 0x09, 0x70, 0x19);

export function hasTbbFileMagic(head: Uint8Array): boolean {
  return (
    head.length >= TBB_FILE_MAGIC.length &&
    TBB_FILE_MAGIC.every((byte, i) => head[i] === byte)
  );
}
