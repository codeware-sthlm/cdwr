'use client';

import { useEffect, useState } from 'react';

/**
 * The id of the heading the reader is at: the topmost one in the upper part
 * of the viewport, or else the last one scrolled past.
 *
 * @param ids - Heading ids in reading order
 */
export function useActiveHeading(ids: Array<string>): string | undefined {
  const [active, setActive] = useState<string | undefined>();
  const key = ids.join('\n');

  useEffect(() => {
    const list = key ? key.split('\n') : [];
    const elements = list
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null);
    if (!elements.length || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const visible = new Set<string>();

    const update = () => {
      const top = elements.find((element) => visible.has(element.id));
      if (top) {
        setActive(top.id);
        return;
      }
      const passed = elements.filter(
        (element) => element.getBoundingClientRect().top < 0
      );
      // Above the first heading, nothing is current
      setActive(passed[passed.length - 1]?.id);
    };

    // Only the upper 30% of the viewport counts as "in view"
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const { id } = entry.target;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        update();
      },
      { rootMargin: '0px 0px -70% 0px' }
    );
    for (const element of elements) observer.observe(element);

    return () => observer.disconnect();
  }, [key]);

  // A heading of the page before stays out until the observer has answered
  return active && ids.includes(active) ? active : undefined;
}
