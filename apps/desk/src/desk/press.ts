import { platform } from '../platform';

import {
  clickLabel,
  clickPr,
  clickSnooze,
  dismissGap,
  openTicket,
  restoreGap
} from './actions';
import type { Press } from './view/needs-buttons';

/** What a Needs you button or menu item does: the PR's merge, the Copilot request, the snooze and the label go through the desk's commands */
export const press = (p: Press): void => {
  switch (p.kind) {
    case 'merge':
      clickPr(p.ticket, 'merge', p.host, p.pr);
      return;
    case 'copilot':
      clickPr(p.ticket, 'copilot', p.host, p.pr);
      return;
    case 'snooze':
      clickSnooze(p.ticket, p.snooze);
      return;
    case 'wake':
      clickSnooze(p.ticket, null);
      return;
    case 'gap-dismiss':
      dismissGap(p.gap, p.note);
      return;
    case 'gap-restore':
      restoreGap(p.gap);
      return;
    case 'label':
      clickLabel(p.ticket);
      return;
    case 'url':
      void platform.openUrl(p.url);
      return;
    case 'ticket':
      openTicket(p.ticket);
      return;
  }
};
