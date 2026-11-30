<script lang="ts">
  import type { SplitterBounds, SplitterId } from './paneLayout';

  interface Props {
    id: SplitterId;
    bounds: SplitterBounds;
    controls: string;
    label: string;
    onResize: (width: number) => void;
    onKey: (key: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End') => void;
    onToggle?: () => void;
  }

  const { id, bounds, controls, label, onResize, onKey, onToggle }: Props =
    $props();

  let drag: { startX: number; startWidth: number } | undefined;

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { startX: event.clientX, startWidth: bounds.now };
  }

  function onpointermove(event: PointerEvent) {
    if (drag) onResize(drag.startWidth + event.clientX - drag.startX);
  }

  function onpointerup() {
    drag = undefined;
  }

  function onkeydown(event: KeyboardEvent) {
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'Home':
      case 'End':
        onKey(event.key);
        break;
      case 'Enter':
        if (!onToggle) return;
        onToggle();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
</script>

<!-- A focusable role="separator" is the WAI-ARIA APG window splitter, which Svelte's role table treats as non-interactive. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="splitter"
  data-testid="splitter-{id}"
  role="separator"
  aria-orientation="vertical"
  aria-controls={controls}
  aria-label={label}
  aria-valuenow={bounds.now}
  aria-valuemin={bounds.min}
  aria-valuemax={bounds.max}
  tabindex="0"
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  {onkeydown}
></div>

<style>
  .splitter {
    height: 100%;
    background: var(--border);
    cursor: col-resize;
    touch-action: none;
  }

  .splitter:hover,
  .splitter:focus-visible {
    background: var(--accent);
  }
</style>
