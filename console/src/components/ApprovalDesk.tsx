import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { formatDateTimeDetail, formatQueueTime } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { BusyButton } from "./BusyButton";
import { Pager } from "./Pager";
import { ReviewSkeleton } from "./ReviewPane";
import { Button, buttonVariants } from "./ui/button";
import { Empty, EmptyDescription, EmptyTitle } from "./ui/empty";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "./ui/item";
import { Skeleton } from "./ui/skeleton";
import type { QueueEntry, ReviewQueue } from "./useReviewQueue";

/** A double click on a decision must not decide the request that takes its place. */
const DOUBLE_CLICK_MS = 500;

/** How one request reads in the list. */
export interface DeskItem {
  icon: ReactNode;
  title: ReactNode;
  mono?: boolean;
  description: ReactNode;
  /** The kind first, then warnings; `shrink` badges come last and give way first. */
  badges: ReactNode;
  requestedAt: string;
  /** The checkbox's accessible name; a request without one cannot be approved in bulk. */
  pickLabel?: string;
}

interface ApprovalDeskProps<R extends QueueEntry> {
  title: string;
  lang: ConsoleLanguage;
  queue: ReviewQueue<R>;
  /** The search and the filters. */
  toolbar: ReactNode;
  itemOf: (row: R) => DeskItem;
  /** Why the list is empty. */
  empty: string;
  bulkLabel: (count: number) => string;
  bulkBusy: boolean;
  /** Approves the ticked requests. */
  onBulkApprove: () => void;
  /** Whether the ticks are on offer. Held by the screen, which ends it once all were approved. */
  multi: boolean;
  onMultiChange: (multi: boolean) => void;
  onRefresh: () => Promise<unknown>;
  /** The review of the open request. */
  children: ReactNode;
}

/**
 * An approval screen: the queue on the left and the review on the right (ADR-0061, decision 3).
 * Ticking several requests is a mode of its own, so the list stays plain while deciding one by one.
 */
