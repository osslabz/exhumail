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

export const tooltip: Action<HTMLElement> = (node) => {
  function show() {
    const text = node.getAttribute('aria-label');
    if (!text) return;
    const tip = sharedElement();
    owner = node;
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

  function onFocus() {
    if (node.matches(':focus-visible')) show();
  }

  node.addEventListener('pointerenter', onPointerEnter);
  node.addEventListener('pointerleave', hide);
  node.addEventListener('pointerdown', hide);
  node.addEventListener('focus', onFocus);
  node.addEventListener('blur', hide);

  return {
    destroy() {
      hide();
      node.removeEventListener('pointerenter', onPointerEnter);
      node.removeEventListener('pointerleave', hide);
      node.removeEventListener('pointerdown', hide);
      node.removeEventListener('focus', onFocus);
      node.removeEventListener('blur', hide);
    },
  };
};
