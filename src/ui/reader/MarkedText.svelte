<script lang="ts">
  import type { TextSegment } from './textSegments';

  interface Props {
    segments: readonly TextSegment[];
  }

  const { segments }: Props = $props();
</script>

<!-- The reader renders it inside a <pre>, so whitespace between its nodes would show in the text. -->
<!-- prettier-ignore -->
{#each segments as segment, index (index)}{#if segment.marked}<mark>{segment.text}</mark>{:else}{segment.text}{/if}{/each}
