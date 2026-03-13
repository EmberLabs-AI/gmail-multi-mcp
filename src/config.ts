import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import type { Config, OAuthKeys } from "./types.js";

const DEFAULT_CONFIG_PATH = resolve(
  process.env.HOME || "~",
  ".config/gmail-mcp/config.json"
);

let _config: Config | null = null;
let _oauthKeys: OAuthKeys | null = null;
let _configDir: string = "";

export function loadConfig(): Config {
  if (_config) return _config;

  const configPath = process.env.GMAIL_MCP_CONFIG || DEFAULT_CONFIG_PATH;
  const raw = readFileSync(configPath, "utf-8");
  _config = JSON.parse(raw) as Config;
  _configDir = dirname(configPath);

  return _config;
}

export function getConfigDir(): string {
  if (!_configDir) loadConfig();
  return _configDir;
}

export function getOAuthKeys(): OAuthKeys {
  if (_oauthKeys) return _oauthKeys;

  const config = loadConfig();
  const keysPath = resolve(getConfigDir(), config.oauthKeysFile);
  const raw = readFileSync(keysPath, "utf-8");
  _oauthKeys = JSON.parse(raw) as OAuthKeys;

  return _oauthKeys;
}

export function resolveAccount(alias?: string): { alias: string; email: string } {
  const config = loadConfig();
  const name = alias || config.defaultAccount;

  if (!config.accounts[name]) {
    throw new Error(
      `Unknown account "${name}". Available: ${Object.keys(config.accounts).join(", ")}`
    );
  }

  return { alias: name, email: config.accounts[name].email };
}

export function getTokensDir(): string {
  const config = loadConfig();
  return resolve(getConfigDir(), config.tokensDir);
}
