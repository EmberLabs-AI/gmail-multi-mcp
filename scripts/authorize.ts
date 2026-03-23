#!/usr/bin/env npx tsx
/**
 * Authorize a Gmail account for the multi-account MCP server.
 * Usage: npx tsx scripts/authorize.ts <account-alias>
 *        npx tsx scripts/authorize.ts all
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

const arg = process.argv[2];
const config = loadConfig();

if (!arg) {
  console.log("Usage: npx tsx scripts/authorize.ts <account-alias>");
  console.log("       npx tsx scripts/authorize.ts all\n");
  console.log("Available accounts:");
  for (const [name, acc] of Object.entries(config.accounts)) {
    console.log(`  ${name} — ${acc.email}`);
  }
  process.exit(1);
}

const aliases =
  arg === "all" ? Object.keys(config.accounts) : [arg];

for (const alias of aliases) {
  if (!config.accounts[alias]) {
    console.error(`Unknown account alias: "${alias}"`);
    console.error(`Available: ${Object.keys(config.accounts).join(", ")}`);
    process.exit(1);
  }
}

const PORT = 3847;

async function authorizeAccount(alias: string): Promise<void> {
  console.log(`\n━━━ Authorizing: ${alias} (${config.accounts[alias].email}) ━━━\n`);

  const authUrl = getAuthUrl(alias);

  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url || "", `http://localhost:${PORT}`);
        const code = url.searchParams.get("code");

        if (!code) {
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end("<h2>No authorization code received.</h2><p>Please try again.</p>");
          return;
        }

        await exchangeCode(alias, code);

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          `<h2>✅ ${alias} (${config.accounts[alias].email}) authorized!</h2>` +
          `<p>You can close this tab.</p>`
        );

        console.log(`✅ ${alias} authorized successfully!`);
        console.log(`   Token saved to ~/.config/gmail-mcp/tokens/${alias}.json`);

        server.close();
        resolve();
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        res.writeHead(500, { "Content-Type": "text/html" });
        res.end(`<h2>❌ Authorization failed</h2><p>${msg}</p>`);
        server.close();
        reject(new Error(msg));
      }
    });

    server.listen(PORT, () => {
      console.log("Open this URL in your browser:\n");
      console.log(authUrl);
      console.log(`\nWaiting for OAuth redirect on port ${PORT}...`);
    });
  });
}

// Process accounts sequentially
for (const alias of aliases) {
  try {
    await authorizeAccount(alias);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`\n❌ Failed to authorize ${alias}: ${msg}`);
    if (aliases.length > 1) {
      console.log("Continuing with next account...\n");
    }
  }
}

console.log("\n━━━ Done! ━━━");
process.exit(0);
