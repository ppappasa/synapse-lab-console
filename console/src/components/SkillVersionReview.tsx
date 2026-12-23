import { Fragment, useEffect, useRef, useState } from "react";
import { Eye, Info, OctagonAlert, ShieldAlert, Terminal, TriangleAlert } from "lucide-react";
import type {
  AdminApiClient,
  AdminSkillDetailResponse,
  AdminSkillFileContentResponse,
  AdminSkillReviewItemDto,
  AdminSkillVersionDto,
} from "../lib/api-client";
import {
  describeFailure,
  errorMessage,
  explainFailure,
  isStaleRequest,
  type Failure,
} from "../lib/admin-errors";
import {
  getMessages,
  skillRequestKindLabel,
  userStatusLabel,
  type ConsoleLanguage,
} from "../lib/i18n";
import { diffAgainstApproved, type FileChange } from "../lib/skill-diff";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { PlaintextViewer } from "./PlaintextViewer";
import type { BadgeVariant } from "./badge-variant";
import {
  Fact,
  PersonName,
  ReviewPane,
  ReviewSection,
  ReviewSkeleton,
  SummaryText,
} from "./ReviewPane";
import { SkillVersionStatusInline } from "./StatusIndicator";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button, buttonVariants } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "./ui/field";
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from "./ui/item";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";

interface SkillVersionReviewProps {
  api: AdminApiClient;
  lang: ConsoleLanguage;
  item: AdminSkillReviewItemDto;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  /** The detail could not be read, which was already reported. */
  onUnreadable: () => void;
  onError: (failure: Failure) => void;
}

/** The request and the skill exactly as the administrator saw them when choosing to act. */
interface Review {
  detail: AdminSkillDetailResponse;
  target: AdminSkillVersionDto;
  groupName: string | null;
  /** What a decision names: the group's own review when the request is for one group. */
  version: number;
}

const CHANGE_BADGE: Partial<Record<FileChange, BadgeVariant>> = {
  added: "secondary",
  changed: "outline",
};

/** A row of a card's list: the card keeps the padding, a line parts the rows. */
const FILE_ROW = "rounded-none border-x-0 border-b-0 border-border px-0 first:border-t-0";

const GROUP_REVIEW_BADGE: Record<string, BadgeVariant> = {
  APPROVED: "secondary",
  REJECTED: "destructive",
  PENDING: "outline",
};

/**
 * The review of one share request. File contents are read only when asked for, since each view is
 * recorded in the audit log. Render it with the request's `key`.
 */
