import { format } from "date-fns";
import { Info } from "lucide-react";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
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
 * disconnect actions and live status at a glance. The numbered guidance
 * steps (manual fallback steps on browsers without a folder picker) and the
 * safety warnings live behind the info button next to the title, in a
 * nested dialog, so the card itself stays compact.
 */
export const HarnessSyncCard = () => {
  const { t } = useTranslation("settings");
  const status = useHarnessSyncStore((state) => state.status);
  const folderName = useHarnessSyncStore((state) => state.folderName);
  const lastSyncedAt = useHarnessSyncStore((state) => state.lastSyncedAt);
  const errorMessage = useHarnessSyncStore((state) => state.errorMessage);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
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
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
      <div>
        <SettingsControlItem
          title={
            <span className="inline-flex items-center gap-1.5">
              {t("data.harnessSync.title")}
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("data.harnessSync.infoLabel")}
                title={t("data.harnessSync.infoLabel")}
                onClick={() => setHelpOpen(true)}
              >
                <Info aria-hidden="true" />
              </Button>
            </span>
          }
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
      </div>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("data.harnessSync.title")}</DialogTitle>
          <DialogDescription>
            {t("data.harnessSync.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-5">
          <section>
            <p className="text-sm font-semibold text-foreground">
              {supported
                ? t("data.harnessSync.stepsTitle")
                : t("data.harnessSync.manualTitle")}
            </p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-sm text-muted-foreground">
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
          </section>
          <section>
            <p className="text-sm font-semibold text-foreground">
              {t("data.harnessSync.warningsTitle")}
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm text-muted-foreground">
              <li>
                <Trans
                  t={t}
                  i18nKey="data.harnessSync.warningPrivacy"
                  components={{
                    strong: (
                      <strong className="font-semibold text-foreground" />
                    ),
                  }}
                />
              </li>
              <li>
                <Trans
                  t={t}
                  i18nKey="data.harnessSync.warningReadOnly"
                  components={{
                    strong: (
                      <strong className="font-semibold text-foreground" />
                    ),
                  }}
                />
              </li>
              {supported ? (
                <>
                  <li>
                    <Trans
                      t={t}
                      i18nKey="data.harnessSync.warningDoNotEdit"
                      components={{
                        strong: (
                          <strong className="font-semibold text-foreground" />
                        ),
                      }}
                    />
                  </li>
                  <li>
                    <Trans
                      t={t}
                      i18nKey="data.harnessSync.warningDoNotRestore"
                      components={{
                        strong: (
                          <strong className="font-semibold text-foreground" />
                        ),
                      }}
                    />
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <Trans
                      t={t}
                      i18nKey="data.harnessSync.warningManualDoNotEdit"
                      components={{
                        strong: (
                          <strong className="font-semibold text-foreground" />
                        ),
                      }}
                    />
                  </li>
                  <li>
                    <Trans
                      t={t}
                      i18nKey="data.harnessSync.warningManualDoNotRestore"
                      components={{
                        strong: (
                          <strong className="font-semibold text-foreground" />
                        ),
                      }}
                    />
                  </li>
                </>
              )}
            </ul>
          </section>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
};
