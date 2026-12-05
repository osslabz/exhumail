export type FolderMismatch =
  /** A folder picked for the open archive that isn't its own. */
  | { kind: 'other-folder' }
  /** A folder picked for the open archive with its name but other mailboxes, which may be its own after a compaction. */
  | { kind: 'other-mailboxes' }
  /** A folder opened from the start screen whose name a remembered archive has, with other mailboxes. */
  | { kind: 'same-name'; rootName: string };

export interface FolderMismatchText {
  question: string;
  decline: string;
  accept: string;
}

export function describeFolderMismatch(
  mismatch: FolderMismatch,
): FolderMismatchText {
  switch (mismatch.kind) {
    case 'other-folder':
      return {
        question:
          "This folder isn't the one this archive was made from. Use it anyway?",
        decline: 'Cancel',
        accept: 'Use this folder',
      };
    case 'other-mailboxes':
      return {
        question:
          "This folder has the archive's name, but some of its mailboxes are smaller or gone. Use it for this archive?",
        decline: 'Cancel',
        accept: 'Use this folder',
      };
    case 'same-name':
      return {
        question: `Exhumail remembers a folder named ${mismatch.rootName.normalize('NFC')} with other mailboxes. Update that archive from this folder, or keep both?`,
        decline: 'Keep both',
        accept: 'Update archive',
      };
  }
}
