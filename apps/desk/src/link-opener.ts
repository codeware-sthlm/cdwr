/** Opens http links through `open`; returns a function that stops doing so. */
export const openLinks = (
  doc: Document,
  open: (href: string) => void
): (() => void) => {
  // Links open in the system browser in Tauri, in a new tab elsewhere.
  // Listens in the capture phase so a stopped click still opens
  const onClick = (event: MouseEvent): void => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href^="http"]')
        : null;
    if (!link) return;
    event.preventDefault();
    open(link.href);
  };
  doc.addEventListener('click', onClick, { capture: true });
  return () => doc.removeEventListener('click', onClick, { capture: true });
};
