import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { BusyButton } from "../components/BusyButton";
import { FormAlert } from "../components/FormAlert";
import { isImeComposing } from "../lib/ime";
import { readStoredTheme } from "../lib/preferences";
import { PageShell } from "./PageShell";
import { initialLanguage, SIGNUP_LANGUAGE_KEY } from "./SignupPage";
import { SignupApi, SignupApiError, type CodeWay, type RecoveryChallenge } from "./api";
import { recoveryMessages, signupMessages, type SignupLanguage } from "./messages";

/** How often the page asks whether the linked client approved. */
const POLL_MS = 3000;

/** What the page shows: the form, the number to type in the client, the result, or the end. */
type Step =
  | { name: "form" }
  | { name: "waiting"; challenge: RecoveryChallenge }
  | { name: "done"; value: string; expiresAt: string | null }
  | { name: "expired" }
  | { name: "sent" }
  /** The sent code and the new password are asked for (ADR-0055). */
  | { name: "code"; way: CodeWay; askedAt: number; resendAfter: number; validMinutes: number }
  /** The login ID was sent, if anything matched; the page cannot say which. */
  | { name: "idSent"; way: CodeWay }
  | { name: "changed" };

export type RecoveryKind = "password" | "loginId";

/** Where each recovery page lives (ADR-0044 decision 1). */
export const RECOVERY_PATHS: Record<string, RecoveryKind> = {
  "/recovery/password": "password",
  "/recovery/login-id": "loginId",
};

/**
 * Help with a forgotten password or login ID. When the server offers the linked client's number
 * match (`recoveryChannels` has `app`, ADR-0049) the page asks for it, and when it offers mail
 * (`email`, ADR-0055) or text messages (`sms`, ADR-0056) the code or the ID goes to the address or
 * number on file; the request to an administrator is offered on every installation, beside them
 * (ADR-0044 decision 6, ADR-0053). The page never learns whether an account exists: the number
 * match answers with a number, a wrong one only ever ends as "expired", the sending step always
 * reads "accepted" and the administrator request always reads "received".
 */
