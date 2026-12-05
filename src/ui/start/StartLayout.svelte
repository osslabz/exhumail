<script lang="ts">
  import type { Snippet } from 'svelte';
  import logoUrl from '../../../public/icon.svg';

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

<main>
  <header>
    <img
      class="logo"
      data-testid="start-logo"
      src={logoUrl}
      alt=""
      width="96"
      height="96"
    />
    <h1>Exhumail</h1>
    <p class="tagline muted" data-testid="start-tagline">
      Read and search your old mail archives, right in your browser.
    </p>
  </header>

  {@render children()}
</main>

<style>
  main {
    max-width: 42rem;
    margin: 0 auto;
    padding: 2rem 1rem;
  }

  header {
    text-align: center;
  }

  .logo {
    display: block;
    margin: 0 auto 0.5rem;
    max-width: 100%;
    height: auto;
  }

  h1 {
    margin: 0;
  }

  .tagline {
    margin: 0.5rem 0 0;
    font-size: var(--text-lg);
  }
</style>
