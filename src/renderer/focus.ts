const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Move focus within a modal so Tab cannot reach the page behind it. */
export function trapTabKey(event: KeyboardEvent, container: HTMLElement | undefined): void {
  if (container === undefined) {
    return;
  }
  const focusable = [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (first === undefined || last === undefined) {
    event.preventDefault();
    return;
  }

  const active = document.activeElement;
  const outside = !(active instanceof Node) || !container.contains(active);
  if (event.shiftKey) {
    if (outside || active === first) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (outside || active === last) {
    event.preventDefault();
    first.focus();
  }
}

/** True when a form control is present but disabled, so focusing it would be lost. */
export function matchesDisabled(element: HTMLElement): boolean {
  return element.matches(":disabled");
}
