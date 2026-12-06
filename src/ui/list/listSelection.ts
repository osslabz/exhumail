import type { MessageRow } from '../../core/query/searchMessages';
import { moveSelection, type ListMove } from './listNavigation';
import { PAGE_SIZE } from './messageListModel';
import type { RowRange } from './visibleRange';

// How far around the last selected index the selected message is looked for.
const SELECTION_SEARCH_ROWS = 2 * PAGE_SIZE;

export interface SelectableRows {
  /** Rows in the list; 0 while unknown. */
  readonly total: number;
  rowAt(index: number): MessageRow | undefined;
  load(visible: RowRange): Promise<void>;
}

export class ListSelection {
  private selectedId: number | null = null;
  private lastIndex: number | null = null;
  private pendingTarget: number | null = null;
  private moveCount = 0;

  constructor(private readonly rows: SelectableRows) {}

  get id(): number | null {
    return this.selectedId;
  }

  /** Where the selected row was last seen; null without a selection or after forgetIndex(). */
  get index(): number | null {
    return this.lastIndex;
  }

  select(id: number, index: number): void {
    this.selectedId = id;
    this.lastIndex = index;
  }

  /** Nothing is selected any more; a pending move selects nothing. */
  clear(): void {
    this.selectedId = null;
    this.lastIndex = null;
    this.pendingTarget = null;
    this.moveCount++;
  }

  /** The list shows another filter, so the selected row's index means nothing any more. */
  forgetIndex(): void {
    this.lastIndex = null;
  }

  /** Selects the target row once loaded; resolves to its index, or undefined after a later move or if it is missing. */
  async move(
    direction: ListMove,
    pageRows: number,
    visible: RowRange,
  ): Promise<number | undefined> {
    // A key pressed while an earlier move still loads continues from that move's target.
    const from =
      this.pendingTarget ?? this.indexOfSelected(visible) ?? this.lastIndex;
    const target = moveSelection(from, direction, this.rows.total, pageRows);
    if (target === null) return undefined;
    this.pendingTarget = target;
    const thisMove = ++this.moveCount;
    const row = await this.loadRow(target);
    if (thisMove !== this.moveCount) return undefined;
    this.pendingTarget = null;
    if (!row) return undefined;
    this.select(row.id, target);
    return target;
  }

  /** Rows the selected row moved, searched within SELECTION_SEARCH_ROWS of where it was last seen; 0 if not found. */
  followSelectedRow(): number {
    if (this.selectedId === null || this.lastIndex === null) return 0;
    const found = this.findLoaded(this.selectedId, this.nearLastIndex());
    if (found === null || found === this.lastIndex) return 0;
    const shift = found - this.lastIndex;
    this.lastIndex = found;
    return shift;
  }

  private indexOfSelected(visible: RowRange): number | null {
    if (this.selectedId === null) return null;
    if (this.lastIndex !== null) {
      const near = this.findLoaded(this.selectedId, this.nearLastIndex());
      if (near !== null) return near;
    }
    return this.findLoaded(this.selectedId, visible);
  }

  private nearLastIndex(): RowRange {
    const center = this.lastIndex ?? 0;
    return {
      start: center - SELECTION_SEARCH_ROWS,
      end: center + SELECTION_SEARCH_ROWS,
    };
  }

  private findLoaded(id: number, { start, end }: RowRange): number | null {
    const last = Math.min(this.rows.total, end);
    for (let i = Math.max(0, start); i < last; i++) {
      if (this.rows.rowAt(i)?.id === id) return i;
    }
    return null;
  }

  // A refresh can replace the generation while the page loads, so the page is asked for once more.
  private async loadRow(index: number): Promise<MessageRow | undefined> {
    for (let attempt = 0; attempt < 2 && !this.rows.rowAt(index); attempt++) {
      await this.rows.load({ start: index, end: index + 1 });
    }
    return this.rows.rowAt(index);
  }
}
