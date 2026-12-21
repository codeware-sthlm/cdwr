/** @jest-environment jsdom */
import {
  boxForElement,
  fieldBox,
  pathFromElement,
  relativePoint
} from './field-dom';

describe('field-dom', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <main id="root">
        <div class="field-type text"><input id="field-name" /></div>
        <div class="field-type blocks" id="field-layout">
          <div id="field-layout__0__title"><span id="deep">x</span></div>
        </div>
      </main>
      <p id="outside">out</p>`;
  });

  describe('pathFromElement', () => {
    it('reads the path of the innermost field', () => {
      expect(pathFromElement(document.getElementById('deep'))).toBe(
        'layout.0.title'
      );
      expect(pathFromElement(document.getElementById('field-name'))).toBe(
        'name'
      );
    });

    it('is null outside any field or for no element', () => {
      expect(pathFromElement(document.getElementById('outside'))).toBeNull();
      expect(pathFromElement(null)).toBeNull();
    });

    it('is null when the field is outside the given root', () => {
      const inner = document.getElementById('field-name');
      expect(pathFromElement(inner, document.getElementById('outside'))).toBe(
        null
      );
      expect(pathFromElement(inner, document.getElementById('root'))).toBe(
        'name'
      );
    });
  });

  describe('fieldBox', () => {
    it('finds the field wrapper', () => {
      expect(fieldBox('name')).toBe(
        document.getElementById('field-name')?.parentElement
      );
    });

    it('uses the element itself when it has no wrapper above', () => {
      expect(fieldBox('layout.0.title')).toBe(
        document.getElementById('field-layout')
      );
    });

    it('is null for a path that is not in the DOM', () => {
      expect(fieldBox('missing')).toBeNull();
    });
  });

  describe('boxForElement', () => {
    it('gives the same box as fieldBox for the same field', () => {
      expect(boxForElement(document.getElementById('deep'))).toBe(
        fieldBox('layout.0.title')
      );
      expect(boxForElement(document.getElementById('field-name'))).toBe(
        fieldBox('name')
      );
    });

    it('is null outside any field', () => {
      expect(boxForElement(document.getElementById('outside'))).toBeNull();
      expect(boxForElement(null)).toBeNull();
    });
  });

  describe('relativePoint', () => {
    const box = { left: 100, top: 50, width: 200, height: 100 };

    it('measures from the box corner', () => {
      expect(relativePoint(box, 200, 100)).toEqual({ x: 0.5, y: 0.5 });
    });

    it('clamps to the box', () => {
      expect(relativePoint(box, 0, 1000)).toEqual({ x: 0, y: 1 });
      expect(relativePoint(box, 900, 0)).toEqual({ x: 1, y: 0 });
    });

    it('gives zero for an empty box', () => {
      expect(relativePoint({ ...box, width: 0, height: 0 }, 5, 5)).toEqual({
        x: 0,
        y: 0
      });
    });
  });
});
