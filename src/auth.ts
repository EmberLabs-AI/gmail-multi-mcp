import { google, type gmail_v1 } from "googleapis";
import type { OAuth2Client } from "google-auth-library";

import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve } from "path";
import { getOAuthKeys, getTokensDir } from "./config.js";
import type { StoredTokens } from "./types.js";

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
];

const clients: Map<string, gmail_v1.Gmail> = new Map();

function getTokenPath(alias: string): string {
  return resolve(getTokensDir(), `${alias}.json`);
}

export function isAccountAuthorized(alias: string): boolean {
  return existsSync(getTokenPath(alias));
}

function createOAuth2Client() {
  const keys = getOAuthKeys();
  return new google.auth.OAuth2(
    keys.installed.client_id,
    keys.installed.client_secret,
    keys.installed.redirect_uris[0] || "http://localhost"
  );
}

export function getAuthUrl(alias: string): string {
  const oauth2 = createOAuth2Client();
  return oauth2.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
    state: alias,
  });
}

export async function exchangeCode(
  alias: string,
  code: string
): Promise<void> {
  const oauth2 = createOAuth2Client();
  const { tokens } = await oauth2.getToken(code);

  const stored: StoredTokens = {
    access_token: tokens.access_token || "",
    refresh_token: tokens.refresh_token || "",
    token_type: tokens.token_type || "Bearer",
    expiry_date: tokens.expiry_date || 0,
  };

  writeFileSync(getTokenPath(alias), JSON.stringify(stored, null, 2));
}

export async function getGmailClient(alias: string): Promise<gmail_v1.Gmail> {
  if (clients.has(alias)) return clients.get(alias)!;

  const tokenPath = getTokenPath(alias);
  if (!existsSync(tokenPath)) {
    throw new Error(
      `Account "${alias}" not authorized. Run: npm run authorize -- ${alias}`
    );
  }

  const tokens: StoredTokens = JSON.parse(readFileSync(tokenPath, "utf-8"));
  const oauth2 = createOAuth2Client();
  oauth2.setCredentials(tokens);

  oauth2.on("tokens", (newTokens) => {
    const updated = { ...tokens, ...newTokens };
    writeFileSync(tokenPath, JSON.stringify(updated, null, 2));
  });

  const gmail = google.gmail({ version: "v1", auth: oauth2 });
  clients.set(alias, gmail);
  return gmail;
}
