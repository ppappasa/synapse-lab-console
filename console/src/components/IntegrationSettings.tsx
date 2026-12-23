import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  type AdminMailSettingsDto,
  type AdminMailSettingsUpdateRequest,
} from "../lib/api-client";
import {
  describeFailure,
  errorMessage,
  type Failure,
} from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { FilterMenu } from "./FilterMenu";
import {
  IntegrationCard,
  type IntegrationDialog,
  type IntegrationFact,
} from "./IntegrationCard";
import { SmsSettings } from "./SmsSettings";
import { Timestamp } from "./Timestamp";

export interface IntegrationSettingsProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
}

type Security = "TLS" | "STARTTLS" | "NONE";
const SECURITY_VALUES: readonly Security[] = ["TLS", "STARTTLS", "NONE"];

/** The ports people expect for each way of encrypting; a hint when the choice changes. */
const DEFAULT_PORT: Record<Security, string> = {
  TLS: "465",
  STARTTLS: "587",
  NONE: "25",
};

interface Draft {
  host: string;
  port: string;
  security: Security;
  username: string;
  /** Empty keeps the saved password. */
  password: string;
  fromAddress: string;
  fromName: string;
  caPem: string;
}

function emptyDraft(): Draft {
  return {
    host: "",
    port: DEFAULT_PORT.STARTTLS,
    security: "STARTTLS",
    username: "",
    password: "",
    fromAddress: "",
    fromName: "",
    caPem: "",
  };
}

function draftOf(saved: AdminMailSettingsDto): Draft {
  if (!saved.configured) return emptyDraft();
  const security =
    SECURITY_VALUES.find((v) => v === saved.security) ?? "STARTTLS";
  return {
    host: saved.host ?? "",
    port: String(saved.port ?? DEFAULT_PORT[security]),
    security,
    username: saved.username ?? "",
    password: "",
    fromAddress: saved.fromAddress ?? "",
    fromName: saved.fromName ?? "",
    caPem: saved.caPem ?? "",
  };
}

/** Whether the draft can be sent: what the server would refuse outright is held back here. */
function draftReady(draft: Draft, hasPassword: boolean): boolean {
  const port = Number(draft.port);
  const account = draft.username.trim() !== "";
  return (
    draft.host.trim() !== "" &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535 &&
    draft.fromAddress.trim() !== "" &&
    (!account || draft.password !== "" || hasPassword) &&
    !(account && draft.security === "NONE")
  );
}

/**
 * `설정 > 연동`: the mail (SMTP) connection of this installation (issue #93, ADR-0051), with the
 * SMS gateway below it ({@link SmsSettings}). Nothing is
 * required to be set up. A save clears the last test result, and only a connection whose test
 * send passed counts as available. The password is typed here but never comes back; the form
 * shows only that one is saved. Changes, tests and deletions each ask for a reason (where one
 * applies) and the password again, and the screen shows what the server confirmed.
 */
