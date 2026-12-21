import { create } from "zustand";

export type HarnessSyncStatus =
  "disconnected" | "needs-permission" | "syncing" | "connected" | "error";

export interface HarnessSyncStore {
  status: HarnessSyncStatus;
  folderName: string | null;
  lastSyncedAt: number | null;
  errorMessage: string | null;
}

export const useHarnessSyncStore = create<HarnessSyncStore>()(() => ({
  status: "disconnected",
  folderName: null,
  lastSyncedAt: null,
  errorMessage: null,
}));
