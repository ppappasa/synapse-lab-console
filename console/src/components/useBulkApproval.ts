import { useState } from "react";
import { ApiClientError, type AdminApiClient } from "../lib/api-client";
import { describeFailure, errorMessage, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import type { QueueEntry, ReviewQueue } from "./useReviewQueue";

/** A ticked request the server refused, by the name the administrator knows it by. */
export interface Refused {
  name: string;
  code: string;
}

interface BulkWords {
  bulkRefused: (refused: number, total: number) => string;
  bulkRefusedAny: (refused: number, total: number) => string;
  bulkMixedReason: string;
  bulkAction: string;
  bulkRefusedList: (names: string[]) => string;
  bulkApproveFailed: (total: number) => string;
}

interface BulkApprovalOptions<R extends QueueEntry> {
  api: AdminApiClient;
  lang: ConsoleLanguage;
  queue: ReviewQueue<R>;
  words: BulkWords;
  isDeletion: (row: R) => boolean;
  /** Sends the approvals and answers with the ones the server refused. */
  approve: (rows: R[]) => Promise<Refused[]>;
  /** The server answered, so the pending counts may have moved. */
  onDecided: () => void;
  onError: (failure: Failure) => void;
}

/**
 * Choosing several requests and approving them at once, shared by both approval screens. A deletion
 * cannot be undone, so ticking one asks for the password first (ADR-0028).
 */
export function useBulkApproval<R extends QueueEntry>({
  api,
  lang,
  queue,
  words,
  isDeletion,
  approve,
  onDecided,
  onError,
}: BulkApprovalOptions<R>) {
  const t = getMessages(lang);
  const [multi, setMulti] = useState(false);
  const [running, setRunning] = useState(false);
  const [checking, setChecking] = useState(false);
  /** The requests the password dialog is open for. */
  const [confirming, setConfirming] = useState<R[] | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  /** One failure notice naming the refused requests and why. */
  function refusalNotice(refused: Refused[], rows: R[]): Failure {
    const title = (rows.some(isDeletion) ? words.bulkRefusedAny : words.bulkRefused)(
      refused.length,
      rows.length
    );
    const codes = new Set(refused.map((r) => r.code));
    const [code] = codes;
    const cause =
      codes.size === 1 && code
        ? describeFailure(new ApiClientError(400, { code, message: "" }), title, lang).details
        : [words.bulkMixedReason, words.bulkAction];
    return {
      title,
      details: [...cause.slice(0, 2), words.bulkRefusedList(refused.map((r) => r.name))],
    };
  }

  async function run(rows: R[]) {
    setRunning(true);
    try {
      let refused: Refused[] | null = null;
      try {
        refused = await approve(rows);
      } catch (e) {
        onError(describeFailure(e, words.bulkApproveFailed(rows.length), lang));
      }
      onDecided();
      await queue.reload(refused !== null);
      if (refused === null) return;
      if (refused.length > 0) {
        // The refused ones stay ticked, to be looked at or sent again.
        onError(refusalNotice(refused, rows));
        return;
      }
      queue.clearChecked();
      setMulti(false);
    } finally {
      setRunning(false);
    }
  }

  function start() {
    const rows = (queue.rows ?? []).filter((row) => queue.checked.has(row.key));
    if (rows.length === 0 || running) return;
    if (rows.some(isDeletion)) {
      setModalError(null);
      setConfirming(rows);
    } else {
      void run(rows);
    }
  }

  async function confirm(payload: { reauthPassword: string }) {
    if (!confirming || checking) return;
    setChecking(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
    } catch (e) {
      setModalError(errorMessage(e, t.common.requestFailed, lang));
      return;
    } finally {
      setChecking(false);
    }
    setConfirming(null);
    await run(confirming);
  }

  return {
    multi,
    setMulti,
    running,
    confirming,
    checking,
    modalError,
    start,
    confirm,
    cancel: () => setConfirming(null),
  };
}
