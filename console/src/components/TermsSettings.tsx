import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, OctagonAlertIcon, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ApiClientError,
  type AdminApiClient,
  type TermsVersionDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, type Failure } from "../lib/admin-errors";
import { formatDateTime, localToday } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import {
  isValidTermsText,
  isValidTermsVersion,
  MAX_TERMS_TEXT_CHARS,
  MAX_TERMS_VERSION_CHARS,
  suggestedVersionName,
} from "../lib/terms";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { ActorName } from "./ActorName";
import { BusyButton } from "./BusyButton";
import { ConsoleDialog } from "./ConsoleDialog";
import { SettingsCard } from "./SettingsList";

export interface TermsSettingsProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
}

/** The add or edit dialog's contents. */
interface Draft {
  /** The terms being edited; absent when adding. */
  terms?: TermsVersionDto;
  version: string;
  text: string;
}

type Pending =
  | { type: "publish"; terms: TermsVersionDto }
  | { type: "delete"; terms: TermsVersionDto };

/** The most recently written terms, named under the version field for reference. */
function latestWritten(items: TermsVersionDto[]): TermsVersionDto | null {
  let latest: TermsVersionDto | null = null;
  for (const item of items) {
    if (!latest || item.createdAt > latest.createdAt) latest = item;
  }
  return latest;
}

