<script lang="ts">
  import { MESSAGE_FRAME_SANDBOX } from './messageDocument';

  interface Props {
    srcdoc: string;
  }

  const { srcdoc }: Props = $props();
</script>

<iframe
  data-testid="message-body"
  title="Message body"
  sandbox={MESSAGE_FRAME_SANDBOX}
  {srcdoc}
></iframe>

<style>
  iframe {
    flex: 1 1 auto;
    min-height: 24rem;
    width: 100%;
    border: 0;
    /* White in the light theme; the browser paints the light document's own canvas in the dark one. */
    background: var(--bg);
  }
</style>
