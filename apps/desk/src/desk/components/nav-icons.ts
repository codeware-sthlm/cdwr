import {
  Activity,
  Clapperboard,
  Cpu,
  Database,
  Globe,
  House,
  Inbox,
  ListOrdered,
  ListTodo,
  ListTree,
  type LucideIcon,
  MessagesSquare,
  Shield,
  TriangleAlert
} from 'lucide-react';

import type { Page } from '../view/nav';

/** The icon of each sidebar row, as the page's mockup draws them */
export const PAGE_ICON: Record<Page, LucideIcon> = {
  overview: House,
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