export function IntegrationSettings({
  api,
  lang = "ko",
  onError,
}: IntegrationSettingsProps) {
  const t = getMessages(lang);
  const m = t.settings.mail;
  const [saved, setSaved] = useState<AdminMailSettingsDto | null>(null);
  const [dialog, setDialog] = useState<IntegrationDialog | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const hostInput = useRef<HTMLInputElement>(null);
  const testInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setSaved(await api.getMailSettings());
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

  async function confirmEdit(payload: {
    reason: string;
    reauthPassword: string;
  }) {
    if (!saved || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      const username = draft.username.trim();
      const body: AdminMailSettingsUpdateRequest = {
        version: saved.version,
        host: draft.host.trim(),
        port: Number(draft.port),
        security: draft.security,
        fromAddress: draft.fromAddress.trim(),
        reason: payload.reason,
        ...(username ? { username } : {}),
        ...(username && draft.password ? { password: draft.password } : {}),
        ...(draft.fromName.trim() ? { fromName: draft.fromName.trim() } : {}),
        ...(draft.caPem.trim() ? { caPem: draft.caPem.trim() } : {}),
      };
      setSaved(await api.saveMailSettings(body));
      setDialog(null);
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409)
        await closeStale(e, m.saveFailed);
      else setModalError(errorMessage(e, t.common.requestFailed, lang));
    } finally {
      setBusy(false);
      // The typed password does not stay in memory longer than the dialog.
      setDraft((d) => ({ ...d, password: "" }));
    }
  }

  async function confirmTest(payload: { reauthPassword: string }) {
    if (!saved || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      const result = await api.testMailSettings(saved.version, testTo.trim());
      setSaved(result.settings);
      if (result.ok) {
        setDialog(null);
      } else {
        setModalError(
          m.testFailures[result.failure ?? "send_failed"] ?? m.testFailed,
        );
      }
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409)
        await closeStale(e, m.testFailed);
      else setModalError(errorMessage(e, t.common.requestFailed, lang));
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
      setSaved(await api.deleteMailSettings(saved.version, payload.reason));
      setDialog(null);
    } catch (e) {
      if (
        e instanceof ApiClientError &&
        (e.status === 409 || e.status === 404)
      ) {
        await closeStale(e, m.removeFailed);
      } else {
        setModalError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="integration-settings" className="flex flex-col gap-6">
      <IntegrationCard
        name="mail"
        words={m}
        configured={saved.configured}
        available={saved.available}
        busy={busy}
        facts={saved.configured ? factsOf(saved, lang) : []}
        onOpen={open}
      />

      <SmsSettings api={api} lang={lang} onError={onError} />

      {dialog === "edit" && (
        <ActionConfirmModal
          title={saved.configured ? m.editTitle : m.registerTitle}
          description={m.editDesc}
          confirmLabel={m.editConfirm}
          requireReason
          requireReauth
          initialFocus={hostInput}
          confirmBlocked={!draftReady(draft, saved.hasPassword)}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => {
            setDraft((d) => ({ ...d, password: "" }));
            setDialog(null);
          }}
          onConfirm={confirmEdit}
        >
          <MailForm
            draft={draft}
            hasPassword={saved.hasPassword}
            lang={lang}
            disabled={busy}
            firstInput={hostInput}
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
            <FieldLabel htmlFor="mail-test-to">{m.testToLabel}</FieldLabel>
            <Input
              ref={testInput}
              id="mail-test-to"
              type="email"
              autoComplete="off"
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
    </div>
  );
}

function factsOf(saved: AdminMailSettingsDto, lang: ConsoleLanguage): IntegrationFact[] {
  const m = getMessages(lang).settings.mail;
  const facts: IntegrationFact[] = [
    { label: m.serverRow, value: `${saved.host}:${saved.port}` },
    {
      label: m.securityRow,
      value: m.securityNames[(saved.security as Security) ?? "NONE"] ?? saved.security,
    },
    {
      label: m.accountRow,
      value: saved.username
        ? `${saved.username}${saved.hasPassword ? ` (${m.passwordSaved})` : ""}`
        : m.noAccount,
    },
    {
      label: m.fromRow,
      value: saved.fromName ? `${saved.fromName} <${saved.fromAddress}>` : saved.fromAddress,
    },
  ];
  if (saved.caPem) facts.push({ label: m.caRow, value: m.caSaved });
  if (saved.testedAt)
    facts.push({ label: m.testedAt, value: <Timestamp value={saved.testedAt} /> });
  const { queued, sentLast24Hours, failedLast24Hours, lastFailure } = saved.outbox;
  facts.push({
    label: m.outboxRow,
    value: m.outboxText(queued, sentLast24Hours, failedLast24Hours),
    testId: "mail-outbox",
  });
  if (lastFailure)
    facts.push({
      label: m.outboxLastFailure,
      value: m.outboxFailures[lastFailure] ?? lastFailure,
      testId: "mail-outbox-failure",
    });
  return facts;
}

function MailForm({
  draft,
  hasPassword,
  lang,
  disabled,
  firstInput,
  onChange,
}: {
  draft: Draft;
  hasPassword: boolean;
  lang: ConsoleLanguage;
  disabled: boolean;
  firstInput: RefObject<HTMLInputElement | null>;
  onChange: (draft: Draft) => void;
}) {
  const m = getMessages(lang).settings.mail;
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const account = draft.username.trim() !== "";
  return (
    <FieldGroup data-testid="mail-form" className="gap-4">
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <Field>
          <FieldLabel htmlFor="mail-host">{m.hostLabel}</FieldLabel>
          <Input
            ref={firstInput}
            id="mail-host"
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={253}
            value={draft.host}
            disabled={disabled}
            onChange={(e) => set({ host: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="mail-port">{m.portLabel}</FieldLabel>
          <Input
            id="mail-port"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            value={draft.port}
            disabled={disabled}
            onChange={(e) => set({ port: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
      </div>

      <Field>
        <FieldTitle>{m.securityLabel}</FieldTitle>
        <div>
          <FilterMenu
            menuLabel={m.securityLabel}
            value={draft.security}
            options={SECURITY_VALUES.map((v) => ({
              value: v,
              label: m.securityNames[v],
            }))}
            onChange={(next) => {
              // The port follows the choice only while it still holds the previous default.
              const wasDefault = draft.port === DEFAULT_PORT[draft.security];
              set({
                security: next,
                ...(wasDefault ? { port: DEFAULT_PORT[next] } : {}),
                ...(next === "NONE" ? { username: "", password: "" } : {}),
              });
            }}
            emphasizeChange={false}
            disabled={disabled}
          />
        </div>
        {draft.security === "NONE" && (
          <Alert role="note">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>{m.securityNoneWarning}</AlertDescription>
          </Alert>
        )}
      </Field>

      {draft.security !== "NONE" && (
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor="mail-username">{m.usernameLabel}</FieldLabel>
            <Input
              id="mail-username"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={255}
              value={draft.username}
              disabled={disabled}
              onChange={(e) =>
                set({
                  username: e.target.value,
                  ...(e.target.value ? {} : { password: "" }),
                })
              }
            />
            <FieldDescription>{m.usernameHelp}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="mail-password">{m.passwordLabel}</FieldLabel>
            <Input
              id="mail-password"
              type="password"
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              maxLength={512}
              value={draft.password}
              disabled={disabled || !account}
              placeholder={hasPassword && account ? m.passwordKeepPlaceholder : undefined}
              onChange={(e) => set({ password: e.target.value })}
            />
          </Field>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor="mail-from-address">{m.fromAddressLabel}</FieldLabel>
          <Input
            id="mail-from-address"
            type="email"
            autoComplete="off"
            spellCheck={false}
            maxLength={254}
            value={draft.fromAddress}
            disabled={disabled}
            onChange={(e) => set({ fromAddress: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="mail-from-name">{m.fromNameLabel}</FieldLabel>
          <Input
            id="mail-from-name"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={draft.fromName}
            disabled={disabled}
            onChange={(e) => set({ fromName: e.target.value })}
          />
        </Field>
      </div>

      <Field>
        <FieldLabel htmlFor="mail-ca">{m.caLabel}</FieldLabel>
        <Textarea
          id="mail-ca"
          spellCheck={false}
          maxLength={16384}
          value={draft.caPem}
          disabled={disabled}
          onChange={(e) => set({ caPem: e.target.value })}
          className="max-h-48 min-h-20 font-mono"
        />
        <FieldDescription>{m.caHelp}</FieldDescription>
      </Field>
    </FieldGroup>
  );
}
