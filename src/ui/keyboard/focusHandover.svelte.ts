import { untrack } from 'svelte';

/** Calls `restore` after a change of `watch` removed or hid the element holding focus; call during component setup. */
export function handOverFocus<T>(
  watch: () => T,
  holdsFocus: (watched: T) => boolean,
  restore: () => void,
): void {
  let focusLost = false;

  // Before the DOM update, while the element that goes away still holds the focus.
  $effect.pre(() => {
    const watched = watch();
    untrack(() => {
      focusLost = holdsFocus(watched);
    });
  });

  $effect(() => {
    watch();
    untrack(() => {
      if (!focusLost) return;
      focusLost = false;
      restore();
    });
  });
}
