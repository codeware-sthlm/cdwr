import { EDIT_BADGE_MS } from '@codeware/app-cms/util/collab';

import { createEditBadges } from './edit-badges';

describe('createEditBadges', () => {
  it('says a peer is editing the focused field for the badge window', () => {
    const badges = createEditBadges();
    badges.record('ann', 'title', 1000);
    expect(badges.isEditing('ann', 'title', 1000)).toBe(true);
    expect(badges.isEditing('ann', 'title', 1000 + EDIT_BADGE_MS)).toBe(true);
    expect(badges.isEditing('ann', 'title', 1001 + EDIT_BADGE_MS)).toBe(false);
  });

  it('is renewed by a later edit', () => {
    const badges = createEditBadges();
    badges.record('ann', 'title', 1000);
    badges.record('ann', 'title', 5000);
    expect(badges.isEditing('ann', 'title', 9000)).toBe(true);
  });

  it('matches the focused field, and nothing else', () => {
    const badges = createEditBadges();
    badges.record('ann', 'meta.title', 1000);
    expect(badges.isEditing('ann', 'meta.title', 1000)).toBe(true);
    expect(badges.isEditing('ann', 'meta', 1000)).toBe(true);
    expect(badges.isEditing('ann', 'meta.titleExtra', 1000)).toBe(false);
    expect(badges.isEditing('ann', 'title', 1000)).toBe(false);
    expect(badges.isEditing('ann', null, 1000)).toBe(false);
    expect(badges.isEditing('bob', 'meta.title', 1000)).toBe(false);
  });
});
