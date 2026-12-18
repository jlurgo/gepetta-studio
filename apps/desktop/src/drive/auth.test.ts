import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DRIVE_SCOPE, DriveAuthError, authUrl, exchange, fresh, pkce, signIn } from "./auth";

const client = { clientId: "id.apps.googleusercontent.com", clientSecret: "s" };
const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("signing in to Google", () => {
  it("makes a PKCE pair: the challenge is the verifier's SHA-256, URL safe", () => {
    const { verifier, challenge } = pkce();
    expect(verifier).toMatch(/^[\w-]{43,128}$/);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  });
  it("asks only for the files the app itself puts in Drive, and to stay signed in", () => {
    const url = new URL(authUrl(client, "http://127.0.0.1:5000", "ch", "st"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: client.clientId, redirect_uri: "http://127.0.0.1:5000", scope: DRIVE_SCOPE, code_challenge: "ch", code_challenge_method: "S256", state: "st", access_type: "offline" });
    expect(DRIVE_SCOPE).toBe("https://www.googleapis.com/auth/drive.file");
  });
  it("turns the code into tokens, and needs the one that keeps it signed in", async () => {
    expect(await exchange(client, "c", "v", "r", answer(200, { access_token: "a", expires_in: 3600, refresh_token: "r" }), 1000)).toEqual({ access: "a", expires: 1000 + 3540_000, refresh: "r" });
    await expect(exchange(client, "c", "v", "r", answer(200, { access_token: "a" }), 0)).rejects.toThrow("no_refresh_token");
  });
  it("keeps tokens that still work and renews the ones that ended", async () => {
    const tokens = { access: "old", expires: 5000, refresh: "r" };
    expect(await fresh(client, tokens, answer(500, {}), 1000)).toBe(tokens);
    expect(await fresh(client, tokens, answer(200, { access_token: "new", expires_in: 100 }), 6000)).toEqual({ access: "new", expires: 6000 + 40_000, refresh: "r" });
  });
  it("tells when Google no longer takes the refresh token", async () => {
    const failed = await fresh(client, { access: "a", expires: 0, refresh: "r" }, answer(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }), 10).catch((e) => e);
    expect(failed).toBeInstanceOf(DriveAuthError);
    expect((failed as DriveAuthError).signedOut).toBe(true);
  });
  it("does the whole sign-in through a port of this computer", async () => {
    const seen: string[] = [];
    const tokens = await signIn(
      client,
      async (url) => {
        const u = new URL(url);
        seen.push(u.searchParams.get("redirect_uri")!);
        // What the browser does after the person agrees.
        await fetch(`${u.searchParams.get("redirect_uri")}/?code=the-code&state=${u.searchParams.get("state")}`);
      },
      (async (_url: string, init: RequestInit) => {
        const body = new URLSearchParams(String(init.body));
        expect(body.get("code")).toBe("the-code");
        expect(body.get("redirect_uri")).toBe(seen[0]);
        expect(body.get("code_verifier")).toMatch(/^[\w-]{43,}$/);
        return new Response(JSON.stringify({ access_token: "a", expires_in: 3600, refresh_token: "r" }), { status: 200 });
      }) as unknown as typeof fetch,
    );
    expect(tokens).toMatchObject({ access: "a", refresh: "r" });
    expect(seen[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });
  it("refuses an answer that is not for this sign-in", async () => {
    await expect(signIn(client, async (url) => void (await fetch(`${new URL(url).searchParams.get("redirect_uri")}/?code=x&state=other`)), answer(200, {}))).rejects.toThrow("bad_state");
  });
});