export function RecoveryPage({
  kind,
  language: initial,
  client,
}: {
  kind: RecoveryKind;
  language?: SignupLanguage;
  client?: SignupApi;
}) {
  const [language, setLanguage] = useState<SignupLanguage>(initial ?? initialLanguage());
  const t = recoveryMessages(language);
  const api = useMemo(() => client ?? new SignupApi(), [client]);
  /** Whether it is known which ways the server offers; until then no button is drawn. */
  const [ready, setReady] = useState(false);
  const [offersApp, setOffersApp] = useState(false);
  /** The way to send a code, when the server offers one. */
  const [codeWay, setCodeWay] = useState<CodeWay | null>(null);
  const [step, setStep] = useState<Step>({ name: "form" });
  const [loginId, setLoginId] = useState("");
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const polling = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", readStoredTheme() === "dark");
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t.title[kind];
  }, [language, kind, t.title]);
  useEffect(() => {
    let live = true;
    api
      .getSettings()
      .then((settings) => {
        if (!live) return;
        const channels = settings.recoveryChannels ?? [];
        setOffersApp(channels.includes("app"));
        setCodeWay(channels.includes("email") ? "email" : channels.includes("sms") ? "sms" : null);
      })
      .catch(() => {
        // Without the settings the page shows the administrator route only.
      })
      .finally(() => {
        if (live) setReady(true);
      });
    return () => {
      live = false;
    };
  }, [api]);

  // While the number is shown: count down, and ask every few seconds whether it was approved.
  const waitingFor = step.name === "waiting" ? step.challenge : null;
  useEffect(() => {
    if (!waitingFor) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => {
      if (polling.current) return;
      polling.current = true;
      const ask =
        kind === "password"
          ? api.confirmPasswordRecovery(waitingFor).then((r) => ({
              value: r.temporaryPassword,
              expiresAt: r.expiresAt as string | null,
            }))
          : api.confirmLoginIdRecovery(waitingFor).then((r) => ({
              value: r.loginId,
              expiresAt: null as string | null,
            }));
      ask
        .then((done) => setStep({ name: "done", ...done }))
        .catch((e: unknown) => {
          if (e instanceof SignupApiError && e.code === "two_factor_expired") {
            setStep({ name: "expired" });
          } else if (e instanceof SignupApiError && e.code === "two_factor_disabled") {
            setStep({ name: "form" });
            setOffersApp(false);
          }
          // "Waiting" and network trouble keep asking.
        })
        .finally(() => {
          polling.current = false;
        });
    }, POLL_MS);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [waitingFor, api, kind]);

  // While a code is asked for: count down to when a new one may be asked for.
  const codeStepActive = step.name === "code";
  useEffect(() => {
    if (!codeStepActive) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [codeStepActive]);

  function chooseLanguage(next: SignupLanguage) {
    setLanguage(next);
    try {
      window.localStorage.setItem(SIGNUP_LANGUAGE_KEY, next);
    } catch {
      // Not remembered; the choice still holds for this visit.
    }
  }

  const filled =
    kind === "password"
      ? loginId.trim() !== "" && name.trim() !== ""
      : name.trim() !== "";

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { challenge } =
        kind === "password"
          ? await api.recoverPassword(loginId, name)
          : await api.recoverLoginId(name, department);
      setNow(Date.now());
      setStep({ name: "waiting", challenge });
    } catch (err) {
      if (err instanceof SignupApiError) {
        const base = t.app.errors[err.code] ?? t.app.fallbackError;
        setError(
          err.status === 429 && err.retryAfterSeconds
            ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
            : base
        );
        if (err.code === "two_factor_disabled") setOffersApp(false);
      } else {
        setError(t.app.fallbackError);
      }
    } finally {
      setBusy(false);
    }
  }

  /** The words for a refusal of the sending step: its own table first, then the shared one. */
  function codeError(way: CodeWay, err: unknown): string {
    if (!(err instanceof SignupApiError)) return t.app.fallbackError;
    const words = t[way].errors;
    const byField = err.field ? words[`${err.code}:${err.field}`] : undefined;
    const base = byField ?? words[err.code] ?? t.app.errors[err.code] ?? t.app.fallbackError;
    return err.status === 429 && err.retryAfterSeconds
      ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
      : base;
  }

  async function submitCode(way: CodeWay) {
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === "password") {
        const accepted = await api.requestPasswordCode(way, loginId, name);
        setNow(Date.now());
        setCode("");
        setNewPassword("");
        setRepeatPassword("");
        setStep({
          name: "code",
          way,
          askedAt: Date.now(),
          resendAfter: accepted.resendAfterSeconds,
          validMinutes: accepted.codeValidMinutes ?? 10,
        });
      } else {
        await api.requestLoginId(way, name, department);
        setStep({ name: "idSent", way });
      }
    } catch (err) {
      setError(codeError(way, err));
      if (
        err instanceof SignupApiError &&
        (err.code === "recovery_mail_unavailable" || err.code === "recovery_sms_unavailable")
      ) {
        setCodeWay(null);
      }
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(way: CodeWay) {
    if (busy) return;
    if (code.trim() === "" || newPassword === "" || repeatPassword === "") {
      setError(t.app.required);
      return;
    }
    if (newPassword !== repeatPassword) {
      setError(t[way].mismatch);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.confirmPasswordCode(way, loginId, code.trim(), newPassword);
      setNewPassword("");
      setRepeatPassword("");
      setCode("");
      setStep({ name: "changed" });
    } catch (err) {
      setError(codeError(way, err));
    } finally {
      setBusy(false);
    }
  }

  async function askAdmin() {
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === "password") await api.requestAdminPassword(loginId, name);
      else await api.requestAdminLoginId(name, department);
      setStep({ name: "sent" });
    } catch (err) {
      if (err instanceof SignupApiError) {
        const base = t.app.errors[err.code] ?? t.app.fallbackError;
        setError(
          err.status === 429 && err.retryAfterSeconds
            ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
            : base
        );
      } else {
        setError(t.app.fallbackError);
      }
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setStep({ name: "form" });
    setError(null);
    setCode("");
    setNewPassword("");
    setRepeatPassword("");
  }

  function field(
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    autoComplete = "off",
    options: { type?: string; inputMode?: "numeric"; maxLength?: number } = {}
  ) {
    return (
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Input
          id={id}
          type={options.type ?? "text"}
          inputMode={options.inputMode}
          maxLength={options.maxLength}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => {
            set(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && isImeComposing(e)) e.preventDefault();
          }}
        />
      </Field>
    );
  }

  const resendLeft =
    step.name === "code"
      ? Math.max(0, Math.ceil((step.askedAt + step.resendAfter * 1000 - now) / 1000))
      : 0;
  const secondsLeft =
    step.name === "waiting"
      ? Math.max(0, Math.ceil((Date.parse(step.challenge.expiresAt) - now) / 1000))
      : 0;

  // A way the person can finish alone, beside the administrator.
  const offersSelf = offersApp || codeWay !== null;
  // Alone, the administrator note is the page's answer. Beside another way it is shown only where
  // that way has no request button: while the number waits and after it expired (ADR-0049).
  const showsAdminNote = !ready
    ? false
    : offersSelf
    ? step.name === "waiting" || step.name === "expired"
    : !["done", "sent", "idSent", "changed"].includes(step.name);

  return (
    <PageShell
      title={t.title[kind]}
      subtitle={!ready ? "\u00a0" : offersSelf ? t.subtitleSelf : t.subtitle}
      language={language}
      languageLabel={t.language}
      onLanguage={chooseLanguage}
    >
      <div className="flex flex-col gap-6">
        {!ready && (
          <div role="status" className="flex flex-col gap-4">
            <span className="sr-only">{signupMessages(language).loading}</span>
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        )}
        {ready && step.name === "form" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              // The first way the server offers; the administrator when it offers none.
              void (offersApp ? submit() : codeWay ? submitCode(codeWay) : askAdmin());
            }}
            noValidate
          >
            <FieldGroup className="gap-4">
              <h2 className="text-base leading-snug font-medium">
                {offersApp ? t.app.heading : codeWay ? t[codeWay].heading : t.admin.heading}
              </h2>
              <p className="text-muted-foreground">
                {offersApp ? t.app.intro[kind] : codeWay ? t[codeWay].intro[kind] : t.admin.intro[kind]}
              </p>
              {kind === "password" && field("recovery-login-id", t.app.loginId, loginId, setLoginId, "username")}
              {field("recovery-name", t.app.name, name, setName, "name")}
              {kind === "loginId" && field("recovery-department", t.app.department, department, setDepartment)}
              {error && <FormAlert>{error}</FormAlert>}
              {offersApp && (
                <BusyButton
                  variant="default"
                  type="submit"
                  busy={busy}
                  busyText={t.app.submitting}
                  disabled={busy || !filled}
                >
                  {t.app.submit}
                </BusyButton>
              )}
              {codeWay && (
                <>
                  {offersApp && (
                    <p className="text-muted-foreground">{t[codeWay].intro[kind]}</p>
                  )}
                  <BusyButton
                    variant={offersApp ? "outline" : "default"}
                    type={offersApp ? "button" : "submit"}
                    busy={busy}
                    busyText={t[codeWay].submitting}
                    disabled={busy || !filled}
                    onClick={offersApp ? () => void submitCode(codeWay) : undefined}
                  >
                    {t[codeWay].submit[kind]}
                  </BusyButton>
                </>
              )}
              {offersSelf && (
                <p className="text-muted-foreground">{t.admin.intro[kind]}</p>
              )}
              <BusyButton
                variant={offersSelf ? "outline" : "default"}
                type={offersSelf ? "button" : "submit"}
                busy={busy}
                busyText={t.admin.submitting}
                disabled={busy || !filled}
                onClick={offersSelf ? () => void askAdmin() : undefined}
              >
                {t.admin.submit}
              </BusyButton>
            </FieldGroup>
          </form>
        )}

        {step.name === "sent" && (
          <section className="flex flex-col gap-3" role="status">
            <h2 className="text-base leading-snug font-medium">{t.admin.sentHeading}</h2>
            <p className="text-muted-foreground">{t.admin.sentBody[kind]}</p>
            <p className="text-muted-foreground">{t.admin.sentNote}</p>
          </section>
        )}

        {step.name === "waiting" && (
          <section className="flex flex-col gap-3" aria-live="polite">
            <h2 className="text-base leading-snug font-medium">{t.app.waitingHeading}</h2>
            <p className="text-muted-foreground">{t.app.waitingBody}</p>
            <p
              data-testid="recovery-code"
              className="text-center font-mono text-4xl font-semibold tracking-[0.3em] select-all"
            >
              {step.challenge.code}
            </p>
            <p className="text-center text-muted-foreground">{t.app.remaining(secondsLeft)}</p>
            <p className="text-muted-foreground">{t.app.refuseNote}</p>
          </section>
        )}

        {step.name === "done" && (
          <section className="flex flex-col gap-3" role="status">
            <h2 className="text-base leading-snug font-medium">{t.app.doneHeading[kind]}</h2>
            <p
              data-testid="recovery-result"
              className="rounded-lg border bg-muted px-3 py-2 text-center font-mono text-base font-medium break-all select-all"
            >
              {step.value}
            </p>
            <p className="text-muted-foreground">{t.app.doneBody[kind]}</p>
            <Alert role="note">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertDescription>{t.app.once}</AlertDescription>
            </Alert>
          </section>
        )}

        {step.name === "code" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void changePassword(step.way);
            }}
            noValidate
          >
            <FieldGroup className="gap-4">
              <h2 className="text-base leading-snug font-medium">{t[step.way].codeHeading}</h2>
              <p className="text-muted-foreground">{t[step.way].codeBody(step.validMinutes)}</p>
              {field("recovery-code-input", t[step.way].code, code, (v) => setCode(v.replace(/\D/g, "")), "one-time-code", {
                inputMode: "numeric",
                maxLength: 6,
              })}
              {field("recovery-new-password", t[step.way].newPassword, newPassword, setNewPassword, "new-password", {
                type: "password",
              })}
              {field(
                "recovery-repeat-password",
                t[step.way].confirmPassword,
                repeatPassword,
                setRepeatPassword,
                "new-password",
                { type: "password" }
              )}
              {error && <FormAlert>{error}</FormAlert>}
              <BusyButton
                variant="default"
                type="submit"
                busy={busy}
                busyText={t[step.way].changing}
                disabled={busy || code.length !== 6 || newPassword === "" || repeatPassword === ""}
              >
                {t[step.way].change}
              </BusyButton>
              <Button
                variant="outline"
                disabled={busy || resendLeft > 0}
                onClick={() => void submitCode(step.way)}
              >
                {resendLeft > 0 ? t[step.way].resendIn(resendLeft) : t[step.way].resend}
              </Button>
              <p className="text-muted-foreground">{t[step.way].adminInstead}</p>
              <BusyButton
                variant="outline"
                type="button"
                busy={busy}
                busyText={t.admin.submitting}
                disabled={busy}
                onClick={() => void askAdmin()}
              >
                {t.admin.submit}
              </BusyButton>
            </FieldGroup>
          </form>
        )}

        {step.name === "idSent" && (
          <section className="flex flex-col gap-3" role="status">
            <h2 className="text-base leading-snug font-medium">{t[step.way].idSentHeading}</h2>
            <p className="text-muted-foreground">{t[step.way].idSentBody}</p>
            {error && <FormAlert>{error}</FormAlert>}
            <p className="text-muted-foreground">{t[step.way].adminInstead}</p>
            <BusyButton
              variant="outline"
              type="button"
              busy={busy}
              busyText={t.admin.submitting}
              disabled={busy}
              onClick={() => void askAdmin()}
            >
              {t.admin.submit}
            </BusyButton>
          </section>
        )}

        {step.name === "changed" && (
          <section className="flex flex-col gap-3" role="status">
            <h2 className="text-base leading-snug font-medium">{t.changed.heading}</h2>
            <p className="text-muted-foreground">{t.changed.body}</p>
          </section>
        )}

        {step.name === "expired" && (
          <section className="flex flex-col gap-3" role="status">
            <h2 className="text-base leading-snug font-medium">{t.app.expiredHeading}</h2>
            <p className="text-muted-foreground">{t.app.expiredBody}</p>
            <Button
              variant="outline"
              onClick={restart}
            >
              {t.app.again}
            </Button>
          </section>
        )}

        {showsAdminNote && (
          <Alert role="status">
            <InfoIcon aria-hidden="true" />
            <AlertTitle>
              <h2>{offersSelf ? t.alsoHeading : t.heading}</h2>
            </AlertTitle>
            <AlertDescription>{t.body[kind]}</AlertDescription>
          </Alert>
        )}
        <p className="text-center">
          <a href="/console/" className="font-medium underline underline-offset-4">
            {t.toLogin}
          </a>
        </p>
      </div>
    </PageShell>
  );
}
