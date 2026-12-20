import { create } from "zustand";

export type HarnessSyncStatus =
  "disconnected" | "needs-permission" | "syncing" | "connected" | "error";

interface HarnessSyncStore {
  status: HarnessSyncStatus;
  folderName: string | null;
  lastSyncedAt: number | null;
  errorMessage: string | null;
  /** Service-only partial update of the sync status fields. */
  applyState: (patch: Partial<Omit<HarnessSyncStore, "applyState">>) => void;
}

export const useHarnessSyncStore = create<HarnessSyncStore>()((set) => ({
  status: "disconnected",
  folderName: null,
  lastSyncedAt: null,
  errorMessage: null,
  applyState: (patch) => set(patch),
}));
