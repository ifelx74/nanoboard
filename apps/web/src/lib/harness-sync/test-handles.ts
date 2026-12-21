import type { HarnessSyncFolderHandle } from "@/lib/db/harness-sync-store";
import type { HarnessFileHandleLike, HarnessWritableLike } from "./writer";

/**
 * Test-only in-memory fake folder handle shared by the writer and service
 * tests. Records permission requests and written files; child directories
 * share the same mutable state (write error, createWritable gate) so a test
 * can gate or fail a write several levels down. Never imported by app code.
 */
interface SharedFakeState {
  writeError: Error | null;
  createWritableGate: Promise<void> | null;
  createWritableEntered: Promise<void>;
  resolveCreateWritableEntered: () => void;
}

export class FakeFolderHandle implements HarnessSyncFolderHandle {
  files = new Map<string, string>();
  private dirs = new Map<string, FakeFolderHandle>();
  requestModes: Array<"read" | "readwrite" | undefined> = [];

  constructor(
    readonly name: string,
    private requested: PermissionState = "granted",
    private prefix = "",
    private shared: SharedFakeState = createSharedState(),
  ) {}

  /** Make every subsequent write throw the given error (e.g. permission loss). */
  failWritesWith(error: Error): void {
    this.shared.writeError = error;
  }

  /** Park the next `createWritable()` calls until the gate promise resolves. */
  gateCreateWritable(gate: Promise<void>): void {
    this.shared.createWritableGate = gate;
  }

  /** Resolves once a `createWritable()` call has been entered. */
  get createWritableEntered(): Promise<void> {
    return this.shared.createWritableEntered;
  }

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
      this.shared,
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
    const shared = this.shared;
    const writable: HarnessWritableLike = {
      async write(data: string) {
        if (shared.writeError) throw shared.writeError;
        files.set(path, data);
      },
      async close() {},
    };
    return {
      createWritable: async () => {
        shared.resolveCreateWritableEntered();
        if (shared.createWritableGate) await shared.createWritableGate;
        return writable;
      },
    };
  }

  /** Read a file written under `.nano/backup.json` inside this folder. */
  snapshotText(): string | undefined {
    return this.dirs.get(".nano")?.files.get(".nano/backup.json");
  }
}

function createSharedState(): SharedFakeState {
  let resolveCreateWritableEntered = () => {};
  const createWritableEntered = new Promise<void>((resolve) => {
    resolveCreateWritableEntered = resolve;
  });
  return {
    writeError: null,
    createWritableGate: null,
    createWritableEntered,
    resolveCreateWritableEntered,
  };
}
