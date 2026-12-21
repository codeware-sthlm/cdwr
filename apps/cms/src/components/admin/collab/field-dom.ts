const FIELD_PREFIX = 'field-';

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The field path of the innermost field the element is in, read from the
 * `field-<path>` DOM id Payload gives each field (`.` is written `__`).
 */
export const pathFromElement = (
  el: Element | null,
  root?: Element | null
): string | null => {
  if (!el || typeof el.closest !== 'function') return null;
  const match = el.closest(`[id^="${FIELD_PREFIX}"]`);
  if (!match || (root && !root.contains(match))) return null;
  const path = match.id.slice(FIELD_PREFIX.length).replaceAll('__', '.');
  return path || null;
};

/** The box a field is measured by: its wrapper, else the element itself. */
const boxOf = (el: Element): Element => el.closest('.field-type') ?? el;

/** The box of the field at `path`, or null when it is not in the DOM. */
export const fieldBox = (
  path: string,
  doc: Document = document
): Element | null => {
  const el = doc.getElementById(FIELD_PREFIX + path.replaceAll('.', '__'));
  return el ? boxOf(el) : null;
};

/**
 * The box of the field an element is in, by the same rule as `fieldBox`, so
 * the sender and the receiver measure the same box.
 */
export const boxForElement = (el: Element | null): Element | null => {
  if (!el || typeof el.closest !== 'function') return null;
  const match = el.closest(`[id^="${FIELD_PREFIX}"]`);
  return match ? boxOf(match) : null;
};

/** A point as a fraction of the box, clamped to 0..1. */
export const relativePoint = (
  box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  clientX: number,
  clientY: number
): { x: number; y: number } => ({
  x: box.width > 0 ? clamp01((clientX - box.left) / box.width) : 0,
  y: box.height > 0 ? clamp01((clientY - box.top) / box.height) : 0
});
