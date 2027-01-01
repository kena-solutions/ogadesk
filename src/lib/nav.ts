import type { FeatureId } from "@/lib/features/use-cases";
import {
  Blocks,
  Bot,
  ClipboardList,
  Gift,
  GitBranch,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  MessageSquareText,
  Radio,
  Settings,
  Users,
  Workflow,
  Zap,
} from "lucide-react";

// Single source of truth for the app's main navigation. The sidebar renders
// it and the command palette (Cmd/Ctrl+K) searches it, so a page added here
// shows up in both.

export interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational - doesn't affect routing or access.
   */
  beta?: boolean;
  /** Use-case gate (src/lib/features/use-cases.ts). Omitted = always shown. */
  feature?: FeatureId;
  /** Only once the workspace has connected this. */
  requires?: "ads";
  /** Shown as a sub-link under the item with this href instead of in the main list. */
  parent?: string;
}

export const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare, feature: "nav.inbox" },
  { href: "/contacts", labelKey: "contacts", icon: Users },
  { href: "/forms", labelKey: "forms", icon: ClipboardList, feature: "nav.forms" },
  { href: "/message-templates", labelKey: "templates", icon: MessageSquareText, feature: "nav.templates" },
  { href: "/pipelines", labelKey: "pipelines", icon: GitBranch, feature: "nav.pipelines" },
  { href: "/ads", labelKey: "ads", icon: Megaphone, feature: "nav.ads", requires: "ads" },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio, feature: "nav.broadcasts" },
  { href: "/automations", labelKey: "automations", icon: Zap, feature: "nav.automations" },
  { href: "/flows", labelKey: "flows", icon: Workflow, beta: true, feature: "nav.flows", parent: "/automations" },
  { href: "/agents", labelKey: "aiAgents", icon: Bot, feature: "nav.aiAgents" },
  { href: "/integrations", labelKey: "integrations", icon: Blocks, feature: "nav.integrations" },
];

export const bottomNavItems: NavItem[] = [
  { href: "/affiliate", labelKey: "partner", icon: Gift },
  { href: "/settings", labelKey: "settings", icon: Settings },
];