export function ApprovalDesk<R extends QueueEntry>({
  title,
  lang,
  queue,
  toolbar,
  itemOf,
  empty,
  bulkLabel,
  bulkBusy,
  onBulkApprove,
  multi,
  onMultiChange,
  onRefresh,
  children,
}: ApprovalDeskProps<R>) {
  const t = getMessages(lang);
  const { rows, selected, checked, advancedAt } = queue;
  const pane = useRef<HTMLElement>(null);

  // The button just pressed is gone, so focus moves to the request that took its place, unless
  // the administrator has gone on to something else, such as the search.
  useEffect(() => {
    if (advancedAt === 0) return;
    const at = document.activeElement;
    if (!at || at === document.body || pane.current?.contains(at)) {
      pane.current?.focus({ preventScroll: true });
    }
  }, [advancedAt]);

  return (
    <div className="review-desk">
      <section
        aria-label={t.queue.listAria}
        className="flex min-h-0 min-w-0 flex-col border-r border-[var(--border-default)] bg-[var(--surface-subtle)]"
      >
        <div className="flex shrink-0 flex-col gap-3 border-b border-[var(--border-default)] px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[19px] font-bold leading-tight tracking-[-0.025em] text-[var(--text-primary)]">
              {title}
            </h1>
            <Button
              size="sm"
              disabled={bulkBusy}
              onClick={() => {
                if (multi) queue.clearChecked();
                onMultiChange(!multi);
              }}
            >
              {multi ? t.queue.multiEnd : t.queue.multiStart}
            </Button>
          </div>
          {multi && (
            <BusyButton
              busy={bulkBusy}
              busyText={t.common.processing}
              disabled={checked.size === 0 || bulkBusy}
              onClick={onBulkApprove}
              className={buttonVariants({ variant: "confirm" })}
            >
              {bulkLabel(checked.size)}
            </BusyButton>
          )}
          {toolbar}
        </div>
        <div data-testid="queue-scroll" className="min-h-0 flex-1 overflow-auto">
          {rows === null && !queue.failed ? (
            <div role="status" aria-label={t.queue.loading} className="flex flex-col gap-2 p-4">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-16" />
              ))}
            </div>
          ) : rows === null ? (
            <Empty>
              <EmptyDescription>{t.queue.failed}</EmptyDescription>
            </Empty>
          ) : rows.length === 0 ? (
            <Empty>
              <EmptyDescription>{empty}</EmptyDescription>
            </Empty>
          ) : (
            <ItemGroup>
              {rows.map((row) => (
                <QueueItem
                  key={row.key}
                  item={itemOf(row)}
                  selected={selected?.key === row.key}
                  onSelect={() => queue.select(row)}
                  pick={
                    multi
                      ? {
                          checked: checked.has(row.key),
                          disabled: bulkBusy,
                          onChange: (on) => queue.toggle(row.key, on),
                        }
                      : undefined
                  }
                />
              ))}
            </ItemGroup>
          )}
        </div>
        <Pager
          pager={queue.pager}
          pagesShown={5}
          onPage={(index) => void queue.load(index)}
          onRefresh={() => {
            // Starts over with nothing ticked and no request open.
            queue.clear();
            return onRefresh();
          }}
          lang={lang}
        />
      </section>
      <section
        ref={pane}
        tabIndex={-1}
        // One decision at a time: nothing here can be decided while the ticked ones are.
        inert={bulkBusy}
        aria-label={t.queue.reviewAria}
        onClickCapture={(e) => {
          if (Date.now() - advancedAt >= DOUBLE_CLICK_MS) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        className="flex min-h-0 min-w-0 flex-col focus:outline-none"
      >
        {queue.advancing ? (
          <ReviewSkeleton label={t.queue.loading} />
        ) : selected ? (
          children
        ) : rows === null ? null : (
          <Empty className="flex-1">
            <EmptyTitle>{rows.length > 0 ? t.queue.pickTitle : t.queue.noneTitle}</EmptyTitle>
            <EmptyDescription>{rows.length > 0 ? t.queue.pickBody : t.queue.noneBody}</EmptyDescription>
          </Empty>
        )}
      </section>
    </div>
  );
}

function QueueItem({
  item,
  selected,
  onSelect,
  pick,
}: {
  item: DeskItem;
  selected: boolean;
  onSelect: () => void;
  /** Present while several requests are being chosen. */
  pick?: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void };
}) {
  const id = useId();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  return (
    <Item
      ref={ref}
      className={cn(
        "border-b border-[var(--border-soft)]",
        selected ? "ledger-row-selected" : "hover:bg-[var(--surface-hover)]"
      )}
    >
      {pick && (
        // The label widens what can be pressed to the item's full height.
        <label className="flex w-10 shrink-0 items-center justify-center self-stretch">
          {item.pickLabel && (
            <input
              type="checkbox"
              aria-label={item.pickLabel}
              checked={pick.checked}
              disabled={pick.disabled}
              onChange={(e) => pick.onChange(e.target.checked)}
              className="accent-[var(--text-primary)]"
            />
          )}
        </label>
      )}
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-info ${id}-badges`}
        className={cn(
          "flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 py-2.5 pr-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--text-primary)]",
          !pick && "pl-4"
        )}
      >
        <ItemMedia>{item.icon}</ItemMedia>
        <ItemContent>
          <ItemTitle id={`${id}-title`} className={item.mono ? "font-mono" : undefined}>
            {item.title}
          </ItemTitle>
          <ItemDescription id={`${id}-info`}>{item.description}</ItemDescription>
          <ItemFooter id={`${id}-badges`}>
            {item.badges}
            <time
              dateTime={item.requestedAt}
              title={formatDateTimeDetail(item.requestedAt)}
              className="ml-auto shrink-0 tabular-nums"
            >
              {formatQueueTime(item.requestedAt)}
            </time>
          </ItemFooter>
        </ItemContent>
      </button>
    </Item>
  );
}
