export type ScreenshotCategory = "dashboard" | "workflows" | "notifications_ai" | "mobile_auth";

export interface ShowcaseScreenshot {
  id: string;
  file: string;
  title: string;
  caption: string;
  category: ScreenshotCategory;
  width: number;
  height: number;
  isMobile?: boolean;
}

export const SCREENSHOT_CATEGORIES: Array<{ id: "all" | ScreenshotCategory; label: string }> = [
  { id: "all", label: "All (12)" },
  { id: "dashboard", label: "Dashboard & Feed" },
  { id: "workflows", label: "Workflows & Modals" },
  { id: "notifications_ai", label: "Notifications & AI" },
  { id: "mobile_auth", label: "Mobile & Auth" },
];

export const SHOWCASE_SCREENSHOTS: ShowcaseScreenshot[] = [
  {
    id: "cards-dark",
    file: "01-dashboard-cards-dark.png",
    title: "Dashboard — Cards View (Dark Theme)",
    caption:
      "KPI strip, ordered Group sidebar, Priority P1–P3 cards with Star Count, Priority | Recent | Stars ↓/↑ sorting, Pre-release and Gist badges, and one-click Seen & Copy cmd actions.",
    category: "dashboard",
    width: 2880,
    height: 1800,
  },
  {
    id: "cards-light",
    file: "02-dashboard-cards-light.png",
    title: "Dashboard — Cards View (Light Theme)",
    caption: "Identical dataset in Light theme with semantic contrast tokens for daytime workspaces.",
    category: "dashboard",
    width: 2880,
    height: 1800,
  },
  {
    id: "compact-dark",
    file: "03-dashboard-compact-dark.png",
    title: "Compact List View & Server-Side Pagination",
    caption:
      "Dense row view with continuous global sequence index, compact Star Count (★), persisted Per page selector (50 / 100 / 300), and windowed page buttons.",
    category: "dashboard",
    width: 2880,
    height: 1800,
  },
  {
    id: "detail-drawer",
    file: "04-detail-drawer.png",
    title: "Detail Drawer — Update History & Inline Edit",
    caption:
      "Exact Star Count metadata, sanitized Markdown release notes, Update History timeline, Track Mode & Priority controls, and Notification Channel pinning.",
    category: "workflows",
    width: 2880,
    height: 1800,
  },
  {
    id: "tracked-gists",
    file: "05-tracked-gists.png",
    title: "Tracked Gists — Revisions & Files",
    caption:
      "Monitor starred and manual GitHub Gists by revision delta with included filenames and languages listed in the Detail Drawer.",
    category: "workflows",
    width: 2880,
    height: 1800,
  },
  {
    id: "notifications",
    file: "06-notifications-channels.png",
    title: "Telegram Notification Channels & Delivery Log",
    caption:
      "Multi-instance Telegram Notification Channels showing Enabled, Paused, and Failed states, Notification Rule builder, and Notification Delivery logs.",
    category: "notifications_ai",
    width: 2880,
    height: 1800,
  },
  {
    id: "settings-mcp",
    file: "07-settings-mcp.png",
    title: "Settings & Embedded MCP Server (/mcp)",
    caption:
      "Stars sync preferences paired with resolved /mcp endpoint URL, copy-ready JSON snippet, and Global/Local Agent Setup Prompts.",
    category: "notifications_ai",
    width: 2880,
    height: 1800,
  },
  {
    id: "add-repo",
    file: "08-add-repo-modal.png",
    title: "Add Tracked Repo or Gist",
    caption:
      "Detects repository slugs and Gist URLs automatically while setting Group, Priority, Track Mode, and local update commands.",
    category: "workflows",
    width: 2880,
    height: 1800,
  },
  {
    id: "manage-groups",
    file: "09-manage-groups-modal.png",
    title: "Manage Ordered Groups",
    caption:
      "Create, reorder, and color-code custom Groups with automatic atomic write-back to external config/config.yaml.",
    category: "workflows",
    width: 2880,
    height: 1800,
  },
  {
    id: "excluded-repos",
    file: "10-excluded-repos.png",
    title: "Excluded Repos & One-Click Restore",
    caption:
      "Search muted GitHub Stars with exclusion reasons and restore any Excluded Repo directly back into the active feed.",
    category: "workflows",
    width: 2880,
    height: 1800,
  },
  {
    id: "mobile-responsive",
    file: "11-mobile-responsive.png",
    title: "Responsive Mobile Layout (375px)",
    caption: "Zero-overflow phone layout folding sidebar navigation cleanly into a three-column Menu popover.",
    category: "mobile_auth",
    width: 750,
    height: 1624,
    isMobile: true,
  },
  {
    id: "login-screen",
    file: "12-login-screen.png",
    title: "Optional Access Token Sign-In",
    caption: "Clean sign-in gate activated automatically when AUTH_TOKEN is set for internet-exposed deployments.",
    category: "mobile_auth",
    width: 2880,
    height: 1800,
  },
];
