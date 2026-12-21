import { afterEach, describe, expect, it } from "vitest";
import {
  buildTestContents,
  createTestDb,
  seedTestDb,
  TEST_NOW,
} from "../db/test-db";
import { useHarnessSyncStore } from "@/store/harness-sync";
import {
  chooseHarnessFolder,
  disconnectHarnessSync,
  reconnectHarnessSync,
  syncHarnessSnapshotNow,
} from "./service";
import { FakeFolderHandle } from "./test-handles";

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

  it("mid-session permission loss moves to needs-permission so reconnect is offered", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const handle = new FakeFolderHandle("my-project", "granted");
    expect(await reconnectHarnessSync(db, handle)).toBe(true);
    expect(useHarnessSyncStore.getState().status).toBe("connected");

    const denied = new Error("permission denied");
    denied.name = "NotAllowedError";
    handle.failWritesWith(denied);

    await syncHarnessSnapshotNow();

    const state = useHarnessSyncStore.getState();
    expect(state.status).toBe("needs-permission");
    expect(state.folderName).toBe("my-project");

    await db.close();
  });

  it("disconnect during an in-flight write stops the write and stays disconnected", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const handle = new FakeFolderHandle("my-project", "granted");
    expect(await reconnectHarnessSync(db, handle)).toBe(true);
    expect(handle.snapshotText()).toContain("Test task");

    await db.tasks.update("task-1", {
      title: "Should not be written",
      updatedAt: TEST_NOW + 3000,
    });

    let releaseGate = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    handle.gateCreateWritable(gate);

    const pending = syncHarnessSnapshotNow();
    await handle.createWritableEntered;
    await disconnectHarnessSync();
    releaseGate();
    await pending;

    expect(handle.snapshotText()).toContain("Test task");
    expect(handle.snapshotText()).not.toContain("Should not be written");
    const state = useHarnessSyncStore.getState();
    expect(state.status).toBe("disconnected");
    expect(state.lastSyncedAt).toBeNull();

    await db.close();
  });

  it("cancelling the folder picker leaves state unchanged", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const before = useHarnessSyncStore.getState();

    const abort = new Error("picker cancelled");
    abort.name = "AbortError";
    const picker = async (): Promise<never> => {
      throw abort;
    };

    expect(await chooseHarnessFolder(db, picker)).toBe(false);

    const after = useHarnessSyncStore.getState();
    expect(after.status).toBe(before.status);
    expect(after.folderName).toBe(before.folderName);
    expect(after.lastSyncedAt).toBe(before.lastSyncedAt);

    await db.close();
  });
});
