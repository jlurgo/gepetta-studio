import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Signing in to Google from a desktop app, to use the person's Google Drive:
 * the browser opens Google's own page, and the answer comes back to a port of
 * this computer (Google's way for installed apps), with PKCE. The app only
 * ever sees the tokens Google gives it, never the password.
 *
 * Only the files the app itself puts in Drive (scope drive.file): nothing
 * else of the person's Drive can be read.
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** The app's identity at Google (an OAuth client of type «Desktop app»). An installed app's secret is not one. */
export interface DriveClient {
  clientId: string;
  clientSecret?: string;
}

export interface Tokens {
  access: string;
  /** When `access` stops working (ms since the epoch). */
  expires: number;
  /** What gets a new `access`; kept between runs. */
  refresh: string;
}

type Fetch = typeof fetch;

const base64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A secret made for one sign-in, and what of it goes to Google first (PKCE). */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: base64url(createHash("sha256").update(verifier).digest()) };
}

/** Google's sign-in page for this app. */
export function authUrl(client: DriveClient, redirect: string, challenge: string, state: string): string {
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: DRIVE_SCOPE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    // A refresh token, so the person signs in once.
    access_type: "offline",
    prompt: "consent",
  });
  return `${AUTH_URL}?${q}`;
}

async function token(client: DriveClient, body: Record<string, string>, doFetch: Fetch, now: number): Promise<{ access: string; expires: number; refresh?: string }> {
  const res = await doFetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: client.clientId, ...(client.clientSecret && { client_secret: client.clientSecret }), ...body }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.access_token) throw new DriveAuthError(json.error ?? `http ${res.status}`, json.error_description);
  // A minute early, not to use one about to end.
  return { access: json.access_token, expires: now + ((json.expires_in ?? 3600) - 60) * 1000, refresh: json.refresh_token };
}

export class DriveAuthError extends Error {
  constructor(
    readonly code: string,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
  /** Google no longer takes the refresh token (access taken away, or it ended): the person signs in again. */
  get signedOut(): boolean {
    return this.code === "invalid_grant";
  }
}

/** The tokens for the code Google sent back after the sign-in. */
export async function exchange(client: DriveClient, code: string, verifier: string, redirect: string, doFetch: Fetch = fetch, now = Date.now()): Promise<Tokens> {
  const got = await token(client, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect }, doFetch, now);
  if (!got.refresh) throw new DriveAuthError("no_refresh_token", "Google no dio permiso para seguir conectado");
  return { access: got.access, expires: got.expires, refresh: got.refresh };
}

/** Tokens that work now: the same ones, or new ones when the access one ended. */
export async function fresh(client: DriveClient, tokens: Tokens, doFetch: Fetch = fetch, now = Date.now()): Promise<Tokens> {
  if (tokens.expires > now) return tokens;
  const got = await token(client, { grant_type: "refresh_token", refresh_token: tokens.refresh }, doFetch, now);
  return { access: got.access, expires: got.expires, refresh: got.refresh ?? tokens.refresh };
}

/**
 * The whole sign-in: listens on a port of this computer, has `open` show
 * Google's page, and waits for the person to come back from it (or to give
 * up: `timeout` ms).
 */
export async function signIn(client: DriveClient, open: (url: string) => void | Promise<void>, doFetch: Fetch = fetch, timeout = 5 * 60_000): Promise<Tokens> {
  const { verifier, challenge } = pkce();
  const state = base64url(randomBytes(16));
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new DriveAuthError("timeout", "No se completó el ingreso a Google")), timeout);
      server.on("request", (req, res) => {
        const url = new URL(req.url ?? "/", redirect);
        const [got, error] = [url.searchParams.get("code"), url.searchParams.get("error")];
        if (!got && !error) return void res.writeHead(404).end();
        const ok = !!got && url.searchParams.get("state") === state;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><meta charset="utf-8"><title>Gepetta Studio</title><body style="font:16px system-ui;padding:3em;text-align:center"><h2>${ok ? "Listo: Gepetta Studio quedó conectada a tu Google Drive." : "No se pudo conectar con Google Drive."}</h2><p>Ya podés cerrar esta pestaña y volver a la app.</p>`);
        clearTimeout(timer);
        if (ok) resolve(got);
        else reject(new DriveAuthError(error ?? "bad_state", "Google no dio el permiso"));
      });
      Promise.resolve(open(authUrl(client, redirect, challenge, state))).catch(reject);
    });
    return await exchange(client, code, verifier, redirect, doFetch);
  } finally {
    server.close();
  }
}
