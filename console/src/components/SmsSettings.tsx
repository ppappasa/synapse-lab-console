import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Trash2, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
import {
  IntegrationCard,
  type IntegrationDialog,
  type IntegrationFact,
} from "./IntegrationCard";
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
  const [dialog, setDialog] = useState<IntegrationDialog | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const testInput = useRef<HTMLInputElement>(null);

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

  function open(next: IntegrationDialog) {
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

  return (
    <>
      <IntegrationCard
        name="sms"
        words={m}
        configured={saved.configured}
        available={saved.available}
        busy={busy}
        facts={saved.configured ? factsOf(saved, lang) : []}
        onOpen={open}
      />

      {dialog === "edit" && (
        <ActionConfirmModal
          title={saved.configured ? m.editTitle : m.registerTitle}
          description={m.editDesc}
          confirmLabel={m.editConfirm}
          requireReason
          requireReauth
          initialFocus={urlInput}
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
            firstInput={urlInput}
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
          initialFocus={testInput}
          confirmBlocked={testTo.trim() === ""}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setDialog(null)}
          onConfirm={confirmTest}
        >
          <Field>
            <FieldLabel htmlFor="sms-test-to">{m.testToLabel}</FieldLabel>
            <Input
              ref={testInput}
              id="sms-test-to"
              type="tel"
              autoComplete="off"
              maxLength={30}
              value={testTo}
              disabled={busy}
              onChange={(e) => setTestTo(e.target.value)}
            />
          </Field>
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
    </>
  );
}

function factsOf(saved: AdminSmsSettingsDto, lang: ConsoleLanguage): IntegrationFact[] {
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

  return rows.map(([label, value]) => ({ label, value }));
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
    <Field aria-label={title}>
      <FieldTitle>{title}</FieldTitle>
      {rows.map((row, index) => (
        <div
          key={index}
          className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2"
        >
          <Input
            aria-label={m.nameLabel(title, index + 1)}
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            placeholder={m.namePlaceholder}
            value={row.name}
            disabled={disabled}
            onChange={(e) => set(index, { name: e.target.value })}
            className="font-mono"
          />
          <Input
            id={`${id}-${index}`}
            aria-label={m.valueLabel(title, index + 1)}
            type={secret ? "password" : "text"}
            autoComplete={secret ? "new-password" : "off"}
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            spellCheck={false}
            maxLength={secret ? 4096 : 1024}
            placeholder={secret?.keeps(row) ? m.secretKeepPlaceholder : m.valuePlaceholder}
            value={row.value}
            disabled={disabled}
            onChange={(e) => set(index, { value: e.target.value })}
            className="font-mono"
          />
          <Button
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={m.removeRow(title, index + 1)}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ))}
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onChange([...rows, { ...blank }])}
        >
          {m.addRow(title)}
        </Button>
      </div>
    </Field>
  );
}

function SmsForm({
  draft,
  saved,
  lang,
  disabled,
  firstInput,
  onChange,
}: {
  draft: Draft;
  saved: AdminSmsSettingsDto;
  lang: ConsoleLanguage;
  disabled: boolean;
  firstInput: RefObject<HTMLInputElement | null>;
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
    <FieldGroup data-testid="sms-form" className="gap-4">
      <Field>
        <FieldLabel htmlFor="sms-url">{m.urlLabel}</FieldLabel>
        <Input
          ref={firstInput}
          id="sms-url"
          type="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          placeholder="https://"
          value={draft.url}
          disabled={disabled}
          onChange={(e) => set({ url: e.target.value })}
        />
        <FieldDescription>{m.urlHelp}</FieldDescription>
      </Field>

      <Field>
        <div className="flex items-center justify-between gap-2">
          <FieldTitle>{m.bodyFormatLabel}</FieldTitle>
          <InfoTip label={m.slotsLabel}>{m.slotsHelp}</InfoTip>
        </div>
        <div>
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
      </Field>

      {draft.bodyFormat === "JSON" ? (
        <Field>
          <FieldLabel htmlFor="sms-json">{m.jsonBodyLabel}</FieldLabel>
          <Textarea
            id="sms-json"
            spellCheck={false}
            maxLength={8192}
            value={draft.jsonBody}
            disabled={disabled}
            onChange={(e) => set({ jsonBody: e.target.value })}
            className="max-h-72 min-h-32 font-mono"
          />
        </Field>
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
        <FieldDescription>{m.secretsNeedHttps}</FieldDescription>
      ) : (
        <>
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
            <Alert role="note">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertDescription>{m.secretsRetype}</AlertDescription>
            </Alert>
          )}
        </>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <Field>
          <FieldTitle>{m.numberFormatLabel}</FieldTitle>
          <div>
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
        </Field>
        <Field>
          <FieldLabel htmlFor="sms-country">{m.countryLabel}</FieldLabel>
          <Input
            id="sms-country"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            value={draft.countryCode}
            disabled={disabled}
            onChange={(e) => set({ countryCode: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor="sms-pointer">{m.successPointerLabel}</FieldLabel>
            <Input
              id="sms-pointer"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              value={draft.successPointer}
              disabled={disabled}
              onChange={(e) => set({ successPointer: e.target.value })}
              className="font-mono"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="sms-values">{m.successValuesLabel}</FieldLabel>
            <Input
              id="sms-values"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={draft.successValues}
              disabled={disabled}
              onChange={(e) => set({ successValues: e.target.value })}
              className="font-mono"
            />
          </Field>
        </div>
        <FieldDescription>{m.successHelp}</FieldDescription>
      </div>

      <Field>
        <FieldLabel htmlFor="sms-limit">{m.dailyLimitLabel}</FieldLabel>
        <div>
          <Input
            id="sms-limit"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            value={draft.dailyLimit}
            disabled={disabled}
            onChange={(e) => set({ dailyLimit: e.target.value.replace(/\D/g, "") })}
            className="w-28"
          />
        </div>
        <FieldDescription>{m.dailyLimitHelp}</FieldDescription>
      </Field>

      {!plain && (
        <Field>
          <FieldLabel htmlFor="sms-ca">{m.caLabel}</FieldLabel>
          <Textarea
            id="sms-ca"
            spellCheck={false}
            maxLength={16384}
            value={draft.caPem}
            disabled={disabled}
            onChange={(e) => set({ caPem: e.target.value })}
            className="max-h-48 min-h-20 font-mono"
          />
          <FieldDescription>{m.caHelp}</FieldDescription>
        </Field>
      )}
    </FieldGroup>
  );
}
