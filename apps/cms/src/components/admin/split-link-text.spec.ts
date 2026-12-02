import { splitLinkText } from './split-link-text';

describe('splitLinkText', () => {
  it('splits around the tagged part', () => {
    expect(splitLinkText('Star on <0>All content</0> to show.')).toEqual({
      before: 'Star on ',
      link: 'All content',
      after: ' to show.'
    });
  });

  it('allows the tag at either end', () => {
    expect(splitLinkText('<0>Go</0>')).toEqual({
      before: '',
      link: 'Go',
      after: ''
    });
  });

  it('is undefined without the tag', () => {
    expect(splitLinkText('Plain text')).toBeUndefined();
  });
});
