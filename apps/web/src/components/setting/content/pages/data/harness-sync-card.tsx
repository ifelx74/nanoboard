import { format } from "date-fns";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { SettingsControlItem } from "../../../control-item";
import { i18n } from "@/lib/i18n";
import { getDateLocale } from "@/lib/i18n/date-locale";
import {
  chooseHarnessFolder,
  disconnectHarnessSync,
  isHarnessSyncSupported,
  reconnectHarnessSync,
  syncHarnessSnapshotNow,
} from "@/lib/harness-sync/service";
import { useHarnessSyncStore } from "@/store/harness-sync";

/**
 * Settings → Data card for harness snapshot sync: choose/reconnect/sync-now/
 * disconnect actions, live status, numbered guidance steps (manual fallback
 * steps on browsers without a folder picker), and the safety warnings.
 */
export const HarnessSyncCard = () => {
  const { t } = useTranslation("settings");
  const status = useHarnessSyncStore((state) => state.status);
  const folderName = useHarnessSyncStore((state) => state.folderName);
  const lastSyncedAt = useHarnessSyncStore((state) => state.lastSyncedAt);
  const errorMessage = useHarnessSyncStore((state) => state.errorMessage);
  const [busy, setBusy] = useState(false);
  const supported = isHarnessSyncSupported();

  const connected = status !== "disconnected";
  const needsReconnect = status === "needs-permission";
  const canSyncNow =
    status === "connected" || status === "syncing" || status === "error";

  let statusText: string;
  if (!supported) {
    statusText = t("data.harnessSync.statusUnsupported");
  } else if (status === "needs-permission") {
    statusText = t("data.harnessSync.statusNeedsReconnect");
  } else if (status === "syncing") {
    statusText = t("data.harnessSync.statusSyncing");
  } else if (status === "error") {
    statusText = t("data.harnessSync.statusError");
  } else if (status === "connected") {
    statusText = t("data.harnessSync.statusConnected");
  } else {
    statusText = t("data.harnessSync.statusDisconnected");
  }

  async function runBusy(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SettingsControlItem
        title={t("data.harnessSync.title")}
        description={t("data.harnessSync.description")}
        control={
          <div className="flex gap-2">
            {!connected && (
              <Button
                size="sm"
                disabled={!supported || busy}
                onClick={() => void runBusy(() => chooseHarnessFolder())}
              >
                {t("data.harnessSync.chooseFolder")}
              </Button>
            )}
            {needsReconnect && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void runBusy(() => reconnectHarnessSync())}
              >
                {t("data.harnessSync.reconnect")}
              </Button>
            )}
            {canSyncNow && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void runBusy(() => syncHarnessSnapshotNow())}
              >
                {t("data.harnessSync.syncNow")}
              </Button>
            )}
            {connected && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void runBusy(() => disconnectHarnessSync())}
              >
                {t("data.harnessSync.disconnect")}
              </Button>
            )}
          </div>
        }
      />
      <p className="text-xs text-muted-foreground">
        {statusText}
        {status === "error" && errorMessage ? ` ${errorMessage}` : ""}
      </p>
      {folderName && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t("data.harnessSync.folder", { name: folderName })}
        </p>
      )}
      {lastSyncedAt !== null && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t("data.harnessSync.lastSynced", {
            time: format(new Date(lastSyncedAt), "PPp", {
              locale: getDateLocale(i18n.language),
            }),
          })}
        </p>
      )}
      <p className="mt-3 text-xs font-medium">
        {supported
          ? t("data.harnessSync.stepsTitle")
          : t("data.harnessSync.manualTitle")}
      </p>
      <ol className="mt-1 list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
        {supported ? (
          <>
            <li>{t("data.harnessSync.stepChooseFolder")}</li>
            <li>{t("data.harnessSync.stepSnapshotWritten")}</li>
            <li>{t("data.harnessSync.stepReconnectAfterReload")}</li>
            <li>{t("data.harnessSync.stepRunHarness")}</li>
            <li>{t("data.harnessSync.stepAskHarness")}</li>
          </>
        ) : (
          <>
            <li>{t("data.harnessSync.manualStepExport")}</li>
            <li>{t("data.harnessSync.manualStepHarness")}</li>
            <li>{t("data.harnessSync.manualStepStale")}</li>
          </>
        )}
      </ol>
      <p className="mt-3 text-xs font-medium">
        {t("data.harnessSync.warningsTitle")}
      </p>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
        <li>{t("data.harnessSync.warningPrivacy")}</li>
        <li>{t("data.harnessSync.warningReadOnly")}</li>
        {supported ? (
          <>
            <li>{t("data.harnessSync.warningDoNotEdit")}</li>
            <li>{t("data.harnessSync.warningDoNotRestore")}</li>
          </>
        ) : (
          <>
            <li>{t("data.harnessSync.warningManualDoNotEdit")}</li>
            <li>{t("data.harnessSync.warningManualDoNotRestore")}</li>
          </>
        )}
      </ul>
    </div>
  );
};
