import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  LogOut,
  OctagonAlert,
  Pencil,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/cn";
import type {
  AdminAccountResponse,
  AdminActivityItemDto,
  AdminApiClient,
  AdminMeResponse,
} from "../lib/api-client";
import { activityDetailRows } from "../lib/activity-details";
import { groupActivityByDay } from "../lib/activity-groups";
import { describeFailure, type Failure, passwordLockHint } from "../lib/admin-errors";
import { formatDateTimeDetail, formatTimeOfDay } from "../lib/datetime";
import { getMessages, permissionLabels, type ConsoleLanguage } from "../lib/i18n";
import { Avatar } from "./Avatar";
import { AvatarPickerDialog } from "./AvatarPickerDialog";
import { BusyButton } from "./BusyButton";
import {
  ContactVerificationDialog,
  type ContactChannel,
} from "./ContactVerificationDialog";
import { HoverTip } from "./HoverTip";
import { PasswordChangeDialog } from "./PasswordChangeDialog";
import { ProfileEditDialog } from "./ProfileEditDialog";

export interface AccountSettingsProps {
  api: AdminApiClient;
  /** The signed-in account's roles and deputy appointments, as `/auth/me` gave them. */
  admin: Pick<AdminMeResponse, "roles" | "delegations" | "leaderGroups">;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
  /** The account's name as the server now holds it, for the console's own header and footer. */
  onNameChanged?: (name: string) => void;
  /** The server ended the console session; the console goes back to its sign-in screen. */
  onSignedOut: () => void;
  /** The avatar the server now holds, for the console's sidebar. */
  onAvatarChanged?: (avatar: string) => void;
}

/** Looks off but still takes the pointer and the focus, for the tip that says why. */
const LOCKED = "cursor-not-allowed opacity-50 hover:bg-transparent";

/**
 * 설정 > 계정 (issue #62): the profile on the left, what the account has done on the right, with
 * no rule between them. Everything shown is the account holder's own, so any signed-in
 * administrator or deputy sees this page. The pencil beside the profile title opens a dialog that
 * edits the name, email, phone number and department, which the server accepts only with the
 * current password.
 */
