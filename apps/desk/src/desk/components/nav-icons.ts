import {
  Activity,
  Clapperboard,
  Cpu,
  Database,
  Globe,
  Hourglass,
  House,
  Inbox,
  Layers,
  ListChecks,
  ListOrdered,
  ListTodo,
  ListTree,
  type LucideIcon,
  MessagesSquare,
  Server,
  Shield,
  Smartphone,
  Trash2,
  TriangleAlert
} from 'lucide-react';

import type { Page } from '../view/nav';

/** The icon of each sidebar row, as the page's mockup draws them */
export const PAGE_ICON: Record<Page, LucideIcon> = {
  overview: House,
  home: Smartphone,
  waiting: Hourglass,
  'not-ready': Layers,
  pile: Trash2,
  platform: Server,
  progress: ListChecks,
  needs: Inbox,
  queue: ListTodo,
  cinema: Clapperboard,
  chat: MessagesSquare,
  tickets: ListTree,
  refinement: ListOrdered,
  sites: Globe,
  agent: Cpu,
  database: Database,
  sentry: TriangleAlert,
  guard: Shield,
  activity: Activity
};
