export interface AccountConfig {
  email: string;
}

export interface Config {
  oauthKeysFile: string;
  tokensDir: string;
  defaultAccount: string;
  accounts: Record<string, AccountConfig>;
}

export interface OAuthKeys {
  installed: {
    client_id: string;
    client_secret: string;
    redirect_uris: string[];
  };
}

export interface StoredTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expiry_date: number;
}
