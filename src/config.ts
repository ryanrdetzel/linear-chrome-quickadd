// OAuth client configuration.
//
// LINEAR_CLIENT_ID ships as a placeholder. To set yours WITHOUT committing it,
// copy the example to a gitignored local file and fill it in:
//
//     cp src/config.local.example.ts src/config.local.ts
//
// Anything exported there overrides the defaults below. (You can also just edit
// the placeholder here if you don't mind committing it.)
//
// The extension ID is pinned via the `key` field in manifest.config.ts, so the
// redirect URL is fixed and known BEFORE you load anything:
//
//     https://adhkgafjciednbjnlajnlpflejmeibnf.chromiumapp.org/
//
// Setup:
// 1. Create an OAuth application at https://linear.app/settings/api/applications
// 2. Set the Callback URL to the redirect URL above. Enable PKCE / public client.
// 3. Put the Client ID in config.local.ts (or replace the placeholder below).
//
// PKCE is used, so NO client secret is stored in the extension.

const defaults = {
  LINEAR_CLIENT_ID: "__REPLACE_ME__",
};

// Optional local override, gitignored. import.meta.glob resolves to `{}` when
// the file is absent, so a fresh clone still typechecks and builds.
const localOverride = Object.values(
  import.meta.glob<{ default?: Partial<typeof defaults> }>("./config.local.ts", {
    eager: true,
  }),
)[0]?.default;

export const LINEAR_CLIENT_ID =
  localOverride?.LINEAR_CLIENT_ID ?? defaults.LINEAR_CLIENT_ID;

// Comma-separated Linear OAuth scopes. `read` lists teams/projects; `write`
// creates issues and uploads files.
export const LINEAR_SCOPES = "read,write";

export const LINEAR_AUTHORIZE_URL = "https://linear.app/oauth/authorize";
export const LINEAR_TOKEN_URL = "https://api.linear.app/oauth/token";
export const LINEAR_REVOKE_URL = "https://api.linear.app/oauth/revoke";
export const LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";
