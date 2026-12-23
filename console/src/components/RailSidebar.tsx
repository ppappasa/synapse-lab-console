import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
} from "@/components/ui/sidebar";

/**
 * shadcn/ui's sidebar filling the rail. The rail itself keeps its width, fold and float (ADR-0031),
 * so the sidebar never folds by itself nor turns into a mobile sheet. `Ctrl+B` (`⌘B`), which comes
 * with the part, folds and unfolds the rail where it can be folded.
 */
export function RailSidebar({
  open = true,
  onOpenChange = () => {},
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <SidebarProvider
      open={open}
      onOpenChange={onOpenChange}
      className="min-h-0 flex-1"
      style={{ "--sidebar-width": "100%" } as CSSProperties}
    >
      <Sidebar collapsible="none" className="min-h-0">
        {children}
      </Sidebar>
    </SidebarProvider>
  );
}

export interface RailMenuItem<T extends string> {
  id: T;
  label: string;
  /** Stands for the item where only icons fit (`iconsOnly`). */
  Icon?: LucideIcon;
  /** How many requests wait behind it. */
  waiting?: number;
}

export interface RailMenuGroup<T extends string> {
  id: string;
  label: string;
  Icon: LucideIcon;
  items: readonly RailMenuItem<T>[];
}

interface RailMenuProps<T extends string> {
  ariaLabel: string;
  /** Groups in menu order; one without items is not drawn. */
  groups: readonly RailMenuGroup<T>[];
  /** The page on screen. */
  active: T;
  /** Only the items' icons, for the rail of a narrow window. */
  iconsOnly?: boolean;
  /** How the number of waiting requests is read out. */
  waitingLabel?: (waiting: number) => string;
  onSelect: (id: T) => void;
}

/** The rail's menu: groups that open and close, all open at first, with their pages under a line. */
export function RailMenu<T extends string>({
  ariaLabel,
  groups,
  active,
  iconsOnly = false,
  waitingLabel = String,
  onSelect,
}: RailMenuProps<T>) {
  const shown = groups.filter((group) => group.items.length > 0);
  return (
    <nav aria-label={ariaLabel} className="flex min-h-0 flex-1 flex-col">
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu className="gap-1">
            {shown.map((group) =>
              iconsOnly ? (
                <IconGroup key={group.id} group={group} active={active} onSelect={onSelect} />
              ) : (
                <OpenGroup
                  key={group.id}
                  group={group}
                  active={active}
                  waitingLabel={waitingLabel}
                  onSelect={onSelect}
                />
              )
            )}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </nav>
  );
}

function WaitingBadge({ count }: { count: number }) {
  return (
    <Badge data-testid="pending-badge" aria-hidden="true" className="ml-auto min-w-5 tabular-nums">
      {count}
    </Badge>
  );
}

function OpenGroup<T extends string>({
  group,
  active,
  waitingLabel,
  onSelect,
}: {
  group: RailMenuGroup<T>;
  active: T;
  waitingLabel: (waiting: number) => string;
  onSelect: (id: T) => void;
}) {
  const [open, setOpen] = useState(true);
  const titleId = useId();
  const waiting = group.items.reduce((sum, item) => sum + (item.waiting ?? 0), 0);
  return (
    <Collapsible open={open} onOpenChange={setOpen} render={<SidebarMenuItem />}>
      <CollapsibleTrigger
        render={
          <SidebarMenuButton
            type="button"
            // A closed group still says where the reader is, and that something waits in it.
            isActive={!open && group.items.some((item) => item.id === active)}
            aria-label={
              !open && waiting > 0 ? `${group.label}, ${waitingLabel(waiting)}` : undefined
            }
          />
        }
      >
        <group.Icon aria-hidden="true" />
        <span id={titleId} className="truncate">
          {group.label}
        </span>
        {!open && waiting > 0 && <WaitingBadge count={waiting} />}
        <ChevronRightIcon
          aria-hidden="true"
          className={`text-muted-foreground transition-transform duration-200 ${
            open ? "rotate-90" : ""
          } ${!open && waiting > 0 ? "" : "ml-auto"}`}
        />
      </CollapsibleTrigger>
      <CollapsibleContent role="group" aria-labelledby={titleId}>
        <SidebarMenuSub className="mr-0 pr-0">
          {group.items.map((item) => {
            const count = item.waiting ?? 0;
            const description = count > 0 ? `${item.label}, ${waitingLabel(count)}` : item.label;
            return (
              <SidebarMenuSubItem key={item.id}>
                <SidebarMenuSubButton
                  render={<button type="button" />}
                  isActive={item.id === active}
                  aria-current={item.id === active ? "page" : undefined}
                  aria-label={count > 0 ? description : undefined}
                  title={description}
                  onClick={() => onSelect(item.id)}
                  className="w-full text-left data-active:font-medium"
                >
                  <span className="truncate">{item.label}</span>
                  {count > 0 && <WaitingBadge count={count} />}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

function IconGroup<T extends string>({
  group,
  active,
  onSelect,
}: {
  group: RailMenuGroup<T>;
  active: T;
  onSelect: (id: T) => void;
}) {
  const titleId = useId();
  return (
    <SidebarMenuItem>
      <div role="group" aria-labelledby={titleId}>
        <span id={titleId} className="sr-only">
          {group.label}
        </span>
        <SidebarMenu className="gap-1">
          {group.items.map((item) => (
            <SidebarMenuItem key={item.id}>
              <SidebarMenuButton
                type="button"
                isActive={item.id === active}
                aria-current={item.id === active ? "page" : undefined}
                title={item.label}
                onClick={() => onSelect(item.id)}
                className="justify-center"
              >
                {item.Icon && <item.Icon aria-hidden="true" />}
                <span className="sr-only">{item.label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </div>
    </SidebarMenuItem>
  );
}
