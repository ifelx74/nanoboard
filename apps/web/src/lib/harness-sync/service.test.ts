import { afterEach, describe, expect, it } from "vitest";
import {
  buildTestContents,
  createTestDb,
  seedTestDb,
  TEST_NOW,
} from "../db/test-db";
import { useHarnessSyncStore } from "@/store/harness-sync";
import type { HarnessSyncFolderHandle } from "./handle-store";
import {
  disconnectHarnessSync,
  reconnectHarnessSync,
  syncHarnessSnapshotNow,
} from "./service";
import type { HarnessFileHandleLike, HarnessWritableLike } from "./writer";

/** In-memory fake folder handle recording permission requests and files. */
class FakeFolderHandle implements HarnessSyncFolderHandle {
  files = new Map<string, string>();
  private dirs = new Map<string, FakeFolderHandle>();
  requestModes: Array<"read" | "readwrite" | undefined> = [];

  constructor(
    readonly name: string,
    private requested: PermissionState,
    private prefix = "",
  ) {}

  async queryPermission(): Promise<PermissionState> {
    return "prompt";
  }

  async requestPermission(descriptor?: {
    mode?: "read" | "readwrite";
  }): Promise<PermissionState> {
    this.requestModes.push(descriptor?.mode);
    return this.requested;
  }

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FakeFolderHandle> {
    const existing = this.dirs.get(name);
    if (existing) return existing;
    if (!options?.create) throw new Error(`no such directory ${name}`);
    const dir = new FakeFolderHandle(
      name,
      this.requested,
      `${this.prefix}${name}/`,
    );
    this.dirs.set(name, dir);
    return dir;
  }

  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<HarnessFileHandleLike> {
    if (!options?.create && !this.files.has(name)) {
      throw new Error(`no such file ${name}`);
    }
    const files = this.files;
    const path = `${this.prefix}${name}`;
    const writable: HarnessWritableLike = {
      async write(data: string) {
        files.set(path, data);
      },
      async close() {},
    };
    return {
      async createWritable() {
        return writable;
      },
    };
  }

  /** Read a file written under `.nano/backup.json` inside this folder. */
  snapshotText(): string | undefined {
    return this.dirs.get(".nano")?.files.get(".nano/backup.json");
  }
}

async function waitForSnapshot(
  handle: FakeFolderHandle,
  needle: string,
): Promise<string> {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const text = handle.snapshotText();
    if (text?.includes(needle)) return text;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`snapshot never contained ${JSON.stringify(needle)}`);
}

afterEach(async () => {
  await disconnectHarnessSync();
});

describe("reconnectHarnessSync", () => {
  it("stays disconnected when no folder was ever persisted", async () => {
    const db = createTestDb();
    await seedTestDb(db);

    expect(await reconnectHarnessSync(db)).toBe(false);
    expect(useHarnessSyncStore.getState().status).toBe("disconnected");

    await db.close();
  });

  it("on grant writes a fresh snapshot immediately and resumes observing", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const handle = new FakeFolderHandle("my-project", "granted");

    expect(await reconnectHarnessSync(db, handle)).toBe(true);

    const state = useHarnessSyncStore.getState();
    expect(handle.requestModes).toEqual(["readwrite"]);
    expect(state.status).toBe("connected");
    expect(state.folderName).toBe("my-project");
    expect(state.lastSyncedAt).not.toBeNull();

    const text = handle.snapshotText();
    expect(text).toBeDefined();
    expect(text).toContain("Test task");
    const parsed = JSON.parse(text ?? "{}") as {
      harnessSnapshot?: unknown;
      exportedAt?: unknown;
    };
    expect(parsed.harnessSnapshot).toBe(true);
    expect(typeof parsed.exportedAt).toBe("string");

    // Observing resumed: a later board change rewrites the file on its own
    // (after the debounce window), with no explicit sync call.
    await db.tasks.update("task-1", {
      title: "Renamed after reconnect",
      updatedAt: TEST_NOW + 1000,
    });
    expect(await waitForSnapshot(handle, "Renamed after reconnect")).toContain(
      "Renamed after reconnect",
    );

    await db.close();
  });

  it("on denial stays in needs-permission and writes nothing", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const handle = new FakeFolderHandle("my-project", "denied");

    expect(await reconnectHarnessSync(db, handle)).toBe(false);

    const state = useHarnessSyncStore.getState();
    expect(handle.requestModes).toEqual(["readwrite"]);
    expect(state.status).toBe("needs-permission");
    expect(state.folderName).toBe("my-project");
    expect(state.lastSyncedAt).toBeNull();
    expect(handle.snapshotText()).toBeUndefined();

    await db.close();
  });

  it("sync now forces an immediate rewrite and updates last-synced", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const handle = new FakeFolderHandle("my-project", "granted");
    expect(await reconnectHarnessSync(db, handle)).toBe(true);
    const firstSyncedAt = useHarnessSyncStore.getState().lastSyncedAt;
    expect(handle.snapshotText()).toContain("Test task");

    await db.tasks.update("task-1", {
      title: "Forced sync title",
      updatedAt: TEST_NOW + 2000,
    });
    await syncHarnessSnapshotNow();

    expect(handle.snapshotText()).toContain("Forced sync title");
    const state = useHarnessSyncStore.getState();
    expect(state.status).toBe("connected");
    expect(state.lastSyncedAt).not.toBeNull();
    expect(state.lastSyncedAt ?? 0).toBeGreaterThanOrEqual(firstSyncedAt ?? 0);

    await db.close();
  });
});
