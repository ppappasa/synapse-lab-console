import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  type ApiSecretScanAction,
  type ApiSecretScanAllowKind,
  type ApiSecretScanMatchType,
  type SecretScanAllowEntryDto,
  type SecretScanRuleDto,
  type SecretScanRuleListResponse,
  type SecretScanRuleUpdateRequest,
  type SecretScanTestResponse,
} from "../lib/api-client";
import { describeFailure, errorMessage, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { FilterMenu } from "./FilterMenu";
import { InfoTip } from "./InfoTip";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsCard, SettingsSection } from "./SettingsList";
import { ToggleSwitch } from "./ToggleSwitch";

export interface FilterRuleSettingsProps {
  api: AdminApiClient;
  /** System administrators change rules; skill administrators only read and test them. */
  canEdit: boolean;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
}

/** What a rule that is on does; off is the switch beside them. */
const CHOICES = ["REJECT", "WARN"] as const;
const STRENGTH: Record<ApiSecretScanAction, number> = {
  REJECT: 2,
  WARN: 1,
  OFF: 0,
};

/** Catches a password assignment only when it carries a value (no `${…}`, `<…>` or blank). */
export const PASSWORD_REGEX_EXAMPLE = `(?i)password\\s*[:=]\\s*["']?[^\\s"'$<]{6,}`;

interface Draft {
  mode: "add" | "edit";
  /** The rule being edited. */
  rule?: SecretScanRuleDto;
  name: string;
  matchType: ApiSecretScanMatchType;
  caseInsensitive: boolean;
  pattern: string;
  description: string;
  action: ApiSecretScanAction;
}

type Pending =
  | { type: "action"; rule: SecretScanRuleDto; to: ApiSecretScanAction }
  | { type: "allow"; rule: SecretScanRuleDto; allow: SecretScanAllowEntryDto[] }
  | { type: "save"; draft: Draft }
  | { type: "delete"; rule: SecretScanRuleDto };

function emptyDraft(): Draft {
  return {
    mode: "add",
    name: "",
    matchType: "TEXT",
    caseInsensitive: true,
    pattern: "",
    description: "",
    action: "WARN",
  };
}