export function AccountSettings({
  api,
  admin,
  lang = "ko",
  onError,
  onNameChanged,
  onSignedOut,
  onAvatarChanged,
}: AccountSettingsProps) {
  const t = getMessages(lang);
  const a = t.account;
  const [account, setAccount] = useState<AdminAccountResponse | null>(null);
  const [items, setItems] = useState<AdminActivityItemDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [activityLoaded, setActivityLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [verifying, setVerifying] = useState<ContactChannel | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  // When the lock on the password checks ends, as a time on this browser's clock (ADR-0033); the
  // buttons that would ask for the current password are off until then.
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const locked = lockedUntil !== null;
  const lockFor = useCallback((seconds: number) => setLockedUntil(Date.now() + seconds * 1000), []);
  useEffect(() => {
    if (lockedUntil === null) return;
    // A timer cannot be longer than about 24 days; a lock is 15 minutes.
    const timer = window.setTimeout(() => setLockedUntil(null), Math.max(0, lockedUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lockedUntil]);
  const lockText = () =>
    passwordLockHint(Math.max(1, Math.ceil(((lockedUntil ?? 0) - Date.now()) / 1000)), lang);
  // Days the account folded away; every day starts open, and a day stays folded when a later page
  // adds entries to it.
  const [foldedDays, setFoldedDays] = useState<ReadonlySet<string>>(new Set());
  // A second press while a page is on its way would fetch the same page twice.
  const fetching = useRef(false);

  useEffect(() => {
    let active = true;
    api.getAccount().then(
      (res) => {
        if (!active) return;
        setAccount(res);
        if (res.passwordCheckLockedSeconds) lockFor(res.passwordCheckLockedSeconds);
      },
      (e) => active && onError(describeFailure(e, a.loadFailed, lang)),
    );
    api.listActivity().then(
      (res) => {
        if (!active) return;
        setItems(res.items);
        setCursor(res.nextCursor ?? null);
        setActivityLoaded(true);
      },
      (e) => active && onError(describeFailure(e, a.activityLoadFailed, lang)),
    );
    return () => {
      active = false;
    };
  }, [api, lang, onError, lockFor, a.loadFailed, a.activityLoadFailed]);

  const showMore = useCallback(async () => {
    if (fetching.current || cursor === null) return;
    fetching.current = true;
    setLoadingMore(true);
    try {
      const res = await api.listActivity(cursor);
      setItems((prev) => [...prev, ...res.items]);
      setCursor(res.nextCursor ?? null);
    } catch (e) {
      onError(describeFailure(e, a.activityMoreFailed, lang));
    } finally {
      fetching.current = false;
      setLoadingMore(false);
    }
  }, [api, cursor, lang, onError, a.activityMoreFailed]);

  // What was just done belongs on top of the list: load the first page again once the server
  // confirmed an avatar or password change.
  const refreshActivity = useCallback(async () => {
    try {
      const res = await api.listActivity();
      setItems(res.items);
      setCursor(res.nextCursor ?? null);
    } catch (e) {
      onError(describeFailure(e, a.activityLoadFailed, lang));
    }
  }, [api, lang, onError, a.activityLoadFailed]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await api.logout();
      onSignedOut();
    } catch (e) {
      // The session is still there: say so and let the account try again.
      onError(describeFailure(e, a.logoutFailed, lang));
      setSigningOut(false);
    }
  }

  const permissions = permissionLabels(admin, lang);

  function detail(label: string, value: string | null | undefined) {
    return (
      <div className="grid grid-cols-[84px_1fr] items-center gap-2 py-2">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="min-w-0 break-words">
          {value ? (
            value
          ) : (
            <span className="text-muted-foreground">{a.notRegistered}</span>
          )}
        </dd>
      </div>
    );
  }

  /** A contact detail with whether it is proven, and the way to prove it (ADR-0054, ADR-0056). */
  function contactDetail(channel: ContactChannel, shown: AdminAccountResponse) {
    const email = channel === "email";
    const label = email ? a.emailLabel : a.phoneLabel;
    const value = email ? shown.email : shown.phone;
    const proof = email ? shown.emailVerification : shown.phoneVerification;
    const words = email ? a.emailVerification : a.phoneVerification;
    return (
      <div className="grid grid-cols-[84px_1fr] items-center gap-2 py-2">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {value ? (
            <>
              <span data-testid={`account-${channel}`} className="min-w-0 break-all">
                {value}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span
                  data-testid={`${channel}-verification-state`}
                  className={cn("text-xs", proof.verified ? "font-medium" : "text-muted-foreground")}
                >
                  {proof.verified ? words.verified : words.unverified}
                </span>
                {!proof.verified && proof.available && (
                  <Button variant="outline" size="sm" onClick={() => setVerifying(channel)}>
                    {words.verifyButton}
                  </Button>
                )}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">{a.notRegistered}</span>
          )}
        </dd>
      </div>
    );
  }

  return (
    <div data-testid="account-page" className="grid grid-cols-2 gap-x-12 text-sm">
      <section aria-labelledby="account-profile-title" className="min-w-0">
        <div className="mb-4 flex min-h-7 items-center justify-between gap-2">
          <h2
            id="account-profile-title"
            className="text-sm font-medium"
          >
            {a.profileTitle}
          </h2>
          {account && (
            <HoverTip active={locked} text={lockText}>
              {(tip) => (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  {...tip}
                  onClick={() => {
                    if (!locked) setEditing(true);
                  }}
                  aria-disabled={locked || undefined}
                  aria-label={a.profileEdit}
                  title={locked ? undefined : a.profileEdit}
                  className={locked ? LOCKED : undefined}
                >
                  <Pencil aria-hidden="true" />
                </Button>
              )}
            </HoverTip>
          )}
        </div>

        {account && (
          <>
            <div className="mb-4 flex items-center gap-3.5">
              <button
                type="button"
                onClick={() => setAvatarOpen(true)}
                aria-label={a.avatarChange}
                title={a.avatarChange}
                data-testid="avatar-edit"
                className="group relative flex size-[72px] shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Avatar
                  avatar={account.avatar}
                  loginId={account.loginId}
                  size={72}
                />
                {/* The edit mark shows over the avatar only while it is pointed at or focused. */}
                <span
                  data-testid="avatar-edit-overlay"
                  className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                >
                  <Pencil
                    className="size-5"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </span>
              </button>
            </div>

            <dl>
              {detail(a.nameLabel, account.name)}
              {contactDetail("email", account)}
              {contactDetail("phone", account)}
              {detail(a.departmentLabel, account.department)}
              <div className="grid grid-cols-[84px_1fr] items-center gap-2 py-2">
                <dt className="text-muted-foreground">
                  {a.passwordLabel}
                </dt>
                <dd className="flex items-center justify-between gap-3">
                  <span aria-hidden="true">••••••••</span>
                  <HoverTip active={locked} text={lockText}>
                    {(tip) => (
                      <Button
                        variant="outline"
                        size="sm"
                        {...tip}
                        onClick={() => {
                          if (!locked) setPasswordOpen(true);
                        }}
                        aria-disabled={locked || undefined}
                        className={locked ? LOCKED : undefined}
                      >
                        {a.passwordChangeButton}
                      </Button>
                    )}
                  </HoverTip>
                </dd>
              </div>
            </dl>

            <Separator className="my-4" />
            <h3 className="mb-2.5 font-medium">
              {a.permissionsTitle}
            </h3>
            {permissions.length === 0 ? (
              <p className="text-muted-foreground">
                {a.permissionsNone}
              </p>
            ) : (
              <ul
                data-testid="account-permissions"
                className="flex flex-wrap gap-1.5"
              >
                {permissions.map((label) => (
                  <Badge
                    key={label}
                    variant="outline"
                    render={<li />}
                  >
                    {label}
                  </Badge>
                ))}
              </ul>
            )}

            <Separator className="my-4" />
            <h3 className="mb-2.5 font-medium">
              {a.groupsTitle}
            </h3>
            {account.groups.length === 0 ? (
              <p className="text-muted-foreground">
                {a.groupsEmpty}
              </p>
            ) : (
              // Opening a group's page comes with the groups themselves (architecture D20).
              <ul
                data-testid="account-groups"
                className="flex flex-wrap gap-1.5"
              >
                {account.groups.map((group) => (
                  <Badge
                    key={group.id}
                    variant="outline"
                    render={<li />}
                  >
                    <span>{group.name}</span>
                    {group.isLeader && (
                      <span className="text-muted-foreground">
                        {t.groups.leaderBadge}
                      </span>
                    )}
                  </Badge>
                ))}
              </ul>
            )}

            <Separator className="my-4" />
            <BusyButton
              onClick={() => void signOut()}
              disabled={signingOut}
              busy={signingOut}
              busyText={t.common.processing}
              variant="default"
            >
              {!signingOut && (
                <LogOut data-icon="inline-start" aria-hidden="true" />
              )}
              {t.common.logout}
            </BusyButton>
          </>
        )}
      </section>

      <section aria-labelledby="account-activity-title" className="min-w-0">
        <h2
          id="account-activity-title"
          className="mb-1 text-sm font-medium"
        >
          {a.activityTitle}
        </h2>

        {activityLoaded && items.length === 0 && (
          <p className="py-3 text-muted-foreground">
            {a.activityEmpty}
          </p>
        )}
        <div data-testid="account-activity">
          {groupActivityByDay(items, lang).map((group) => {
            const folded = foldedDays.has(group.day);
            const listId = `activity-day-${group.day || "unknown"}`;
            return (
              <section key={group.day || "unknown"} aria-label={group.title}>
                <h3 className="mt-3.5 border-b">
                  <button
                    type="button"
                    aria-expanded={!folded}
                    aria-controls={listId}
                    onClick={() =>
                      setFoldedDays((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(group.day)) next.add(group.day);
                        return next;
                      })
                    }
                    className="group flex w-full items-center justify-between gap-2 pb-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="font-medium">
                        {group.title}
                      </span>
                      {group.subtitle && (
                        <span className="text-xs font-normal text-muted-foreground">
                          {group.subtitle}
                        </span>
                      )}
                    </span>
                    {folded ? (
                      <ChevronRight
                        className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronDown
                        className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </h3>
                {!folded && (
                  <ol id={listId} className="ml-4">
                    {group.items.map((item) => {
                      const failed = item.result !== "SUCCESS";
                      // The account's own sign-ins and changes name itself; that adds nothing.
                      const target =
                        item.targetLabel && item.targetId !== account?.id
                          ? item.targetLabel
                          : null;
                      const rows = activityDetailRows(item, lang);
                      return (
                        <li
                          key={item.id}
                          className="flex items-start gap-2.5 border-b border-border/60 py-2.5 last:border-b-0"
                        >
                          {failed && (
                            <OctagonAlert
                              className="mt-0.5 size-4 shrink-0 text-destructive"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="break-words">
                              {a.actions[item.action] ?? a.activityFallback}
                              {failed && (
                                <span className="ml-1.5 text-xs font-medium text-destructive">
                                  {a.activityFailedResult}
                                </span>
                              )}
                              <time
                                dateTime={item.createdAt}
                                title={formatDateTimeDetail(item.createdAt)}
                                className="ml-2 text-xs tabular-nums text-muted-foreground"
                              >
                                {formatTimeOfDay(item.createdAt)}
                              </time>
                            </div>
                            {target && (
                              <div className="break-words text-xs text-muted-foreground">
                                {target}
                              </div>
                            )}
                            {rows.length > 0 && (
                              <dl
                                data-testid="activity-details"
                                className="mt-1.5 flex flex-col gap-0.5 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs"
                              >
                                {rows.map((row) => (
                                  <div key={row.label} className="flex gap-2">
                                    <dt className="shrink-0 text-muted-foreground">
                                      {row.label}
                                    </dt>
                                    <dd className="min-w-0 break-words">
                                      {row.value}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            );
          })}
        </div>
        {cursor !== null && (
          <div className="mt-4">
            <BusyButton
              onClick={() => void showMore()}
              disabled={loadingMore}
              busy={loadingMore}
              busyText={t.common.processing}
              variant="outline"
              className="w-full"
            >
              {a.activityShowMore}
            </BusyButton>
          </div>
        )}
      </section>

      {editing && account && (
        <ProfileEditDialog
          api={api}
          account={account}
          lang={lang}
          locked={locked}
          onLocked={lockFor}
          onSaved={(saved) => {
            setAccount(saved);
            setEditing(false);
            onNameChanged?.(saved.name);
            void refreshActivity();
          }}
          onClose={() => setEditing(false)}
        />
      )}
      {verifying && account && (
        <ContactVerificationDialog
          api={api}
          channel={verifying}
          account={account}
          lang={lang}
          onVerified={(verified) => {
            setAccount(verified);
            setVerifying(null);
            void refreshActivity();
          }}
          onClose={() => {
            setVerifying(null);
            // A code may have been asked for: the page shows where it stands now.
            api.getAccount().then(setAccount, () => undefined);
          }}
        />
      )}
      {avatarOpen && account && (
        <AvatarPickerDialog
          api={api}
          loginId={account.loginId}
          current={account.avatar}
          lang={lang}
          onSaved={(avatar) => {
            setAccount({ ...account, avatar });
            setAvatarOpen(false);
            onAvatarChanged?.(avatar);
            void refreshActivity();
          }}
          onClose={() => setAvatarOpen(false)}
        />
      )}
      {passwordOpen && (
        <PasswordChangeDialog
          api={api}
          lang={lang}
          locked={locked}
          onLocked={lockFor}
          onChanged={() => void refreshActivity()}
          onClose={() => setPasswordOpen(false)}
        />
      )}
    </div>
  );
}
