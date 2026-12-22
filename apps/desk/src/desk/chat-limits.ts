// The desk chat's limits, the desk-chat function's own file, so the composer takes what it takes
// eslint-disable-next-line @nx/enforce-module-boundaries -- a plain file the Edge Function bundles, no project
export {
  CHAT_LABEL,
  CHAT_LABELS_MAX,
  CHAT_SEARCH_MAX,
  CHAT_SEARCH_MIN,
  CHAT_TEXT_MAX,
  normalizeChatLabels
} from '../../../../tools/cdwr/agent-queue/supabase/functions/_shared/chat-limits';
