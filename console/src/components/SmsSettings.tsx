import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, Trash2 } from "lucide-react";
import {
  ApiClientError,
  type AdminApiClient,
  type AdminSmsSettingsDto,
  type AdminSmsSettingsUpdateRequest,
} from "../lib/api-client";
import {
  describeFailure,
  errorMessage,
  type Failure,
} from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { FilterMenu } from "./FilterMenu";
import { InfoTip } from "./InfoTip";
import { SegmentedControl } from "./SegmentedControl";
import { Timestamp } from "./Timestamp";

export interface SmsSettingsProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
}

type BodyFormat = "JSON" | "FORM";
type NumberFormat = "NATIONAL" | "INTERNATIONAL" | "INTERNATIONAL_NO_PLUS";
const BODY_FORMATS: readonly BodyFormat[] = ["JSON", "FORM"];
const NUMBER_FORMATS: readonly NumberFormat[] = [
  "NATIONAL",
  "INTERNATIONAL",
  "INTERNATIONAL_NO_PLUS",
];

const SAMPLE_BODY = '{\n  "to": "{to}",\n  "text": "{text}"\n}';

interface Row {
  name: string;
  value: string;
}

interface SecretRow extends Row {
  /** The name is saved on the server, so an empty value keeps it. */
  saved: boolean;
}

interface Draft {
  url: string;
  bodyFormat: BodyFormat;
  jsonBody: string;
  formFields: Row[];
  headers: Row[];
  secrets: SecretRow[];
  numberFormat: NumberFormat;
  countryCode: string;
  successPointer: string;
  /** Comma-separated. */
  successValues: string;
  caPem: string;
  /** The overall limit of texts in 24 hours, as typed. */
  dailyLimit: string;
}

type Dialog = "edit" | "test" | "remove";

const INPUT =
  "mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60";
const CODE_INPUT = `${INPUT} font-mono text-[11.5px]`;
const LABEL = "block text-[12px] font-semibold text-[var(--text-primary)]";
const HELP = "mt-1 text-[11.5px] text-[var(--text-muted)]";
const BUTTON =
  "btn-outline whitespace-nowrap rounded-[var(--radius-md)] px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40";
const ICON_BUTTON =
  "rounded-[var(--radius-sm)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--status-danger)] disabled:opacity-40";

function emptyDraft(): Draft {
  return {
    url: "",
    bodyFormat: "JSON",
    jsonBody: SAMPLE_BODY,
    formFields: [
      { name: "to", value: "{to}" },
      { name: "text", value: "{text}" },
    ],
    headers: [],
    secrets: [],
    numberFormat: "NATIONAL",
    countryCode: "82",
    successPointer: "",
    successValues: "",
    caPem: "",
    dailyLimit: "200",
  };
}

function draftOf(saved: AdminSmsSettingsDto): Draft {
  const empty = emptyDraft();
  if (!saved.configured) return { ...empty, dailyLimit: String(saved.dailyLimit) };
  return {
    url: saved.url ?? "",
    bodyFormat: BODY_FORMATS.find((v) => v === saved.bodyFormat) ?? "JSON",
    jsonBody: saved.jsonBody ?? empty.jsonBody,
    formFields: saved.formFields.length ? saved.formFields : empty.formFields,
    headers: saved.headers,
    secrets: saved.secretNames.map((name) => ({
      name,
      value: "",
      saved: true,
    })),
    numberFormat:
      NUMBER_FORMATS.find((v) => v === saved.numberFormat) ?? "NATIONAL",
    countryCode: saved.countryCode ?? "82",
    successPointer: saved.successPointer ?? "",
    successValues: saved.successValues.join(", "),
    caPem: saved.caPem ?? "",
    dailyLimit: String(saved.dailyLimit),
  };
}

