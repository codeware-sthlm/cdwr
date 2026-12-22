/** @jest-environment node */
import { GET } from './route';

describe('missing asset route', () => {
  it('answers a bare 404 that crawlers drop', async () => {
    const response = GET();

    expect(response.status).toBe(404);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
  });
});