/** Settings > Terms: privacy terms by version, written, edited, published and deleted (ADR-0029). */
export function TermsSettings({ api, lang = "ko", onError }: TermsSettingsProps) {
  const [items, setItems] = useState<TermsVersionDto[] | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const t = getMessages(lang).termsVersions;
  const common = getMessages(lang).common;

  const load = useCallback(async () => {
    try {
      setItems((await api.listTerms()).items);
    } catch (e) {
      onError(describeFailure(e, t.loadFailed, lang));
    }
  }, [api, lang, onError, t.loadFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function openAdd() {
    const names = (items ?? []).map((i) => i.version);
    setModalError(null);
    setDraft({ version: suggestedVersionName(names, localToday()), text: "" });
  }

  function openEdit(terms: TermsVersionDto) {
    setModalError(null);
    setDraft({ terms, version: terms.version, text: terms.text });
  }

  /** The request was refused because the terms changed or went away: show the current list. */
  async function staleAfter(e: unknown, title: string): Promise<boolean> {
    const stale =
      e instanceof ApiClientError &&
      (e.status === 404 ||
        (e.status === 409 &&
          (e.body.code === "terms_changed" ||
            e.body.code === "terms_not_editable" ||
            e.body.code === "terms_not_publishable" ||
            e.body.code === "terms_published")));
    if (!stale) return false;
    setDraft(null);
    setPending(null);
    onError(describeFailure(e, title, lang));
    await load();
    return true;
  }

  async function save(thenPublish: boolean) {
    if (!draft) return;
    setBusy(true);
    setModalError(null);
    try {
      const body = { version: draft.version.trim(), text: draft.text.trim() };
      const saved = draft.terms
        ? await api.updateTerms(draft.terms.id, { ...body, revision: draft.terms.revision })
        : await api.createTerms(body);
      setDraft(null);
      setOpen((current) => new Set(current).add(saved.id));
      await load();
      if (thenPublish) setPending({ type: "publish", terms: saved });
    } catch (e) {
      if (!(await staleAfter(e, t.saveFailed))) {
        setModalError(errorMessage(e, common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirm(payload: { reason: string }) {
    if (!pending) return;
    setBusy(true);
    setModalError(null);
    try {
      if (pending.type === "publish") {
        await api.publishTerms(pending.terms.id, pending.terms.revision);
      } else {
        await api.deleteTerms(pending.terms.id, pending.terms.revision, payload.reason);
      }
      setPending(null);
      await load();
    } catch (e) {
      const title = pending.type === "publish" ? t.publishFailed : t.deleteFailed;
      if (!(await staleAfter(e, title))) {
        setModalError(errorMessage(e, common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  const inForce = items?.find((i) => i.status === "PUBLISHED") ?? null;
  const unpublished = items?.filter((i) => i.status === "UNPUBLISHED") ?? [];
  const retired = items?.filter((i) => i.status === "RETIRED") ?? [];
  const highestSeq = Math.max(0, ...(items ?? []).map((i) => i.seq ?? 0));
  /** `name(loginId)`; terms the server made itself have no author account. */
  const author = (terms: TermsVersionDto) =>
    terms.createdByLoginId ? (
      <ActorName
        actorLoginId={terms.createdByLoginId}
        actorName={terms.createdByName}
        lang={lang}
      />
    ) : (
      t.systemAuthor
    );

  function meta(terms: TermsVersionDto): string {
    const written = formatDateTime(terms.createdAt);
    if (terms.status === "PUBLISHED") {
      return t.metaPublished(written, formatDateTime(terms.publishedAt ?? ""));
    }
    if (terms.status === "RETIRED") {
      return t.metaRetired(
        written,
        formatDateTime(terms.publishedAt ?? ""),
        formatDateTime(terms.retiredAt ?? "")
      );
    }
    return t.metaUnpublished(written);
  }

  function renderRow(terms: TermsVersionDto) {
    const expanded = open.has(terms.id);
    const Chevron = expanded ? ChevronDown : ChevronRight;
    const blocked = terms.status === "PUBLISHED";
    const seq = terms.seq ?? null;
    return (
      <li key={terms.id} data-testid={`terms-${terms.id}`}>
        {/* The whole header opens and closes the row and shares one hover area, the chevron included. */}
        <div
          onClick={() => toggle(terms.id)}
          className="flex cursor-pointer items-center gap-2 px-4 py-2.5 hover:bg-muted/50"
        >
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={t.toggleAria(terms.version, expanded)}
            className="flex min-w-0 flex-1 items-center rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 break-all font-medium">
                  {terms.version}
                </span>
                {seq !== null && (
                  <Badge
                    aria-label={t.seqAria(seq)}
                    data-testid="terms-seq"
                    variant={blocked ? "secondary" : "outline"}
                    className="min-w-[30px] tabular-nums"
                  >
                    {seq}
                  </Badge>
                )}
                <span className="min-w-0 truncate text-muted-foreground">
                  · {author(terms)}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {meta(terms)}
              </span>
            </span>
          </button>
          <span title={blocked ? t.deleteBlocked : undefined} className="shrink-0">
            <Button
              variant="destructive"
              size="icon-sm"
              disabled={blocked || busy}
              aria-label={t.deleteAria(terms.version)}
              onClick={(e) => {
                // Deleting must not also open or close the row.
                e.stopPropagation();
                setModalError(null);
                setPending({ type: "delete", terms });
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </span>
          {/* The row tints only on hover; an open row marks its chevron with a grey face. */}
          <span
            data-testid="terms-chevron"
            data-open={expanded}
            className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md ${
              expanded
                ? "bg-muted text-foreground"
                : "text-muted-foreground"
            }`}
          >
            <Chevron className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          </span>
        </div>
        {expanded && (
          <div className="px-4 pb-3.5 pt-0.5">
            <h4 className="font-medium">{t.textLabel}</h4>
            {/* The text is untrusted input: plain text only, line breaks kept. */}
            <div
              role="region"
              aria-label={t.textAria(terms.version)}
              data-testid="terms-text"
              className="mt-1.5 whitespace-pre-wrap break-words border-y py-2.5 leading-relaxed text-muted-foreground"
            >
              {terms.text}
            </div>
            <div className="mt-3.5 flex items-center justify-between gap-3">
              {terms.status !== "UNPUBLISHED" && (
                <p className="min-w-0 text-muted-foreground">
                  {terms.status === "PUBLISHED" ? t.inForceNote : t.retiredNote}
                </p>
              )}
              {terms.status === "UNPUBLISHED" && (
                <div className="ml-auto flex shrink-0 gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => openEdit(terms)}
                  >
                    {t.edit}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setModalError(null);
                      setPending({ type: "publish", terms });
                    }}
                  >
                    {t.publish}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </li>
    );
  }

  function section(
    title: string,
    hint: string | null,
    rows: TermsVersionDto[],
    empty: string | null
  ) {
    return (
      <section className="flex flex-col gap-2" aria-label={title}>
        <h3 className="flex items-baseline gap-2 text-sm font-medium">
          {title}
          {hint && <span className="font-normal text-muted-foreground">{hint}</span>}
        </h3>
        {rows.length > 0 ? (
          <SettingsCard className="overflow-hidden">
            <ul className="divide-y">{rows.map(renderRow)}</ul>
          </SettingsCard>
        ) : (
          empty && (
            <SettingsCard>
              <p className="px-4 py-3.5 text-muted-foreground">{empty}</p>
            </SettingsCard>
          )
        )}
      </section>
    );
  }

  const pendingModal = (() => {
    if (!pending) return null;
    const { terms } = pending;
    if (pending.type === "delete") {
      const seq = terms.seq ?? null;
      return {
        title: t.deleteTitle(terms.version),
        description:
          terms.status === "RETIRED" && seq !== null
            ? t.deleteDescRetired(seq)
            : t.deleteDescUnpublished,
        warning: undefined,
        confirmLabel: t.deleteConfirm,
        destructive: true,
        requireReason: true,
        note: null as string | null,
      };
    }
    const others = unpublished.filter((u) => u.id !== terms.id).map((u) => u.version);
    return {
      title: t.publishTitle(terms.version),
      description: t.publishDesc(terms.version, highestSeq + 1, inForce?.version ?? null),
      warning: t.publishWarning,
      confirmLabel: t.publishConfirm,
      destructive: false,
      requireReason: false,
      note: others.length > 0 ? t.otherUnpublished(others.join(", ")) : null,
    };
  })();

  if (items === null) return null;

  return (
    <div data-testid="terms-settings" className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">{t.intro}</p>
        <Button variant="default" disabled={busy} onClick={openAdd}>
          {t.add}
        </Button>
      </div>

      {section(t.sectionPublished, null, inForce ? [inForce] : [], null)}
      {section(t.sectionUnpublished, t.sectionUnpublishedHint, unpublished, t.emptyUnpublished)}
      {section(t.sectionRetired, null, retired, t.emptyRetired)}

      {draft && (
        <TermsEditor
          draft={draft}
          busy={busy}
          error={modalError}
          reference={items && !draft.terms ? latestWritten(items) : null}
          lang={lang}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={save}
        />
      )}

      {pending && pendingModal && (
        <ActionConfirmModal
          title={pendingModal.title}
          description={pendingModal.description}
          warning={pendingModal.warning}
          confirmLabel={pendingModal.confirmLabel}
          destructive={pendingModal.destructive}
          requireReason={pendingModal.requireReason}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setPending(null)}
          onConfirm={confirm}
        >
          {pendingModal.note && <p className="text-muted-foreground">{pendingModal.note}</p>}
        </ActionConfirmModal>
      )}
    </div>
  );
}

function TermsEditor({
  draft,
  busy,
  error,
  reference,
  lang,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  busy: boolean;
  error: string | null;
  /** The most recently written terms, named under the version field when adding. */
  reference: TermsVersionDto | null;
  lang: ConsoleLanguage;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSave: (thenPublish: boolean) => Promise<void>;
}) {
  const t = getMessages(lang).termsVersions;
  const common = getMessages(lang).common;
  const editing = draft.terms !== undefined;
  const ready = isValidTermsVersion(draft.version) && isValidTermsText(draft.text);
  const versionInput = useRef<HTMLInputElement>(null);
  return (
    <ConsoleDialog
      title={draft.terms ? t.editTitle(draft.terms.version) : t.addTitle}
      description={editing ? t.editHelp : t.addHelp}
      busy={busy}
      // A stray key must not throw away a long text.
      keepOnEscape
      lang={lang}
      initialFocus={versionInput}
      className="sm:max-w-lg"
      onClose={onCancel}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            {common.cancel}
          </Button>
          <BusyButton
            busy={busy}
            busyText={common.processing}
            disabled={busy || !ready}
            onClick={() => void onSave(false)}
            variant="outline"
          >
            {t.save}
          </BusyButton>
          <Button disabled={busy || !ready} onClick={() => void onSave(true)}>
            {t.saveAndPublish}
          </Button>
        </>
      }
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="terms-version-input">{t.versionLabel}</FieldLabel>
          <Input
            ref={versionInput}
            id="terms-version-input"
            type="text"
            value={draft.version}
            maxLength={MAX_TERMS_VERSION_CHARS}
            disabled={busy}
            onChange={(e) => onChange({ ...draft, version: e.target.value })}
          />
          <FieldDescription>{t.versionHint}</FieldDescription>
          {reference && <FieldDescription>{t.latestWritten(reference.version)}</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel htmlFor="terms-text-input">{t.textLabel}</FieldLabel>
          <Textarea
            id="terms-text-input"
            rows={6}
            value={draft.text}
            maxLength={MAX_TERMS_TEXT_CHARS}
            disabled={busy}
            onChange={(e) => onChange({ ...draft, text: e.target.value })}
            className="max-h-[50vh] min-h-36"
          />
          <FieldDescription className="flex justify-between gap-3">
            <span>{t.textHint}</span>
            <span className="shrink-0 tabular-nums">
              {[...draft.text].length.toLocaleString()} / {MAX_TERMS_TEXT_CHARS.toLocaleString()}
            </span>
          </FieldDescription>
        </Field>
      </FieldGroup>

      {error && (
        <Alert variant="destructive">
          <OctagonAlertIcon aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </ConsoleDialog>
  );
}
