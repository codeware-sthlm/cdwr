import { platform } from '../platform';

import { clickSnooze, openTicket, sheetActions } from './actions';
import type { Press } from './view/needs-buttons';

/** What a Needs you button or menu item does: the PR's merge, the Copilot request, the snooze and the label go through the sheet's own commands */
export const press = (p: Press): void => {
  switch (p.kind) {
    case 'merge':
      sheetActions.wait.pr(p.ticket, 'merge', p.host, p.pr);
      return;
    case 'copilot':
      sheetActions.wait.pr(p.ticket, 'copilot', p.host, p.pr);
      return;
    case 'snooze':
      clickSnooze(p.ticket, p.snooze);
      return;
    case 'label':
      sheetActions.wait.label(p.ticket);
      return;
    case 'url':
      void platform.openUrl(p.url);
      return;
    case 'ticket':
      openTicket(p.ticket);
      return;
  }
};
