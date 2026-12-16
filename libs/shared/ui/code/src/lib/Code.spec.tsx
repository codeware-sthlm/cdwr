import { render } from '@testing-library/react';

import { Code } from './Code';

/** The token classes drawn for `code`, such as `token comment` */
const tokenClasses = (language: string, code: string) =>
  Array.from(
    render(<Code language={language} code={code} />).container.querySelectorAll(
      'span.token'
    )
  ).map((span) => span.className);

describe('Code', () => {
  it('highlights bash comments', () => {
    expect(tokenClasses('bash', 'echo $HOME # hi')).toContain('token comment');
  });

  it('highlights json', () => {
    const classes = tokenClasses('json', '{ "name": "cdwr", "count": 2 }');

    expect(classes.some((c) => c !== 'token plain')).toBe(true);
  });

  it('highlights yaml', () => {
    const classes = tokenClasses('yaml', 'name: cdwr\ncount: 2\n');

    expect(classes.some((c) => c !== 'token plain')).toBe(true);
  });
});
