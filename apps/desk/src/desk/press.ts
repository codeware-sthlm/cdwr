import {
  askAbout,
  clickLabel,
  clickPr,
  clickSnooze,
  dismissCommand,
  dismissGap,
  doneItem,
  dropItem,
  openChatThread,
  openExternal,
  openTicket,
  resendCommand,
  restoreGap,
  retryApply,
  sendIdea,
  sendSentryDismiss
} from './actions';
import type { Press } from './view/needs-buttons';

/** What a Needs you button or menu item does: the PR's merge, the Copilot request, the snooze, the label and an idea's Yes or No go through the desk's commands; Done and Drop strike a hand-off line; Ask and a thread link open the chat */
export const press = (p: Press): void => {
  switch (p.kind) {
    case 'merge':
      clickPr(p.ticket, 'merge', p.host, p.pr);
      return;
    case 'copilot':
      clickPr(p.ticket, 'copilot', p.host, p.pr);
      return;
    case 'rerun':
      clickPr(p.ticket, 'rerun', p.host, p.pr);
      return;
    case 'snooze':
      clickSnooze(p.ticket, p.snooze);
      return;
    case 'sentry-snooze':
      clickSnooze(p.ticket, {
        kind: 'sentry',
        eventAt: new Date().toISOString()
      });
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
    case 'idea-accept':
      sendIdea(p.ticket, { kind: 'idea-accept' });
      return;
    case 'idea-decline':
      sendIdea(p.ticket, { kind: 'idea-decline', word: p.word });
      return;
    case 'sentry-dismiss':
      sendSentryDismiss(p.ticket, p.reason);
      return;
    case 'url':
      openExternal(p.url);
      return;
    case 'ticket':
      openTicket(p.ticket);
      return;
    case 'ask':
      askAbout(p.text);
      return;
    case 'chat-thread':
      openChatThread(p.thread);
      return;
    case 'done':
      doneItem(p.ticket, p.item, p.section);
      return;
    case 'drop':
      dropItem(p.ticket, p.item, p.note);
      return;
    case 'apply-retry':
      retryApply(p.ticket, p.host);
      return;
    case 'resend':
      resendCommand(p.id, p.host, p.command, p.args);
      return;
    case 'command-dismiss':
      dismissCommand(p.id, p.host);
      return;
  }
};
