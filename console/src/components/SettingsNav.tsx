import {
  Archive,
  ArrowLeft,
  FileText,
  Mail,
  Monitor,
  ScrollText,
  Server,
  Smartphone,
  ShieldCheck,
  Timer,
  UserCog,
  UserRound,
  UserX,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import {
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { RailMenu, RailSidebar } from "./RailSidebar";

export type SettingsSection =
  | "account"
  | "display"
  | "policy"
  | "session"
  | "terms"
  | "retention"
  | "delegates"
  | "filterRules"
  | "server"
  | "inactivity"
  | "twoFactor"
  | "integrations";

export const SETTINGS_SECTION_ICONS: Record<SettingsSection, LucideIcon> = {
  account: UserRound,
  display: Monitor,
  policy: ScrollText,
  terms: FileText,
  session: Timer,
  retention: Archive,
  delegates: UserCog,
  filterRules: ShieldCheck,
  server: Server,
  inactivity: UserX,
  twoFactor: Smartphone,
  integrations: Mail,
};

export type SettingsGroupId = "mine" | "operations" | "security" | "server";

const SETTINGS_GROUP_ICONS: Record<SettingsGroupId, LucideIcon> = {
  mine: UserRound,
  operations: UsersRound,
  security: ShieldCheck,
  server: Server,
};

/**
 * The settings menu in the order it is shown: each group opens and closes in the rail, with the
 * pages in it listed under it. A group is shown even with one page, and not at all when the
 * administrator may open none of its pages.
 */
export const SETTINGS_GROUPS: readonly {
  id: SettingsGroupId;
  sections: readonly SettingsSection[];
}[] = [
  { id: "mine", sections: ["account", "display", "session"] },
  { id: "operations", sections: ["policy", "terms", "inactivity", "delegates"] },
  { id: "security", sections: ["twoFactor", "filterRules"] },
  { id: "server", sections: ["integrations", "retention", "server"] },
];

/** The pages the administrator may open, in menu order. */
export function orderSettingsSections(allowed: ReadonlySet<SettingsSection>): SettingsSection[] {
  return SETTINGS_GROUPS.flatMap((g) => g.sections.filter((s) => allowed.has(s)));
}

export interface SettingsNavProps {
  /** Sections this administrator may open. They are shown in `SETTINGS_GROUPS` order. */
  sections: readonly SettingsSection[];
  active: SettingsSection;
  collapsed: boolean;
  lang?: ConsoleLanguage;
  onSelect: (section: SettingsSection) => void;
  onBack: () => void;
}

/**
 * What the rail shows while the settings are open: a way back to the screen the administrator came
 * from, then one menu item per settings section. The chosen section fills the sheet.
 */
export function SettingsNav({
  sections,
  active,
  collapsed,
  lang = "ko",
  onSelect,
  onBack,
}: SettingsNavProps) {
  const t = getMessages(lang).settings;
  const groups = SETTINGS_GROUPS.map((group) => ({
    id: group.id,
    label: t.groups[group.id],
    Icon: SETTINGS_GROUP_ICONS[group.id],
    items: group.sections
      .filter((section) => sections.includes(section))
      .map((section) => ({
        id: section,
        label: t.sections[section].title,
        Icon: SETTINGS_SECTION_ICONS[section],
      })),
  }));
  return (
    <div data-testid="settings-nav" className="settings-enter flex min-h-0 flex-1 flex-col">
      <RailSidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                type="button"
                onClick={onBack}
                title={t.backToConsole}
                className={collapsed ? "justify-center" : "font-medium"}
              >
                <ArrowLeft aria-hidden="true" />
                <span className={collapsed ? "sr-only" : "truncate"}>{t.backToConsole}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <RailMenu
          ariaLabel={t.navAriaLabel}
          groups={groups}
          active={active}
          iconsOnly={collapsed}
          onSelect={onSelect}
        />
      </RailSidebar>
    </div>
  );
}
