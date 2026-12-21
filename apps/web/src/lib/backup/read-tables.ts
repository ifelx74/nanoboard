import type { NanoboardDB } from "@/lib/db/db";

/**
 * Read the given tables as one consistent snapshot, so callers never mix
 * rows from before and after a concurrent write. Shared by the backup
 * export (`create.ts`, which converts `pageAssets` blobs to data URLs
 * afterwards) and the harness snapshot (`snapshot.ts`).
 */
export async function readTableRows<T extends string>(
  db: NanoboardDB,
  tableNames: readonly T[],
): Promise<Record<T, unknown[]>> {
  const tables = {} as Record<T, unknown[]>;
  await db.transaction(
    "r",
    tableNames.map((name) => db.table(name)),
    async () => {
      for (const name of tableNames) {
        tables[name] = await db.table(name).toArray();
      }
    },
  );
  return tables;
}
