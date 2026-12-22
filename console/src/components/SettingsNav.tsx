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
  type LucideIcon,
} from "lucide-react";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";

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

/**
 * The settings menu in the order it is shown: each group has a subtitle in the rail, and the pages
 * in it are listed under it. A group is shown even with one page, and not at all when the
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
  return (
    <div data-testid="settings-nav" className="settings-enter flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-2.5 py-2.5">
        <button
          type="button"
          onClick={onBack}
          title={t.backToConsole}
          className={`flex w-full min-w-0 items-center gap-2 rounded-[var(--radius-md)] py-2 text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] ${
            collapsed ? "justify-center px-2" : "px-2.5"
          }`}
        >
          <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className={collapsed ? "sr-only" : "truncate"}>{t.backToConsole}</span>
        </button>
      </div>

      <nav aria-label={t.navAriaLabel} className="min-h-0 flex-1 overflow-y-auto px-2.5 py-4">
        {SETTINGS_GROUPS.map((group, index) => {
          const shown = group.sections.filter((section) => sections.includes(section));
          if (shown.length === 0) return null;
          const titleId = `settings-group-${group.id}`;
          return (
            <div
              key={group.id}
              role="group"
              aria-labelledby={titleId}
              className={index === 0 ? "" : collapsed ? "mt-2" : "mt-4"}
            >
              <div
                id={titleId}
                className={
                  collapsed
                    ? "sr-only"
                    : "mb-1.5 px-2.5 text-[11px] font-semibold text-[var(--text-muted)]"
                }
              >
                {t.groups[group.id]}
              </div>
              <div className="space-y-0.5">
                {shown.map((section) => {
                  const Icon = SETTINGS_SECTION_ICONS[section];
                  const label = t.sections[section].title;
                  const current = section === active;
                  return (
                    <button
                      key={section}
                      type="button"
                      onClick={() => onSelect(section)}
                      title={label}
                      aria-current={current ? "page" : undefined}
                      className={`flex w-full items-center gap-2 rounded-[var(--radius-md)] py-2 text-[12.5px] ${
                        collapsed ? "justify-center px-2" : "px-2.5"
                      } ${
                        current
                          ? "border border-[var(--nav-selected-border)] bg-[var(--nav-selected)] font-semibold text-[var(--text-primary)]"
                          : "border border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          current ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                        }`}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      <span className={collapsed ? "sr-only" : "truncate"}>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </div>
  );
}