/** Settings > Filter rules: what the secret scan looks for at finalization and what a match does. */
export function FilterRuleSettings({
  api,
  canEdit,
  lang = "ko",
  onError,
}: FilterRuleSettingsProps) {
  const [list, setList] = useState<SecretScanRuleListResponse | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [allowDraft, setAllowDraft] = useState<SecretScanAllowEntryDto[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = getMessages(lang).filterRules;
  const common = getMessages(lang).common;

  const load = useCallback(async () => {
    try {
      setList(await api.listSecretScanRules());
    } catch (e) {
      onError(describeFailure(e, t.loadFailed, lang));
    }
  }, [api, lang, onError, t.loadFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  function toggle(rule: SecretScanRuleDto) {
    if (expanded === rule.id) {
      setExpanded(null);
    } else {
      setExpanded(rule.id);
      setAllowDraft(rule.allow.map((entry) => ({ ...entry })));
    }
  }

  function choose(next: Pending) {
    setModalError(null);
    setPending(next);
  }

  function openEditor(next: Draft) {
    setExpanded(null);
    setDraft(next);
  }

  function failureTitle(p: Pending): string {
    switch (p.type) {
      case "action":
      case "allow":
        return t.changeFailed(p.rule.name);
      case "delete":
        return t.deleteFailed(p.rule.name);
      case "save":
        return p.draft.rule ? t.changeFailed(p.draft.rule.name) : t.createFailed;
    }
  }

  async function apply(p: Pending, reason: string) {
    switch (p.type) {
      case "action":
        await api.updateSecretScanRule(p.rule.id, {
          version: p.rule.version,
          reason,
          action: p.to,
        });
        return;
      case "allow":
        await api.updateSecretScanRule(p.rule.id, {
          version: p.rule.version,
          reason,
          allow: p.allow,
        });
        return;
      case "delete":
        await api.deleteSecretScanRule(p.rule.id, p.rule.version, reason);
        return;
      case "save": {
        const d = p.draft;
        if (d.mode === "edit" && d.rule) {
          const body: SecretScanRuleUpdateRequest = {
            version: d.rule.version,
            reason,
          };
          if (d.name.trim() !== d.rule.name) body.name = d.name.trim();
          if (d.pattern !== d.rule.pattern) body.pattern = d.pattern;
          if (d.matchType !== d.rule.matchType) body.matchType = d.matchType;
          if (d.caseInsensitive !== d.rule.caseInsensitive)
            body.caseInsensitive = d.caseInsensitive;
          if (d.description.trim() !== d.rule.description) body.description = d.description.trim();
          await api.updateSecretScanRule(d.rule.id, body);
        } else {
          await api.createSecretScanRule({
            name: d.name.trim(),
            pattern: d.pattern,
            matchType: d.matchType,
            caseInsensitive: d.caseInsensitive,
            description: d.description.trim() || null,
            action: d.action,
            allow: [],
            reason,
          });
        }
      }
    }
  }

  async function confirm(payload: { reason: string; reauthPassword: string }) {
    if (!pending) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      await apply(pending, payload.reason);
      if (pending.type === "save") setDraft(null);
      if (pending.type === "delete" && expanded === pending.rule.id) setExpanded(null);
      setPending(null);
      await load();
    } catch (e) {
      // The rule changed or went away meanwhile: show the current rules instead.
      if (e instanceof ApiClientError && (e.status === 409 || e.status === 404)) {
        const title = failureTitle(pending);
        setPending(null);
        onError(describeFailure(e, title, lang));
        await load();
      } else {
        setModalError(errorMessage(e, common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  const modal = pending ? describePending(pending) : null;

  function describePending(p: Pending) {
    switch (p.type) {
      case "action":
        return {
          title: t.actionTitle,
          description: t.actionDesc(
            p.rule.name,
            t.actions[p.rule.action].label,
            t.actions[p.to].label
          ),
          warning: STRENGTH[p.to] < STRENGTH[p.rule.action] ? t.lowerWarning : undefined,
          confirmLabel: t.confirm,
          destructive: false,
        };
      case "allow":
        return {
          title: t.allowConfirmTitle,
          description: t.allowConfirmDesc(p.rule.name, p.allow.length),
          warning: p.allow.length > p.rule.allow.length ? t.lowerWarning : undefined,
          confirmLabel: t.confirm,
          destructive: false,
        };
      case "delete":
        return {
          title: t.deleteTitle,
          description: t.deleteDesc(p.rule.name),
          warning: undefined,
          confirmLabel: t.deleteConfirm,
          destructive: true,
        };
      case "save":
        return {
          title: p.draft.rule ? t.updateTitle : t.createTitle,
          description: p.draft.rule
            ? t.updateDesc(p.draft.rule.name)
            : t.createDesc(p.draft.name.trim()),
          warning: undefined,
          confirmLabel: t.confirm,
          destructive: false,
        };
    }
  }

  const builtin = list?.items.filter((r) => r.kind === "BUILTIN") ?? [];
  const custom = list?.items.filter((r) => r.kind === "CUSTOM") ?? [];
  const full = list !== null && list.items.length >= list.maxRules;

  function renderRule(rule: SecretScanRuleDto) {
    const open = expanded === rule.id;
    const Chevron = open ? ChevronDown : ChevronRight;
    return (
      <li
        key={rule.id}
        className="flex flex-col gap-2 px-4 py-3.5"
        data-testid={`filter-rule-${rule.id}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{rule.name}</span>
              {rule.kind === "CUSTOM" && (
                <Badge variant="outline">
                  {t.matchTypes[rule.matchType]} ·{" "}
                  {rule.caseInsensitive ? t.caseInsensitive : t.caseSensitive}
                </Badge>
              )}
            </div>
            {rule.description && <p className="text-muted-foreground">{rule.description}</p>}
            {rule.kind === "CUSTOM" && (
              <code className="font-mono break-all whitespace-pre-wrap text-muted-foreground">
                {rule.pattern}
              </code>
            )}
          </div>
          <ActionSwitch
            rule={rule}
            disabled={!canEdit || busy}
            lang={lang}
            onChoose={(to) => choose({ type: "action", rule, to })}
          />
        </div>
        {/* Pulled left so that the words, not the padding, line up with the rule's name. */}
        <div className="-ml-2 flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => toggle(rule)}>
            <Chevron data-icon="inline-start" aria-hidden="true" />
            {open ? t.hideDetails : canEdit ? t.editExceptions : t.viewExceptions}
            {rule.allow.length > 0 && (
              <span className="text-muted-foreground tabular-nums">({rule.allow.length})</span>
            )}
          </Button>
          {canEdit && rule.kind === "CUSTOM" && (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  openEditor({
                    mode: "edit",
                    rule,
                    name: rule.name,
                    matchType: rule.matchType,
                    caseInsensitive: rule.caseInsensitive,
                    pattern: rule.pattern,
                    description: rule.description,
                    action: rule.action,
                  })
                }
              >
                {t.edit}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                aria-label={t.remove}
                title={t.remove}
                onClick={() => choose({ type: "delete", rule })}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
        {open && (
          <AllowListEditor
            entries={allowDraft}
            disabled={!canEdit || busy}
            lang={lang}
            onChange={setAllowDraft}
            onSave={canEdit ? () => choose({ type: "allow", rule, allow: allowDraft }) : undefined}
            changed={JSON.stringify(allowDraft) !== JSON.stringify(rule.allow)}
          />
        )}
      </li>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingsSection
        id="filter-rules-builtin"
        title={t.builtinTitle}
        action={<ActionColumnHeading lang={lang} />}
      >
        <SettingsCard>
          <ul className="divide-y">{builtin.map(renderRule)}</ul>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        id="filter-rules-custom"
        title={t.customTitle}
        action={
          canEdit && (
            <Button
              variant="outline"
              aria-label={t.addAria}
              disabled={busy || full || draft !== null}
              onClick={() => openEditor(emptyDraft())}
            >
              {t.add}
            </Button>
          )
        }
      >
        {draft && (
          <RuleEditor
            api={api}
            draft={draft}
            busy={busy}
            lang={lang}
            onChange={setDraft}
            onCancel={() => setDraft(null)}
            onSave={() => choose({ type: "save", draft })}
            onError={onError}
          />
        )}
        {/* Without custom rules the section shows only its title and the add button. */}
        {custom.length > 0 && (
          <SettingsCard>
            <ul className="divide-y">{custom.map(renderRule)}</ul>
          </SettingsCard>
        )}
      </SettingsSection>

      {pending && modal && (
        <ActionConfirmModal
          title={modal.title}
          description={modal.description}
          warning={modal.warning}
          confirmLabel={modal.confirmLabel}
          destructive={modal.destructive}
          requireReason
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

/**
 * "? 필터 동작" above the column of action controls. Pressing it opens a card that says once what
 * block, warn and the switch do, instead of repeating it on every rule.
 */
function ActionColumnHeading({ lang }: { lang: ConsoleLanguage }) {
  const t = getMessages(lang).filterRules;
  return (
    <InfoTip label={t.actionColumn} align="end">
      <ul className="flex flex-col gap-1.5">
        {(["REJECT", "WARN", "OFF"] as const).map((action) => (
          <li key={action}>
            <span className="font-medium text-foreground">{t.legend[action].label}</span>
            {" · "}
            {t.legend[action].hint}
          </li>
        ))}
      </ul>
    </InfoTip>
  );
}

/** The action a rule gets when it is switched on: built-in rules block, custom rules warn. */
function onAction(rule: SecretScanRuleDto): (typeof CHOICES)[number] {
  return rule.kind === "BUILTIN" ? "REJECT" : "WARN";
}

/**
 * Block or warn, and a switch that turns the rule on or off. While the rule is off the choice is
 * disabled and shows what switching it on will use.
 */
function ActionSwitch({
  rule,
  disabled,
  lang,
  onChoose,
}: {
  rule: SecretScanRuleDto;
  disabled: boolean;
  lang: ConsoleLanguage;
  onChoose: (action: ApiSecretScanAction) => void;
}) {
  const t = getMessages(lang).filterRules;
  const on = rule.action !== "OFF";
  const shown = rule.action === "OFF" ? onAction(rule) : rule.action;
  return (
    <div className="flex shrink-0 items-center gap-3">
      <SegmentedControl
        label={t.actionGroupAria(rule.name)}
        value={shown}
        options={CHOICES.map((action) => ({ value: action, label: t.actions[action].label }))}
        onChange={(action) => {
          if (action !== shown) onChoose(action);
        }}
        segmentWidth="w-14"
        disabled={disabled || !on}
      />
      <ToggleSwitch
        checked={on}
        disabled={disabled}
        ariaLabel={t.switchAria(rule.name)}
        onChange={(next) => onChoose(next ? onAction(rule) : "OFF")}
      />
    </div>
  );
}

function AllowListEditor({
  entries,
  disabled,
  changed,
  lang,
  onChange,
  onSave,
}: {
  entries: SecretScanAllowEntryDto[];
  disabled: boolean;
  changed: boolean;
  lang: ConsoleLanguage;
  onChange: (entries: SecretScanAllowEntryDto[]) => void;
  onSave?: () => void;
}) {
  const t = getMessages(lang).filterRules;
  const update = (index: number, patch: Partial<SecretScanAllowEntryDto>) =>
    onChange(entries.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  const valid = entries.every((e) => e.value.length > 0 && e.value.length <= 500);
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3">
      <div className="flex flex-col gap-1 text-muted-foreground">
        <p className="font-medium text-foreground">{t.allowTitle}</p>
        <p>{t.allowHelpIntro}</p>
        <ul className="flex flex-col gap-0.5">
          {(["VALUE", "PATH"] as const).map((kind) => (
            <li key={kind}>
              <span className="font-medium text-foreground">{t.allowKinds[kind]}</span>
              {" · "}
              {t.allowHelpKinds[kind]}
            </li>
          ))}
        </ul>
      </div>
      {entries.length > 0 && (
        <ul className="flex flex-col gap-2">
          {entries.map((entry, index) => (
            <li key={index} className="flex items-center gap-2">
              <FilterMenu<ApiSecretScanAllowKind>
                menuLabel={t.allowKindAria}
                value={entry.kind}
                options={[
                  { value: "VALUE", label: t.allowKinds.VALUE },
                  { value: "PATH", label: t.allowKinds.PATH },
                ]}
                onChange={(kind) => update(index, { kind })}
                emphasizeChange={false}
                disabled={disabled}
              />
              <Input
                aria-label={t.allowKinds[entry.kind]}
                value={entry.value}
                disabled={disabled}
                maxLength={500}
                placeholder={
                  entry.kind === "PATH" ? t.allowPathPlaceholder : t.allowValuePlaceholder
                }
                onChange={(e) => update(index, { value: e.target.value })}
                className="flex-1 font-mono"
              />
              <Button
                variant="ghost"
                size="icon"
                disabled={disabled}
                aria-label={t.allowRemove}
                title={t.allowRemove}
                onClick={() => onChange(entries.filter((_, i) => i !== index))}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {onSave && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || entries.length >= 50}
            onClick={() => onChange([...entries, { kind: "VALUE", value: "" }])}
          >
            {t.allowAdd}
          </Button>
          <Button size="sm" disabled={disabled || !changed || !valid} onClick={onSave}>
            {t.allowSave}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Tries a pattern on a sample. Shows each match within its line, read from the local sample. */
function RuleTester({
  api,
  lang,
  pattern,
  matchType,
  caseInsensitive,
  allow,
  onError,
}: {
  api: AdminApiClient;
  lang: ConsoleLanguage;
  pattern: string;
  matchType: ApiSecretScanMatchType;
  caseInsensitive: boolean;
  allow: SecretScanAllowEntryDto[];
  onError: (failure: Failure) => void;
}) {
  const t = getMessages(lang).filterRules;
  const [sample, setSample] = useState("");
  const [path, setPath] = useState("");
  const [result, setResult] = useState<{
    sample: string;
    response: SecretScanTestResponse;
  } | null>(null);
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    try {
      const response = await api.testSecretScanPattern({
        pattern,
        matchType,
        caseInsensitive,
        allow: allow.filter((e) => e.value.length > 0),
        sample,
        path: path.trim() || null,
      });
      setResult({ sample, response });
    } catch (e) {
      setResult(null);
      onError(describeFailure(e, t.testFailed, lang));
    } finally {
      setRunning(false);
    }
  }

  const lines = result ? result.sample.split(/\r?\n/) : [];
  return (
    <FieldGroup className="gap-4 rounded-lg border p-3">
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t.testTitle}</p>
        <p className="text-muted-foreground">{t.testHelp}</p>
      </div>
      <Field>
        <FieldLabel htmlFor="filter-test-sample">{t.testSampleLabel}</FieldLabel>
        <Textarea
          id="filter-test-sample"
          value={sample}
          onChange={(e) => setSample(e.target.value)}
          className="max-h-72 min-h-24 font-mono"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="filter-test-path">{t.testPathLabel}</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="filter-test-path"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="skills/example/scripts/run.sh"
            className="flex-1 font-mono"
          />
          <BusyButton
            variant="outline"
            onClick={() => void run()}
            disabled={running || pattern.trim().length === 0 || sample.length === 0}
            busy={running}
            busyText={t.testRun}
          >
            {t.testRun}
          </BusyButton>
        </div>
      </Field>
      {result && (
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <p>
            {result.response.matches.length === 0
              ? t.testNoMatch
              : t.testResult(result.response.matches.length, result.response.truncated)}
          </p>
          <ul className="flex flex-col gap-1">
            {result.response.matches.map((m, i) => {
              const line = lines[m.line - 1] ?? "";
              return (
                <li key={i} className="flex items-baseline gap-2">
                  <span className="w-12 shrink-0 text-muted-foreground tabular-nums">
                    {t.lineLabel(m.line)}
                  </span>
                  <code className="min-w-0 flex-1 font-mono break-all whitespace-pre-wrap text-muted-foreground">
                    {line.slice(0, m.start)}
                    <mark className="rounded-sm bg-primary/15 text-foreground">
                      {line.slice(m.start, m.end)}
                    </mark>
                    {line.slice(m.end)}
                  </code>
                  {m.allowed && <Badge variant="outline">{t.testAllowed}</Badge>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </FieldGroup>
  );
}

function RuleEditor({
  api,
  draft,
  busy,
  lang,
  onChange,
  onCancel,
  onSave,
  onError,
}: {
  api: AdminApiClient;
  draft: Draft;
  busy: boolean;
  lang: ConsoleLanguage;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
  onError: (failure: Failure) => void;
}) {
  const t = getMessages(lang).filterRules;
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const ready =
    draft.name.trim().length > 0 &&
    draft.name.trim().length <= 100 &&
    draft.pattern.trim().length > 0 &&
    draft.pattern.length <= 500 &&
    draft.description.trim().length <= 500;
  const title = draft.mode === "edit" ? t.editorEditTitle : t.editorAddTitle;
  return (
    <SettingsCard role="region" aria-label={title} className="divide-y-0 p-4">
      <FieldGroup className="gap-4">
        <h4 className="font-medium">{title}</h4>
        <Field>
          <FieldLabel htmlFor="filter-rule-name">{t.nameLabel}</FieldLabel>
          <Input
            id="filter-rule-name"
            value={draft.name}
            maxLength={100}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field>
          <FieldTitle>{t.matchTypeLabel}</FieldTitle>
          <div className="flex flex-wrap items-center gap-4">
            <FilterMenu<ApiSecretScanMatchType>
              menuLabel={t.matchTypeLabel}
              value={draft.matchType}
              options={[
                { value: "TEXT", label: t.matchTypes.TEXT },
                { value: "REGEX", label: t.matchTypes.REGEX },
              ]}
              onChange={(matchType) => set({ matchType })}
              emphasizeChange={false}
            />
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="filter-rule-case"
                checked={draft.caseInsensitive}
                onCheckedChange={(caseInsensitive) => set({ caseInsensitive })}
              />
              <FieldLabel htmlFor="filter-rule-case">{t.caseInsensitive}</FieldLabel>
            </Field>
            <Button
              variant="ghost"
              onClick={() =>
                set({
                  matchType: "REGEX",
                  caseInsensitive: false,
                  pattern: PASSWORD_REGEX_EXAMPLE,
                })
              }
            >
              {t.regexExample}
            </Button>
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="filter-rule-pattern">{t.patternLabel}</FieldLabel>
          <Input
            id="filter-rule-pattern"
            value={draft.pattern}
            maxLength={500}
            onChange={(e) => set({ pattern: e.target.value })}
            className="font-mono"
          />
          <FieldDescription>
            {draft.matchType === "REGEX" ? t.regexHint : t.commonWordHint}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="filter-rule-description">{t.descriptionLabel}</FieldLabel>
          <Input
            id="filter-rule-description"
            value={draft.description}
            maxLength={500}
            onChange={(e) => set({ description: e.target.value })}
          />
        </Field>
        {draft.mode !== "edit" && (
          <Field>
            <FieldTitle>{t.actionLabel}</FieldTitle>
            <ActionSwitch
              rule={{
                ...placeholderRule,
                name: draft.name,
                action: draft.action,
              }}
              disabled={busy}
              lang={lang}
              onChoose={(action) => set({ action })}
            />
          </Field>
        )}
        <RuleTester
          api={api}
          lang={lang}
          pattern={draft.pattern}
          matchType={draft.matchType}
          caseInsensitive={draft.caseInsensitive}
          allow={draft.rule?.allow ?? []}
          onError={onError}
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            {t.cancel}
          </Button>
          <Button disabled={busy || !ready} onClick={onSave}>
            {t.save}
          </Button>
        </div>
      </FieldGroup>
    </SettingsCard>
  );
}

/** Stands in for a rule while the editor picks an action for one that does not exist yet. */
const placeholderRule: SecretScanRuleDto = {
  id: "",
  name: "",
  kind: "CUSTOM",
  pattern: "",
  matchType: "TEXT",
  caseInsensitive: true,
  description: "",
  action: "WARN",
  allow: [],
  createdAt: "",
  updatedAt: "",
  version: 0,
};
