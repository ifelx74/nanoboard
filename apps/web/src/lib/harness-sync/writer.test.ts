import { describe, expect, it } from "vitest";
import { serializeBackupDocument } from "../backup/serialize";
import { buildTestContents, createTestDb, seedTestDb } from "../db/test-db";
import { createHarnessSnapshotDocument } from "./snapshot";
import {
  writeHarnessSnapshot,
  type HarnessDirectoryHandleLike,
  type HarnessFileHandleLike,
  type HarnessWritableLike,
} from "./writer";

/** In-memory fake directory handle recording files by path. */
class FakeDirectory implements HarnessDirectoryHandleLike {
  files = new Map<string, string>();
  private dirs = new Map<string, FakeDirectory>();

  constructor(private prefix = "") {}

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FakeDirectory> {
    const existing = this.dirs.get(name);
    if (existing) return existing;
    if (!options?.create) throw new Error(`no such directory ${name}`);
    const dir = new FakeDirectory(`${this.prefix}${name}/`);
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

describe("writeHarnessSnapshot", () => {
  it("creates .nano/backup.json with exactly the serialized snapshot, overwriting on a second write", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const document = await createHarnessSnapshotDocument(db);
    await db.close();

    const folder = new FakeDirectory();
    await writeHarnessSnapshot(folder, document);
    expect(folder.snapshotText()).toBe(serializeBackupDocument(document));
    expect(folder.snapshotText()).not.toContain("\n");

    const second = { ...document, exportedAt: "2026-01-01T00:00:00.000Z" };
    await writeHarnessSnapshot(folder, second);
    expect(folder.snapshotText()).toBe(serializeBackupDocument(second));
  });

  it("propagates write failures as errors", async () => {
    const db = createTestDb();
    const document = await createHarnessSnapshotDocument(db);
    await db.close();

    const failingFile: HarnessFileHandleLike = {
      async createWritable() {
        return {
          async write() {
            throw new Error("disk full");
          },
          async close() {},
        };
      },
    };
    const failingFolder: HarnessDirectoryHandleLike = {
      async getDirectoryHandle() {
        return {
          async getDirectoryHandle() {
            throw new Error("unreachable");
          },
          async getFileHandle() {
            return failingFile;
          },
        };
      },
      async getFileHandle() {
        throw new Error("unreachable");
      },
    };

    await expect(writeHarnessSnapshot(failingFolder, document)).rejects.toThrow(
      "disk full",
    );
  });
});
