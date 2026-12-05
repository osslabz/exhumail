import { describe, expect, it, vi } from 'vitest';
import { blockStrayDrop } from '../../../../src/ui/folderAccess/strayDrop.ts';

type DragEventLike = Parameters<typeof blockStrayDrop>[0];

function dragEvent({
  defaultPrevented = false,
  types = ['Files'],
}: { defaultPrevented?: boolean; types?: string[] } = {}) {
  return {
    defaultPrevented,
    dataTransfer: { types, dropEffect: 'copy' },
    preventDefault: vi.fn(),
  } as unknown as DragEventLike & {
    dataTransfer: DataTransfer;
    preventDefault: ReturnType<typeof vi.fn>;
  };
}

describe('blockStrayDrop', () => {
  it('cancels a file drag that no drop target took and shows it cannot drop', () => {
    const event = dragEvent();

    blockStrayDrop(event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.dataTransfer.dropEffect).toBe('none');
  });

  it('leaves a drag a drop target already took', () => {
    const event = dragEvent({ defaultPrevented: true });

    blockStrayDrop(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.dataTransfer.dropEffect).toBe('copy');
  });

  it('cancels an image dragged from another page, which carries a file and its link', () => {
    const event = dragEvent({ types: ['Files', 'text/uri-list'] });

    blockStrayDrop(event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.dataTransfer.dropEffect).toBe('none');
  });

  it('leaves drags without files alone', () => {
    const event = dragEvent({ types: ['text/plain'] });

    blockStrayDrop(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.dataTransfer.dropEffect).toBe('copy');
  });

  it('ignores an event without data', () => {
    const event = { ...dragEvent(), dataTransfer: null };

    blockStrayDrop(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
