import "./test-db"; // installs fake-indexeddb before any Dexie use
import { describe, expect, it } from "vitest";
import { HarnessSyncHandleStore } from "./harness-sync-store";
import type { HarnessSyncFolderHandle } from "./harness-sync-store";

let storeCounter = 0;

// Methods live on the prototype (not as own properties) so the instance
// survives structured cloning, like a real FileSystemDirectoryHandle.
class FakeHandle implements HarnessSyncFolderHandle {
  constructor(readonly name: string) {}
  async queryPermission(): Promise<PermissionState> {
    return "granted";
  }
  async requestPermission(): Promise<PermissionState> {
    return "granted";
  }
  async getDirectoryHandle(): Promise<never> {
    throw new Error("unused");
  }
  async getFileHandle(): Promise<never> {
    throw new Error("unused");
  }
}

function fakeHandle(name: string): HarnessSyncFolderHandle {
  return new FakeHandle(name);
}

describe("HarnessSyncHandleStore", () => {
  it("saves, loads, and clears a folder handle in an isolated database", async () => {
    const store = new HarnessSyncHandleStore(
      `nanoboard-harness-sync-test-${++storeCounter}`,
    );
    const other = new HarnessSyncHandleStore(
      `nanoboard-harness-sync-test-${++storeCounter}`,
    );

    expect(await store.load()).toBeNull();

    await store.save(fakeHandle("my-project"));
    const stored = await store.load();
    expect(stored?.id).toBe("folder");
    expect(stored?.folderName).toBe("my-project");
    expect(stored?.handle.name).toBe("my-project");

    // Isolation: a differently named store sees nothing.
    expect(await other.load()).toBeNull();

    await store.clear();
    expect(await store.load()).toBeNull();

    await store.close();
    await other.close();
  });
});
