#!/usr/bin/env npx tsx
/**
 * Authorize a Gmail account for the multi-account MCP server.
 * Usage: npx tsx scripts/authorize.ts <account-alias>
 * Example: npx tsx scripts/authorize.ts emberlabs
 */
import { createServer } from "http";
import { URL } from "url";

// Set config path before importing
const configPath = process.env.GMAIL_MCP_CONFIG ||
  `${process.env.HOME}/.config/gmail-mcp/config.json`;
process.env.GMAIL_MCP_CONFIG = configPath;

const { loadConfig } = await import("../src/config.js");
const { getAuthUrl, exchangeCode } = await import("../src/auth.js");

const alias = process.argv[2];

if (!alias) {
  const config = loadConfig();
  console.log("Usage: npx tsx scripts/authorize.ts <account-alias>\n");
  console.log("Available accounts:");
  for (const [name, acc] of Object.entries(config.accounts)) {
    console.log(`  ${name} — ${acc.email}`);
  }
  process.exit(1);
}

// Validate the alias exists in config
const config = loadConfig();
if (!config.accounts[alias]) {
  console.error(`Unknown account alias: "${alias}"`);
  console.error(`Available: ${Object.keys(config.accounts).join(", ")}`);
  process.exit(1);
}

console.log(`\nAuthorizing: ${alias} (${config.accounts[alias].email})\n`);

// Start a temporary local server to catch the OAuth redirect
const PORT = 3847;

const authUrl = getAuthUrl(alias).replace(
  "redirect_uri=http%3A%2F%2Flocalhost",
  `redirect_uri=http%3A%2F%2Flocalhost%3A${PORT}`
);

// We need to temporarily override redirect URI for local server
// Actually, let's use a simpler approach — manual code paste

console.log("1. Open this URL in your browser:\n");
console.log(getAuthUrl(alias));
console.log("\n2. Authorize the app with your Google account.");
console.log("3. You'll be redirected to a page (it may show an error — that's OK).");
console.log("4. Copy the 'code' parameter from the URL bar.");
console.log("   It looks like: 4/0A... (everything after code= and before &scope=)\n");

// Use readline to get the code
const readline = await import("readline");
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const code = await new Promise<string>((resolve) => {
  rl.question("Paste the authorization code here: ", (answer) => {
    resolve(answer.trim());
    rl.close();
  });
});

if (!code) {
  console.error("No code provided. Aborting.");
  process.exit(1);
}

try {
  await exchangeCode(alias, code);
  console.log(`\n✅ Account "${alias}" (${config.accounts[alias].email}) authorized successfully!`);
  console.log(`Token saved to ~/.config/gmail-mcp/tokens/${alias}.json`);
} catch (error: unknown) {
  const msg = error instanceof Error ? error.message : String(error);
  console.error(`\n❌ Authorization failed: ${msg}`);
  process.exit(1);
}
