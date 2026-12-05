/** Cancels a file drag or drop that no drop target took, so the browser does not open the file and leave the app. */
export function blockStrayDrop(
  event: Pick<
    DragEvent,
    'defaultPrevented' | 'dataTransfer' | 'preventDefault'
  >,
): void {
  const { dataTransfer } = event;
  if (event.defaultPrevented || !dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dataTransfer.dropEffect = 'none';
}
