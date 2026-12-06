import type { Action } from 'svelte/action';
import { placeTooltip } from './placeTooltip';

export const TOOLTIP_DELAY_MS = 400;

let element: HTMLDivElement | undefined;
let owner: HTMLElement | undefined;
let pending: ReturnType<typeof setTimeout> | undefined;

function sharedElement(): HTMLDivElement {
  if (!element) {
    element = document.createElement('div');
    element.className = 'tooltip';
    element.popover = 'manual';
    element.setAttribute('aria-hidden', 'true');
    element.dataset.testid = 'tooltip';
    document.body.append(element);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideCurrent();
    });
  }
  return element;
}

function hideCurrent() {
  clearTimeout(pending);
  if (!owner || !element) return;
  owner = undefined;
  element.hidePopover();
}

function fillContent(tip: HTMLElement, text: string, keys: string | null) {
  tip.replaceChildren(text);
  if (keys) {
    const kbd = document.createElement('kbd');
    kbd.textContent = keys;
    tip.append(kbd);
  }
}

export interface TooltipOptions {
  /** Shown in place of the node's aria-label. */
  text?: string;
  /** Shows only while the node's own text is cut off. */
  onlyWhenTruncated?: boolean;
  /** Keyboard focus on the closest ancestor matching this selector also shows it. */
  focusWithin?: string;
}

export const tooltip: Action<HTMLElement, TooltipOptions | undefined> = (
  node,
  options = {},
) => {
  const focusAncestor = options.focusWithin
    ? node.closest<HTMLElement>(options.focusWithin)
    : null;
  const focusTargets = focusAncestor ? [node, focusAncestor] : [node];

  function show() {
    const text = options.text ?? node.getAttribute('aria-label');
    if (!text) return;
    if (options.onlyWhenTruncated && node.scrollWidth <= node.clientWidth) {
      return;
    }
    const tip = sharedElement();
    owner = node;
    tip.dir = node.dir;
    fillContent(tip, text, node.getAttribute('aria-keyshortcuts'));
    tip.showPopover();
    const { top, left, side } = placeTooltip(
      node.getBoundingClientRect(),
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
    tip.dataset.side = side;
  }

  function hide() {
    if (owner === node) hideCurrent();
    else clearTimeout(pending);
  }

  function onPointerEnter() {
    clearTimeout(pending);
    pending = setTimeout(show, TOOLTIP_DELAY_MS);
  }

  function onFocus(event: FocusEvent) {
    if (
      event.target instanceof Element &&
      event.target.matches(':focus-visible')
    ) {
      show();
    }
  }

  node.addEventListener('pointerenter', onPointerEnter);
  node.addEventListener('pointerleave', hide);
  node.addEventListener('pointerdown', hide);
  for (const target of focusTargets) {
    target.addEventListener('focus', onFocus);
    target.addEventListener('blur', hide);
  }

  return {
    destroy() {
      hide();
      node.removeEventListener('pointerenter', onPointerEnter);
      node.removeEventListener('pointerleave', hide);
      node.removeEventListener('pointerdown', hide);
      for (const target of focusTargets) {
        target.removeEventListener('focus', onFocus);
        target.removeEventListener('blur', hide);
      }
    },
  };
};
