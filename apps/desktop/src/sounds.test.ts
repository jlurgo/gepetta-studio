import path from "node:path";
import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import { catalog, takePath } from "./sounds";

describe("takePath", () => {
  const root = path.resolve("/tmp/Sonidos");
  it("gives the file of a take inside the collections", () => {
    expect(takePath(root, "local:Sound Ideas 6000/6003/01-01.mp3")).toBe(path.join(root, "Sound Ideas 6000", "6003", "01-01.mp3"));
  });
  it("refuses anything else: other names, and ways out of the folder", () => {
    expect(takePath(root, "sfx/boing.ogg")).toBeNull();
    expect(takePath(root, "local:../../etc/passwd")).toBeNull();
    expect(takePath(root, "local:..")).toBeNull();
    expect(takePath(root, "local:")).toBeNull();
    expect(takePath(root, 7)).toBeNull();
  });
});

describe("catalog", () => {
  it("reads each collection's catalogue, and skips folders that are not one", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "gepetta-sonidos-"));
    await mkdir(path.join(root, "Mis sonidos"));
    await mkdir(path.join(root, "Otra cosa"));
    await writeFile(path.join(root, "Mis sonidos", "catalogo.json"), JSON.stringify({ categories: [{ id: "animales", name: "Animales", sounds: [{ name: "Perro", files: ["a/01.mp3", "a/02.mp3"] }] }] }));
    const got = await catalog(root);
    expect(got).toEqual([{ id: "local:Mis sonidos/animales", name: "Animales", sounds: [{ name: "Perro", files: ["local:Mis sonidos/a/01.mp3", "local:Mis sonidos/a/02.mp3"] }] }]);
    expect(takePath(root, got[0]!.sounds[0]!.files[0])).toBe(path.join(root, "Mis sonidos", "a", "01.mp3"));
    expect(await catalog(path.join(root, "no existe"))).toEqual([]);
  });
});
