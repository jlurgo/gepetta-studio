import path from "node:path";
import { describe, expect, it } from "vitest";
import { takePath } from "./sounds";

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
