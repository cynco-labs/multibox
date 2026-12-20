import type { SidebarPage } from "@multibox/backend/convex/lib/userPreferences";
import { Drive, GitPullRequest, type IconComponent } from "@multibox/ui/components/icons";

export const SIDEBAR_PAGE_DISPLAY = {
  pulls: { label: "Pull requests", Icon: GitPullRequest },
  drive: { label: "Drive", Icon: Drive },
} satisfies Record<SidebarPage, { label: string; Icon: IconComponent }>;