export function SkillVersionReview({
  api,
  lang,
  item,
  onDecided,
  onStale,
  onUnreadable,
  onError,
}: SkillVersionReviewProps) {
  const t = getMessages(lang);
  const [review, setReview] = useState<Review | null>(null);
  const [file, setFile] = useState<AdminSkillFileContentResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  // A late file must not replace the one asked for after it, nor open once this review closed.
  const fileSeq = useRef(0);

  const arrived = useRef<(detail: AdminSkillDetailResponse) => void>(() => undefined);
  arrived.current = (detail) => {
    const target = detail.versions.find((v) => v.id === item.versionId);
    const groupReview = item.groupId
      ? target?.groupReviews?.find((r) => r.groupId === item.groupId)
      : undefined;
    const status = item.groupId ? groupReview?.status : target?.status;
    if (!target || status !== "PENDING" || detail.skill.status !== "ACTIVE") {
      onError(explainFailure(t.reviews.openFailed(detail.skill.name), t.reviews.alreadyDecided));
      void onStale();
      return;
    }
    setReview({
      detail,
      target,
      groupName: item.groupName ?? groupReview?.groupName ?? null,
      version: item.groupId
        ? (groupReview?.version ?? item.groupReviewVersion ?? target.version)
        : target.version,
    });
  };
  const unread = useRef<(e: unknown) => void>(() => undefined);
  unread.current = (e) => {
    onError(describeFailure(e, t.reviews.detailLoadFailed, lang));
    if (isStaleRequest(e)) void onStale();
    else onUnreadable();
  };
  useEffect(() => {
    let active = true;
    api.getSkillDetail(item.skillId).then(
      (detail) => active && arrived.current(detail),
      (e) => active && unread.current(e)
    );
    return () => {
      active = false;
      fileSeq.current += 1;
    };
  }, [api, item.skillId]);

  if (!review) return <ReviewSkeleton label={t.queue.loading} />;
  const { detail, target, groupName, version } = review;
  const skill = detail.skill;

  function closeFile() {
    fileSeq.current += 1;
    setFile(null);
  }

  async function openFile(skillName: string, path: string) {
    const seq = ++fileSeq.current;
    setFile(null);
    try {
      const data = await api.viewSkillFile(skill.id, target.id, skillName, path);
      if (seq === fileSeq.current) setFile(data);
    } catch (e) {
      if (seq === fileSeq.current) onError(describeFailure(e, t.skills.fileLoadFailed, lang));
    }
  }

  async function approve() {
    if (busy) return;
    setBusy(true);
    try {
      await api.approveSkillVersion(
        skill.id,
        target.id,
        version,
        item.groupId ? { groupId: item.groupId } : { scope: "org" }
      );
      await onDecided();
    } catch (e) {
      onError(describeFailure(e, t.reviews.approveFailed(skill.name), lang));
      if (isStaleRequest(e)) await onStale();
    } finally {
      setBusy(false);
    }
  }

  async function reject(payload: { reason: string }) {
    if (busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.rejectSkillVersion(
        skill.id,
        target.id,
        version,
        payload.reason,
        item.groupId ?? undefined
      );
      setRejecting(false);
      await onDecided();
    } catch (e) {
      if (isStaleRequest(e)) {
        setRejecting(false);
        onError(describeFailure(e, t.reviews.rejectFailed(skill.name), lang));
        await onStale();
      } else {
        setModalError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  const diff = diffAgainstApproved(detail.versions, target);
  // Approval needs an active publisher; without one on record, an active owner.
  const approverStatus = item.publisherStatus ?? skill.ownerStatus;
  const ownerActive = approverStatus === "ACTIVE";
  const contribution = item.isContribution ?? target.isContribution;
  const baseVersionId = item.baseVersionId ?? target.baseVersionId;
  const scan = target.scanWarnings;
  const groupReviewLabel = (status: string) =>
    status === "APPROVED"
      ? t.reviews.groupReviewApproved
      : status === "REJECTED"
        ? t.reviews.groupReviewRejected
        : status === "PENDING"
          ? t.reviews.groupReviewPending
          : t.reviews.groupReviewWithdrawn;

  return (
    <>
      <ReviewPane
        badges={
          <>
            {/* The kind of the request, as in the list; a version no longer waiting also says what became of it. */}
            <Badge variant={item.requestKind === "NEW_SKILL" ? "secondary" : "outline"}>
              {skillRequestKindLabel(item.requestKind, lang)}
            </Badge>
            {contribution && <Badge variant="outline">{t.reviews.contributionBadge}</Badge>}
            {target.status !== "PENDING" && (
              <SkillVersionStatusInline status={target.status} lang={lang} badge />
            )}
          </>
        }
        title={skill.name}
        mono
        summary={
          <>
            <SummaryText label={t.reviews.descriptionLabel}>{target.description || "-"}</SummaryText>
            <SummaryText label={t.reviews.releaseNotesLabel}>
              {target.releaseNotes || "-"}
            </SummaryText>
          </>
        }
        alerts={
          <>
            {scan && scan.totalFindings > 0 && (
              <Alert
                variant="destructive"
                role="note"
                aria-label={t.reviews.scanWarningTitle(scan.totalFindings)}
              >
                <ShieldAlert aria-hidden="true" />
                <AlertTitle>{t.reviews.scanWarningTitle(scan.totalFindings)}</AlertTitle>
                <AlertDescription>
                  {t.reviews.scanWarningHelp}
                <ul className="mt-1.5 flex flex-col gap-0.5">
                  {scan.findings.map((f, i) => (
                    <li key={i} className="break-all">
                      <span className="font-medium">{f.ruleName}</span>{" "}
                      <span className="font-mono">
                        {f.path}:{f.line}
                      </span>
                    </li>
                  ))}
                </ul>
                {scan.totalFindings > scan.findings.length && (
                  <p className="mt-1">
                    {t.reviews.scanWarningMore(scan.totalFindings - scan.findings.length)}
                  </p>
                )}
                </AlertDescription>
              </Alert>
            )}
            {item.baseOutdated && (
              <Alert role="note">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>
                  {t.reviews.baseOutdatedWarning(
                    t.reviews.baseValue(item.baseVersionNumber, item.baseVersionId ?? "-"),
                    t.reviews.baseValue(item.latestVersionNumber, item.latestVersionId ?? "-")
                  )}
                </AlertDescription>
              </Alert>
            )}
            {contribution && (
              <Alert role={undefined} data-testid="contribution-note">
                <Info aria-hidden="true" />
                <AlertDescription>
                  {t.reviews.contributionNote(skill.ownerName, skill.ownerLoginId)}
                </AlertDescription>
              </Alert>
            )}
          </>
        }
        facts={
          <>
            <Fact label={t.reviews.publisherLabel}>
              <PersonName
                name={item.publisherName || (item.publisherLoginId ? null : skill.ownerName)}
                loginId={item.publisherLoginId ?? target.publishedByLoginId ?? skill.ownerLoginId}
              />
            </Fact>
            <Fact label={t.reviews.requestedAtLabel} className="tabular-nums">
              <Timestamp value={target.createdAt} />
            </Fact>
            {contribution && (
              <Fact label={t.reviews.ownerLabel}>
                <PersonName name={skill.ownerName} loginId={skill.ownerLoginId} />
              </Fact>
            )}
            {baseVersionId && (
              <Fact label={t.reviews.baseLabel} className="break-all font-mono">
                {t.reviews.baseValue(item.baseVersionNumber, baseVersionId)}
              </Fact>
            )}
            <Fact label={t.reviews.versionLabel} wide className="break-all font-mono">
              {target.id}
            </Fact>
          </>
        }
        actionsNote={
          !ownerActive && (
            <Alert
              role={undefined}
              variant="destructive"
              className="max-w-[780px]"
            >
              <OctagonAlert aria-hidden="true" />
              <AlertDescription>
                {t.reviews.ownerInactive(userStatusLabel(approverStatus, false, lang))}
              </AlertDescription>
            </Alert>
          )
        }
        actions={
          <>
            <BusyButton
              disabled={busy || !ownerActive}
              busy={busy && !rejecting}
              busyText={t.common.processing}
              onClick={() => void approve()}
              className={buttonVariants()}
            >
              {t.reviews.approve}
            </BusyButton>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setRejecting(true);
              }}
            >
              {t.reviews.reject}
            </Button>
          </>
        }
      >
        <ReviewSection title={t.reviews.changesLabel}>
          <div className="text-sm text-muted-foreground">
            <p className="break-all">
              {diff.baseline ? t.reviews.comparedWith(diff.baseline.id) : t.reviews.noBaseline}
            </p>
            {diff.baseline && (
              <p className="tabular-nums text-foreground">
                {t.reviews.changeSummary(diff.counts.added, diff.counts.changed, diff.counts.removed)}
              </p>
            )}
          </div>
          {target.skills.map((bundled) => (
            <Fragment key={bundled.name}>
              <Card size="sm">
                <CardHeader>
                  <CardTitle role="heading" aria-level={4} className="font-mono break-all">
                    {bundled.name}
                  </CardTitle>
                  <CardDescription className="break-words whitespace-pre-wrap">{bundled.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <ItemGroup className="gap-0">
                    {bundled.files.map((f) => {
                      const change = diff.changeOf(bundled.name, f.path);
                      const badge = change && CHANGE_BADGE[change];
                      return (
                        <Item key={f.path} role="listitem" size="xs" className={FILE_ROW}>
                          <ItemContent className="min-w-40">
                            <ItemTitle className="line-clamp-none font-mono font-normal break-all">
                              {f.path}
                            </ItemTitle>
                          </ItemContent>
                          <ItemActions className="flex-wrap">
                          {badge && (
                            <Badge variant={badge}>
                              {change === "added" ? t.reviews.added : t.reviews.changed}
                            </Badge>
                          )}
                          {f.executable && (
                            <Badge variant="outline">
                              <Terminal aria-hidden="true" />
                              <span>{t.skills.executableBadge}</span>
                            </Badge>
                          )}
                          {f.classification === "binary" && (
                            <Badge variant="outline">{t.skills.binaryBadge}</Badge>
                          )}
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {f.size} B
                          </span>
                          <Button
variant="outline"
                            size="xs"
                            onClick={() => void openFile(bundled.name, f.path)}
                            aria-label={t.skills.viewFileAria(bundled.name, f.path)}
                          >
                            <Eye data-icon="inline-start" aria-hidden="true" />
                            <span>{t.skills.viewFile}</span>
                          </Button>
                          </ItemActions>
                        </Item>
                      );
                    })}
                  </ItemGroup>
                </CardContent>
              </Card>
              {file?.skillName === bundled.name && (
                <PlaintextViewer file={file} lang={lang} onClose={closeFile} />
              )}
            </Fragment>
          ))}
          {diff.removed.length > 0 && (
            <Card size="sm">
              <CardContent>
                <ItemGroup className="gap-0">
                  {diff.removed.map((f) => (
                    <Item
                      key={`${f.skillName}/${f.path}`}
                      role="listitem"
                      size="xs"
                      className={FILE_ROW}
                    >
                      <ItemContent>
                        <ItemTitle className="line-clamp-none font-mono font-normal break-all text-muted-foreground">
                          {f.skillName}/{f.path}
                        </ItemTitle>
                      </ItemContent>
                      <Badge variant="destructive">{t.reviews.removed}</Badge>
                    </Item>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}
        </ReviewSection>

        <FieldSet>
          <FieldLegend>{t.reviews.scopeLabel}</FieldLegend>
          {item.groupId ? (
            <>
              <Field orientation="horizontal">
                <FieldTitle className="font-normal text-muted-foreground">
                  {t.reviews.scopeTargetGroup}
                </FieldTitle>
                <Badge variant="outline">{groupName ?? item.groupId}</Badge>
              </Field>
              {target.groupReviews && target.groupReviews.length > 0 && (
                <Card size="sm">
                  <CardContent>
                    <ItemGroup className="gap-0">
                      {target.groupReviews.map((gr) => (
                        <Item key={gr.groupId} role="listitem" size="xs" className={FILE_ROW}>
                          <ItemContent>
                            <ItemTitle className="line-clamp-none break-words">
                              {gr.groupName}
                            </ItemTitle>
                          </ItemContent>
                          <Badge variant={GROUP_REVIEW_BADGE[gr.status] ?? "outline"}>
                            {groupReviewLabel(gr.status)}
                          </Badge>
                        </Item>
                      ))}
                    </ItemGroup>
                  </CardContent>
                </Card>
              )}
            </>
          ) : (
            <RadioGroup value="org" aria-label={t.reviews.scopeLabel}>
              <Field orientation="horizontal">
                <RadioGroupItem value="org" id="share-scope-org" />
                <FieldLabel htmlFor="share-scope-org" className="font-normal">
                  {t.reviews.scopeNone}
                </FieldLabel>
              </Field>
            </RadioGroup>
          )}
          <FieldDescription>{t.reviews.scopeHelp}</FieldDescription>
        </FieldSet>
      </ReviewPane>
      {rejecting && (
        <ActionConfirmModal
          title={t.reviews.rejectTitle}
          description={t.reviews.rejectDesc(skill.name)}
          confirmLabel={t.reviews.rejectConfirm}
          destructive
          requireReason
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setRejecting(false)}
          onConfirm={reject}
        />
      )}
    </>
  );
}