/** Scheme, host and port of an address, or `null` while it is not one yet. */
function originOf(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

const isPlain = (url: string) => url.trim().toLowerCase().startsWith("http://");

/** A saved secret is kept only while the address reaches the same server (ADR-0056). */
function sameServer(draft: Draft, saved: AdminSmsSettingsDto): boolean {
  return saved.url !== undefined && originOf(draft.url) === originOf(saved.url ?? "");
}

const filled = (rows: Row[]) =>
  rows.filter((r) => r.name.trim() !== "" || r.value !== "");

const successValues = (raw: string) =>
  raw
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

/** Whether the draft can be sent: what the server would refuse outright is held back here. */
function draftReady(draft: Draft, saved: AdminSmsSettingsDto): boolean {
  const keeps = sameServer(draft, saved);
  const body =
    draft.bodyFormat === "JSON"
      ? draft.jsonBody.trim() !== ""
      : filled(draft.formFields).some((f) => f.name.trim() !== "");
  const secrets = isPlain(draft.url)
    ? true
    : draft.secrets.every(
        (s) => s.name.trim() !== "" && (s.value !== "" || (s.saved && keeps))
      );
  return (
    originOf(draft.url) !== null &&
    body &&
    secrets &&
    /^[1-9]\d{0,2}$/.test(draft.countryCode) &&
    /^[1-9]\d{0,4}$/.test(draft.dailyLimit) &&
    Number(draft.dailyLimit) <= 10000 &&
    (draft.successPointer.trim() !== "") ===
      (successValues(draft.successValues).length > 0)
  );
}

function requestOf(
  draft: Draft,
  version: number,
  reason: string
): AdminSmsSettingsUpdateRequest {
  const plain = isPlain(draft.url);
  const values = successValues(draft.successValues);
  return {
    version,
    url: draft.url.trim(),
    headers: filled(draft.headers),
    bodyFormat: draft.bodyFormat,
    ...(draft.bodyFormat === "JSON"
      ? { jsonBody: draft.jsonBody.trim() }
      : { formFields: filled(draft.formFields) }),
    // An `http` address takes neither secrets nor a certificate authority.
    secrets: plain
      ? []
      : draft.secrets.map((s) => ({
          name: s.name.trim(),
          ...(s.value ? { value: s.value } : {}),
        })),
    ...(draft.successPointer.trim()
      ? { successPointer: draft.successPointer.trim(), successValues: values }
      : {}),
    countryCode: draft.countryCode,
    numberFormat: draft.numberFormat,
    dailyLimit: Number(draft.dailyLimit),
    ...(!plain && draft.caPem.trim() ? { caPem: draft.caPem.trim() } : {}),
    reason,
  };
}

const withoutSecretValues = (draft: Draft): Draft => ({
  ...draft,
  secrets: draft.secrets.map((s) => ({ ...s, value: "" })),
});

/**
 * The SMS gateway of `설정 > 연동` (issue #93, ADR-0056): one described `POST` request. A save
 * clears the last test result, and only a gateway whose test send passed counts as available.
 * Secrets are typed here but never come back; the screen shows their names only.
 */
export function SmsSettings({ api, lang = "ko", onError }: SmsSettingsProps) {
  const t = getMessages(lang);
  const m = t.settings.sms;
  const [saved, setSaved] = useState<AdminSmsSettingsDto | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSaved(await api.getSmsSettings());
    } catch (e) {
      onError(describeFailure(e, m.loadFailed, lang));
    }
  }, [api, lang, m.loadFailed, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!saved) return null;

  function open(next: Dialog) {
    if (!saved) return;
    setModalError(null);
    if (next === "edit") setDraft(draftOf(saved));
    if (next === "test") setTestTo("");
    setDialog(next);
  }

  /** A stale version or a missing connection closes the dialog and shows what is there now. */
  async function closeStale(e: unknown, title: string) {
    setDialog(null);
    onError(describeFailure(e, title, lang));
    await load();
  }

  /** What the dialog says: the field's own sentence when the server names one. */
  function refusal(e: unknown): string {
    if (e instanceof ApiClientError && e.body.code === "validation_error") {
      const details = e.body.details as { field?: unknown } | undefined;
      const own =
        typeof details?.field === "string" ? m.fieldErrors[details.field] : null;
      if (own) return own;
    }
    return errorMessage(e, t.common.requestFailed, lang);
  }

  async function confirmEdit(payload: {
    reason: string;
    reauthPassword: string;
  }) {
    if (!saved || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      setSaved(
        await api.saveSmsSettings(
          requestOf(draft, saved.version, payload.reason)
        )
      );
      // The typed secrets do not stay in memory longer than the dialog.
      setDraft(withoutSecretValues);
      setDialog(null);
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) {
        setDraft(withoutSecretValues);
        await closeStale(e, m.saveFailed);
      } else {
        // The dialog stays with what was typed, so one wrong field is all there is to fix.
        setModalError(refusal(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmTest(payload: { reauthPassword: string }) {
    if (!saved || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      const result = await api.testSmsSettings(saved.version, testTo.trim());
      setSaved(result.settings);
      if (result.ok) {
        setDialog(null);
      } else {
        setModalError(
          m.testFailures[result.failure ?? "send_failed"] ?? m.testFailed
        );
      }
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409)
        await closeStale(e, m.testFailed);
      else setModalError(refusal(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove(payload: {
    reason: string;
    reauthPassword: string;
  }) {
    if (!saved || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      setSaved(await api.deleteSmsSettings(saved.version, payload.reason));
      setDialog(null);
    } catch (e) {
      if (
        e instanceof ApiClientError &&
        (e.status === 409 || e.status === 404)
      ) {
        await closeStale(e, m.removeFailed);
      } else {
        setModalError(refusal(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const status = !saved.configured
    ? m.statusNone
    : saved.available
      ? m.statusAvailable
      : m.statusUntested;

  return (
    <section aria-labelledby="sms-heading" className="space-y-2">
      <h3
        id="sms-heading"
        className="text-[12px] font-semibold text-[var(--text-muted)]"
      >
        {m.heading}
      </h3>
      <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] px-4 py-3.5 text-[13px]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p
              data-testid="sms-status"
              className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]"
            >
              {saved.configured &&
                (saved.available ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]"
                    strokeWidth={2.1}
                    aria-hidden="true"
                  />
                ) : (
                  <Clock
                    className="h-3.5 w-3.5 shrink-0 text-[var(--status-warn)]"
                    strokeWidth={2.1}
                    aria-hidden="true"
                  />
                ))}
              {status}
            </p>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              {m.help}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {saved.configured ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open("test")}
                  className={BUTTON}
                >
                  {m.test}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open("edit")}
                  className={BUTTON}
                >
                  {m.edit}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => open("remove")}
                  aria-label={m.remove}
                  title={m.remove}
                  className={ICON_BUTTON}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => open("edit")}
                className={BUTTON}
              >
                {m.register}
              </button>
            )}
          </div>
        </div>

        {saved.configured && <Summary saved={saved} lang={lang} />}
      </div>

      {dialog === "edit" && (
        <ActionConfirmModal
          title={saved.configured ? m.editTitle : m.registerTitle}
          description={m.editDesc}
          confirmLabel={m.editConfirm}
          requireReason
          requireReauth
          confirmBlocked={!draftReady(draft, saved)}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => {
            setDraft(withoutSecretValues);
            setDialog(null);
          }}
          onConfirm={confirmEdit}
        >
          <SmsForm
            draft={draft}
            saved={saved}
            lang={lang}
            disabled={busy}
            onChange={setDraft}
          />
        </ActionConfirmModal>
      )}

      {dialog === "test" && (
        <ActionConfirmModal
          title={m.testTitle}
          description={m.testDesc}
          confirmLabel={m.testConfirm}
          requireReauth
          confirmBlocked={testTo.trim() === ""}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setDialog(null)}
          onConfirm={confirmTest}
        >
          <div className="mt-4">
            <label htmlFor="sms-test-to" className={LABEL}>
              {m.testToLabel}
            </label>
            <input
              id="sms-test-to"
              type="tel"
              autoFocus
              autoComplete="off"
              maxLength={30}
              value={testTo}
              disabled={busy}
              onChange={(e) => setTestTo(e.target.value)}
              className={INPUT}
            />
          </div>
        </ActionConfirmModal>
      )}

      {dialog === "remove" && (
        <ActionConfirmModal
          title={m.removeTitle}
          description={m.removeDesc}
          confirmLabel={m.removeConfirm}
          destructive
          requireReason
          requireReauth
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setDialog(null)}
          onConfirm={confirmRemove}
        />
      )}
    </section>
  );
}

