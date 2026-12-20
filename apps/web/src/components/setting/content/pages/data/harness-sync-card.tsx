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
} from "@/lib/harness-sync/service";
import { useHarnessSyncStore } from "@/store/harness-sync";

/**
 * Minimal Settings → Data card for harness snapshot sync: choose/disconnect
 * plus the live status line. Guidance copy lands with the follow-up ticket.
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

  async function handleChoose() {
    if (busy) return;
    setBusy(true);
    try {
      await chooseHarnessFolder();
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    if (busy) return;
    setBusy(true);
    try {
      await disconnectHarnessSync();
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
                onClick={() => void handleChoose()}
              >
                {t("data.harnessSync.chooseFolder")}
              </Button>
            )}
            {connected && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleDisconnect()}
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
  );
};
