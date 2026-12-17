/** Stable callback ref that focuses the element once when it mounts. */
export function focusOnMount(el: HTMLElement | null): void {
  el?.focus();
}
