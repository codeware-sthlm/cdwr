// The notification matrix's kinds and channels, the desk-push function's own file, so the settings rows are what it takes
// eslint-disable-next-line @nx/enforce-module-boundaries -- a plain file the Edge Function bundles, no project
export {
  type DeviceChannel,
  NOTIFY_CHANNELS,
  NOTIFY_EVENTS,
  type NotifyChannel,
  type NotifyEvent,
  URGENT_EVENTS,
  isNotifyEvent
} from '../../../../tools/cdwr/agent-queue/supabase/functions/_shared/notify';
