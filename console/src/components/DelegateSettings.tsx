import { useCallback, useEffect, useRef, useState } from "react";
import { UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ApiClientError,
  type AdminApiClient,
  type AdminUserListItemDto,
  type DelegateDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, type Failure } from "../lib/admin-errors";
import { localDayBoundary, localToday } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { SettingsCard } from "./SettingsList";
import { Timestamp } from "./Timestamp";
import { UserSearchInput } from "./UserSearchInput";

export interface DelegateSettingsProps {
  api: AdminApiClient;
  /** The signed-in administrator, who cannot appoint themselves. */
  adminId: string;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
}

type DelegateKind = "user" | "skill";

const KINDS: DelegateKind[] = ["user", "skill"];

interface Draft {
  user: AdminUserListItemDto | null;
  /** Local calendar day, empty to last until released. */
  until: string;
}

const EMPTY: Draft = { user: null, until: "" };

type Pending =
  | { type: "appoint"; kind: DelegateKind; draft: Draft }
  | { type: "release"; delegate: DelegateDto };

/** Appointing deputy approvers. Each change is applied at once, apart from the policy form. */
export function DelegateSettings({
  api,
  adminId,
  lang = "ko",
  onError,
}: DelegateSettingsProps) {
  const [items, setItems] = useState<DelegateDto[]>([]);
  const [drafts, setDrafts] = useState<Record<DelegateKind, Draft>>({
    user: EMPTY,
    skill: EMPTY,
  });
  const [pending, setPending] = useState<Pending | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const appointButtons = useRef<Partial<Record<DelegateKind, HTMLButtonElement | null>>>(
    {}
  );
  const t = getMessages(lang);
  const today = localToday();

  const load = useCallback(async () => {
    try {
      setItems((await api.listDelegates()).items);
    } catch (e) {
      onError(describeFailure(e, t.delegates.loadFailed, lang));
    }
  }, [api, lang, onError, t.delegates.loadFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  // Moving on to the button lets a keyboard user confirm the person just chosen.
  const [chosen, setChosen] = useState<DelegateKind | null>(null);
  useEffect(() => {
    if (!chosen) return;
    appointButtons.current[chosen]?.focus();
    setChosen(null);
  }, [chosen]);

  const setDraft = (kind: DelegateKind, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [kind]: { ...prev[kind], ...patch } }));

  const ready = (draft: Draft) =>
    draft.user !== null && (draft.until === "" || draft.until >= today);

  function choose(next: Pending) {
    setModalError(null);
    setPending(next);
  }

  function requestAppointment(kind: DelegateKind) {
    if (ready(drafts[kind])) choose({ type: "appoint", kind, draft: drafts[kind] });
  }

  function unavailable(kind: DelegateKind, user: AdminUserListItemDto): string | null {
    if (user.id === adminId) return t.delegates.oneself;
    if (items.some((d) => d.kind === kind && d.userId === user.id)) {
      return t.delegates.alreadyAppointed;
    }
    return null;
  }

  async function confirm(payload: { reauthPassword: string }) {
    if (!pending) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      if (pending.type === "appoint") {
        const loginId = pending.draft.user!.loginId;
        await api.appointDelegate({
          kind: pending.kind,
          loginId,
          expiresAt: localDayBoundary(pending.draft.until, "end"),
        });
        setDraft(pending.kind, EMPTY);
      } else {
        await api.releaseDelegate(pending.delegate.id);
      }
      setPending(null);
      await load();
    } catch (e) {
      // The list on screen is stale: somebody else appointed or released first.
      if (e instanceof ApiClientError && (e.status === 409 || e.status === 404)) {
        setPending(null);
        const title =
          pending.type === "appoint"
            ? t.delegates.appointFailed(pending.draft.user!.loginId)
            : t.delegates.releaseFailed(pending.delegate.loginId);
        onError(describeFailure(e, title, lang));
        await load();
      } else {
        setModalError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  const kindTitle = (kind: string) =>
    kind === "user" ? t.delegates.userTitle : t.delegates.skillTitle;

  return (
    <div>
      <SettingsCard>
        {KINDS.map((kind) => {
          const appointed = items.filter((d) => d.kind === kind);
          const draft = drafts[kind];
          return (
            <section key={kind} aria-label={kindTitle(kind)} className="px-4 py-3.5">
              <h3 className="font-medium">
                {kindTitle(kind)}
              </h3>
              {appointed.length === 0 ? (
                <p className="mt-1.5 text-muted-foreground">{t.delegates.empty}</p>
              ) : (
                <ul className="mt-1.5 divide-y">
                  {appointed.map((d) => (
                    <li key={d.id} className="flex items-center gap-3 py-2">
                      <UserCheck
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 break-all">
                        {d.name}{" "}
                        <span className="font-mono text-muted-foreground">({d.loginId})</span>
                      </span>
                      <span className="tabular-nums whitespace-nowrap text-muted-foreground">
                        {d.expiresAt ? (
                          <>
                            {t.delegates.untilPrefix}
                            <Timestamp value={d.expiresAt} />
                            {t.delegates.untilSuffix}
                          </>
                        ) : (
                          t.delegates.untilReleased
                        )}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        aria-label={t.delegates.releaseAria(d.loginId, kindTitle(kind))}
                        onClick={() => choose({ type: "release", delegate: d })}
                      >
                        {t.delegates.release}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <UserSearchInput
                  api={api}
                  lang={lang}
                  label={t.delegates.searchAria(kindTitle(kind))}
                  selected={draft.user}
                  unavailable={(user) => unavailable(kind, user)}
                  onSelect={(user) => {
                    setDraft(kind, { user });
                    if (user) setChosen(kind);
                  }}
                />
                <Label className="font-normal text-muted-foreground">
                  <span>{t.delegates.untilLabel}</span>
                  <Input
                    type="date"
                    aria-label={t.delegates.untilAria(kindTitle(kind))}
                    min={today}
                    value={draft.until}
                    onChange={(e) => setDraft(kind, { until: e.target.value })}
                    className="w-auto text-foreground"
                  />
                </Label>
                <Button
                  variant="outline"
                  ref={(node) => {
                    appointButtons.current[kind] = node;
                  }}
                  disabled={busy || !ready(draft)}
                  aria-label={t.delegates.appointAria(kindTitle(kind))}
                  onClick={() => requestAppointment(kind)}
                >
                  {t.delegates.appoint}
                </Button>
              </div>
            </section>
          );
        })}
      </SettingsCard>

      {pending && (
        <ActionConfirmModal
          title={pending.type === "appoint" ? t.delegates.appoint : t.delegates.releaseTitle}
          description={
            pending.type === "appoint"
              ? t.delegates.appointDesc(
                  `${pending.draft.user!.name}(${pending.draft.user!.loginId})`,
                  kindTitle(pending.kind),
                  pending.draft.until
                )
              : t.delegates.releaseDesc(pending.delegate.loginId, kindTitle(pending.delegate.kind))
          }
          confirmLabel={
            pending.type === "appoint" ? t.delegates.appointConfirm : t.delegates.releaseConfirm
          }
          requireReauth
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setPending(null)}
          onConfirm={confirm}
        />
      )}
    </div>
  );
}
