import { ipcMain } from "electron";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

/**
 * Sound collections kept in this computer, next to the films: each folder of
 * `root` with a catalogo.json (as the one the app ships: categories of
 * sounds, each with its takes as files relative to that folder). They show in
 * the app's sound library with the sounds it comes with. For collections that
 * cannot go in the installer (too big, or not free to pass on).
 */
interface Category {
  id: string;
  name: string;
  sounds: { name: string; files: string[] }[];
}

/** A take of a local collection, as the app names it: "local:<collection>/<file in it>". */
const PREFIX = "local:";

/** Every local collection's categories, their takes named so `takePath` finds them. */
export async function catalog(root: string): Promise<Category[]> {
  const out: Category[] = [];
  let entries: string[] = [];
  try {
    entries = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return out; // No such folder: no local collections.
  }
  for (const collection of entries.sort()) {
    try {
      const read: { categories: Category[] } = JSON.parse(await readFile(path.join(root, collection, "catalogo.json"), "utf8"));
      for (const c of read.categories) {
        out.push({ id: `${PREFIX}${collection}/${c.id}`, name: c.name, sounds: c.sounds.map((s) => ({ name: s.name, files: s.files.map((f) => `${PREFIX}${collection}/${f}`) })) });
      }
    } catch {
      // Not a collection (or a broken catalog): skip it.
    }
  }
  return out;
}

/** The file a take names, only when it is inside `root`. */
export function takePath(root: string, file: unknown): string | null {
  if (typeof file !== "string" || !file.startsWith(PREFIX)) return null;
  const full = path.resolve(root, file.slice(PREFIX.length));
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
}

export function registerSoundsIpc(root: string) {
  ipcMain.handle("sounds:catalog", () => catalog(root));
  ipcMain.handle("sounds:read", async (_e, file: unknown) => {
    const full = takePath(root, file);
    if (!full) throw new Error("No es un sonido de la biblioteca");
    const data = await readFile(full);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  });
}
