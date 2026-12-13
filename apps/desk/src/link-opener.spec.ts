// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openLinks } from './link-opener';

const stops: (() => void)[] = [];

const setup = (html: string) => {
  document.body.innerHTML = html;
  const open = vi.fn();
  stops.push(openLinks(document, open));
  return open;
};

const click = (selector: string): MouseEvent => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  document.querySelector(selector)?.dispatchEvent(event);
  return event;
};

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.innerHTML = '';
});

describe('openLinks', () => {
  it('opens an http link and cancels the navigation', () => {
    const open = setup('<a href="https://example.com/x">go</a>');
    const event = click('a');
    expect(open).toHaveBeenCalledWith('https://example.com/x');
    expect(event.defaultPrevented).toBe(true);
  });

  it('opens a link whose ancestor stops the click', () => {
    const open = setup(
      '<div id="row"><a href="https://example.com/">go</a></div>'
    );
    document
      .querySelector('#row')
      ?.addEventListener('click', (e) => e.stopPropagation());
    click('a');
    expect(open).toHaveBeenCalledWith('https://example.com/');
  });

  it('ignores a non-http link and a click outside a link', () => {
    const open = setup('<a href="#x">anchor</a><p>text</p>');
    click('a');
    click('p');
    expect(open).not.toHaveBeenCalled();
  });

  it('stops opening once the returned function is called', () => {
    const open = setup('<a href="https://example.com/">go</a>');
    stops.splice(0).forEach((stop) => stop());
    click('a');
    expect(open).not.toHaveBeenCalled();
  });
});
