import { describe, expect, it } from "vitest";
import { fakeDrive } from "./fake";
import { Drive, DriveError } from "./files";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("Drive's files", () => {
  it("makes a folder once, and finds it again by its name", async () => {
    const fake = fakeDrive();
    const drive = new Drive(async () => "t", fake.fetch);
    const a = await drive.folder("root", "Gepetta Studio");
    const b = await drive.folder("root", "Gepetta Studio");
    expect(b.id).toBe(a.id);
    expect(a.folder).toBe(true);
    expect((await drive.folder(a.id, "L'île d'Aleli")).name).toBe("L'île d'Aleli");
    expect((await drive.list(a.id)).map((f) => f.name)).toEqual(["L'île d'Aleli"]);
  });
  it("puts a file, reads it back, changes it and takes it out", async () => {
    const fake = fakeDrive();
    const drive = new Drive(async () => "t", fake.fetch);
    const dir = await drive.folder("root", "peli");
    const put = await drive.put(dir.id, "film.json", "application/json", bytes('{"ñ":1}\r\n--x'));
    expect(put).toMatchObject({ name: "film.json", folder: false, size: 13 });
    expect(put.md5).toMatch(/^[0-9a-f]{32}$/);
    expect(text(await drive.read(put.id))).toBe('{"ñ":1}\r\n--x');
    const again = await drive.put(dir.id, "film.json", "application/json", bytes("{}"), put.id);
    expect(again.id).toBe(put.id);
    expect(again.md5).not.toBe(put.md5);
    expect(again.modified).toBeGreaterThan(put.modified);
    expect((await drive.list(dir.id)).length).toBe(1);
    await drive.bin(put.id);
    expect(await drive.list(dir.id)).toEqual([]);
  });
  it("sends the access token, and says what Drive refused", async () => {
    const fake = fakeDrive();
    const seen: string[] = [];
    const drive = new Drive(async () => "tok", (async (url: string, init: RequestInit) => {
      seen.push((init.headers as Record<string, string>).authorization!);
      return fake.fetch(url, init);
    }) as unknown as typeof fetch);
    await drive.list("root");
    expect(seen).toEqual(["Bearer tok"]);
    const failing = new Drive(async () => "t", (async () => new Response('{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}', { status: 403 })) as unknown as typeof fetch);
    const err = await failing.list("root").catch((e) => e);
    expect(err).toBeInstanceOf(DriveError);
    expect((err as DriveError).full).toBe(true);
  });
});
