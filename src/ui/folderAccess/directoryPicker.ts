export function supportsDirectoryPicker(): boolean {
  return typeof window.showDirectoryPicker === 'function';
}

/** Resolves to undefined when the user cancels the picker. */
export async function pickDirectory(
  showPicker: NonNullable<Window['showDirectoryPicker']>,
): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    return await showPicker({ mode: 'read' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return undefined;
    }
    throw error;
  }
}