function Summary({
  saved,
  lang,
}: {
  saved: AdminSmsSettingsDto;
  lang: ConsoleLanguage;
}) {
  const m = getMessages(lang).settings.sms;
  const format = NUMBER_FORMATS.find((v) => v === saved.numberFormat);
  const rows: [string, React.ReactNode][] = [
    [m.urlRow, saved.url],
    [
      m.bodyRow,
      m.bodyFormats[saved.bodyFormat === "FORM" ? "FORM" : "JSON"],
    ],
  ];
  if (saved.headers.length)
    rows.push([m.headersRow, saved.headers.map((h) => h.name).join(", ")]);
  if (saved.secretNames.length)
    rows.push([m.secretsRow, m.secretsSaved(saved.secretNames.join(", "))]);
  rows.push([
    m.numberRow,
    m.numberText(
      format ? m.numberFormats[format] : (saved.numberFormat ?? ""),
      saved.countryCode ?? ""
    ),
  ]);
  rows.push([
    m.successRow,
    saved.successPointer
      ? m.successText(saved.successPointer, saved.successValues.join(", "))
      : m.successDefault,
  ]);
  if (saved.caPem) rows.push([m.caRow, m.caSaved]);
  rows.push([m.limitRow, m.limitText(saved.dailyLimit, saved.messagesLast24Hours)]);
  if (saved.testedAt)
    rows.push([m.testedAt, <Timestamp value={saved.testedAt} />]);
  const { queued, sentLast24Hours, failedLast24Hours, lastFailure } = saved.outbox;
  rows.push([m.outboxRow, m.outboxText(queued, sentLast24Hours, failedLast24Hours)]);
  if (lastFailure)
    rows.push([m.outboxLastFailure, m.outboxFailures[lastFailure] ?? lastFailure]);

  return (
    <dl
      data-testid="sms-summary"
      className="mt-3 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t border-[var(--border-soft)] pt-3 text-[12.5px]"
    >
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-[var(--text-muted)]">{label}</dt>
          <dd className="break-all text-[var(--text-primary)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Name and value rows: headers, form fields or secrets. */
function Rows<T extends Row>({
  id,
  title,
  rows,
  blank,
  lang,
  disabled,
  secret,
  onChange,
}: {
  id: string;
  title: string;
  rows: T[];
  blank: T;
  lang: ConsoleLanguage;
  disabled: boolean;
  /** Values are typed as passwords; the placeholder says when empty keeps the saved one. */
  secret?: { keeps: (row: T) => boolean };
  onChange: (rows: T[]) => void;
}) {
  const m = getMessages(lang).settings.sms;
  const set = (index: number, patch: Partial<Row>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div role="group" aria-label={title}>
      <p className={LABEL}>{title}</p>
      {rows.map((row, index) => (
        <div
          key={index}
          className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-end gap-2"
        >
          <input
            aria-label={m.nameLabel(title, index + 1)}
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            placeholder={m.namePlaceholder}
            value={row.name}
            disabled={disabled}
            onChange={(e) => set(index, { name: e.target.value })}
            className={CODE_INPUT}
          />
          <input
            id={`${id}-${index}`}
            aria-label={m.valueLabel(title, index + 1)}
            type={secret ? "password" : "text"}
            autoComplete={secret ? "new-password" : "off"}
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            spellCheck={false}
            maxLength={secret ? 4096 : 1024}
            placeholder={
              secret?.keeps(row) ? m.secretKeepPlaceholder : m.valuePlaceholder
            }
            value={row.value}
            disabled={disabled}
            onChange={(e) => set(index, { value: e.target.value })}
            className={CODE_INPUT}
          />
          <button
            type="button"
            disabled={disabled}
            aria-label={m.removeRow(title, index + 1)}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
            className={ICON_BUTTON}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange([...rows, { ...blank }])}
        className={`${BUTTON} mt-1.5`}
      >
        {m.addRow(title)}
      </button>
    </div>
  );
}

function SmsForm({
  draft,
  saved,
  lang,
  disabled,
  onChange,
}: {
  draft: Draft;
  saved: AdminSmsSettingsDto;
  lang: ConsoleLanguage;
  disabled: boolean;
  onChange: (draft: Draft) => void;
}) {
  const m = getMessages(lang).settings.sms;
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const plain = isPlain(draft.url);
  const keeps = sameServer(draft, saved);
  const retype =
    !plain &&
    !keeps &&
    originOf(draft.url) !== null &&
    draft.secrets.some((s) => s.saved);
  return (
    <div data-testid="sms-form" className="mt-4 space-y-3.5">
      <div>
        <label htmlFor="sms-url" className={LABEL}>
          {m.urlLabel}
        </label>
        <input
          id="sms-url"
          type="url"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          placeholder="https://"
          value={draft.url}
          disabled={disabled}
          onChange={(e) => set({ url: e.target.value })}
          className={INPUT}
        />
        <p className={HELP}>{m.urlHelp}</p>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <p className={LABEL}>{m.bodyFormatLabel}</p>
          <InfoTip label={m.slotsLabel}>{m.slotsHelp}</InfoTip>
        </div>
        <div className="mt-1.5">
          <SegmentedControl
            label={m.bodyFormatLabel}
            value={draft.bodyFormat}
            options={BODY_FORMATS.map((v) => ({
              value: v,
              label: m.bodyFormats[v],
            }))}
            onChange={(bodyFormat) => set({ bodyFormat })}
            segmentWidth="w-20"
            disabled={disabled}
          />
        </div>
      </div>

      {draft.bodyFormat === "JSON" ? (
        <div>
          <label htmlFor="sms-json" className={LABEL}>
            {m.jsonBodyLabel}
          </label>
          <textarea
            id="sms-json"
            rows={6}
            spellCheck={false}
            maxLength={8192}
            value={draft.jsonBody}
            disabled={disabled}
            onChange={(e) => set({ jsonBody: e.target.value })}
            className={CODE_INPUT}
          />
        </div>
      ) : (
        <Rows
          id="sms-field"
          title={m.formFieldsLabel}
          rows={draft.formFields}
          blank={{ name: "", value: "" }}
          lang={lang}
          disabled={disabled}
          onChange={(formFields) => set({ formFields })}
        />
      )}

      <Rows
        id="sms-header"
        title={m.headersLabel}
        rows={draft.headers}
        blank={{ name: "", value: "" }}
        lang={lang}
        disabled={disabled}
        onChange={(headers) => set({ headers })}
      />

      {plain ? (
        <p className={HELP}>{m.secretsNeedHttps}</p>
      ) : (
        <div>
          <Rows
            id="sms-secret"
            title={m.secretsLabel}
            rows={draft.secrets}
            blank={{ name: "", value: "", saved: false }}
            lang={lang}
            disabled={disabled}
            secret={{ keeps: (row) => row.saved && keeps }}
            onChange={(secrets) =>
              set({
                // A renamed secret is a new one: nothing is kept under the new name.
                secrets: secrets.map((s) => ({
                  ...s,
                  saved: s.saved && saved.secretNames.includes(s.name),
                })),
              })
            }
          />
          {retype && (
            <p
              role="note"
              className="mt-2 rounded-[var(--radius-sm)] border border-[var(--status-warn)] bg-[var(--status-warn-soft)] px-3 py-2 text-[12px] text-[var(--text-primary)]"
            >
              {m.secretsRetype}
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_6rem] items-end gap-3">
        <div>
          <p className={LABEL}>{m.numberFormatLabel}</p>
          <div className="mt-1.5">
            <FilterMenu
              menuLabel={m.numberFormatLabel}
              value={draft.numberFormat}
              options={NUMBER_FORMATS.map((v) => ({
                value: v,
                label: m.numberFormats[v],
              }))}
              onChange={(numberFormat) => set({ numberFormat })}
              emphasizeChange={false}
              disabled={disabled}
            />
          </div>
        </div>
        <div>
          <label htmlFor="sms-country" className={LABEL}>
            {m.countryLabel}
          </label>
          <input
            id="sms-country"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            value={draft.countryCode}
            disabled={disabled}
            onChange={(e) =>
              set({ countryCode: e.target.value.replace(/\D/g, "") })
            }
            className={INPUT}
          />
        </div>
      </div>

      <div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sms-pointer" className={LABEL}>
              {m.successPointerLabel}
            </label>
            <input
              id="sms-pointer"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              value={draft.successPointer}
              disabled={disabled}
              onChange={(e) => set({ successPointer: e.target.value })}
              className={CODE_INPUT}
            />
          </div>
          <div>
            <label htmlFor="sms-values" className={LABEL}>
              {m.successValuesLabel}
            </label>
            <input
              id="sms-values"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={draft.successValues}
              disabled={disabled}
              onChange={(e) => set({ successValues: e.target.value })}
              className={CODE_INPUT}
            />
          </div>
        </div>
        <p className={HELP}>{m.successHelp}</p>
      </div>

      <div>
        <label htmlFor="sms-limit" className={LABEL}>
          {m.dailyLimitLabel}
        </label>
        <input
          id="sms-limit"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          value={draft.dailyLimit}
          disabled={disabled}
          onChange={(e) => set({ dailyLimit: e.target.value.replace(/\D/g, "") })}
          className={`${INPUT} w-28`}
        />
        <p className={HELP}>{m.dailyLimitHelp}</p>
      </div>

      {!plain && (
        <div>
          <label htmlFor="sms-ca" className={LABEL}>
            {m.caLabel}
          </label>
          <textarea
            id="sms-ca"
            rows={3}
            spellCheck={false}
            maxLength={16384}
            value={draft.caPem}
            disabled={disabled}
            onChange={(e) => set({ caPem: e.target.value })}
            className={CODE_INPUT}
          />
          <p className={HELP}>{m.caHelp}</p>
        </div>
      )}
    </div>
  );
}
