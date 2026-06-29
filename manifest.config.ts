import { defineManifest } from '@crxjs/vite-plugin'

// Linear's pre-signed upload host is on AWS S3 (uploads.linear.app proxies to it).
// We allow both the API host and the upload host so the service worker can PUT files.
export default defineManifest({
  manifest_version: 3,
  // Pins the extension ID to adhkgafjciednbjnlajnlpflejmeibnf so the OAuth
  // redirect URL (https://<id>.chromiumapp.org/) is stable and known before
  // loading. This is the PUBLIC half of the keypair in key.pem (gitignored).
  key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqW1bkKFBU/0zgak2j6iUTBWhciSVmxJMoUlzvprC7wk1SFG0MvsB+BoUIUoJEP0rOeUMbpnox836JhtY3aLnuXWuE4pY0mYsax+U8sw3HQEFedeRg3zipFj8alcOg9jM3xyZ4QZVLwU/bWIEAc4qmXsOGwdmsQoRp99/pOZe21AAgV3K2wCsuRtwsIK+PhccijY1VvTIfgbrcSk6KCDePM09EBsEak8EuHbduYIJcmjefgEjO49T/1bqVv8k1O4MaVPOgbjjhsabZmccmBnnCkG3HfpcUjTllSgx3j+urzlPz3PO++rkPDh02p3j0jVxxCqNFiuaMB9CHneE9gpgpwIDAQAB',
  name: 'Linear Quick-Add',
  version: '0.1.0',
  description:
    'Capture a page (full-page or region), annotate it, and file it as a Linear issue.',
  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
  action: {
    default_popup: 'src/popup/popup.html',
    default_title: 'Linear Quick-Add',
    default_icon: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
  },
  commands: {
    'capture-fullpage': {
      suggested_key: { default: 'Ctrl+Shift+Y', mac: 'Command+Shift+Y' },
      description: 'Capture full page for a Linear issue',
    },
    'capture-region': {
      suggested_key: { default: 'Ctrl+Shift+U', mac: 'Command+Shift+U' },
      description: 'Capture a region for a Linear issue',
    },
    'capture-note': {
      suggested_key: { default: 'Ctrl+Shift+L', mac: 'Command+Shift+L' },
      description: 'File a Linear issue without a screenshot',
    },
  },
  background: {
    service_worker: 'src/background.ts',
    type: 'module',
  },
  permissions: [
    'activeTab',
    'scripting',
    'storage',
    'identity',
    'tabs',
    'notifications',
  ],
  host_permissions: [
    'https://api.linear.app/*',
    'https://linear.app/*',
    // Linear's pre-signed upload URLs point at Google Cloud Storage. Host
    // permission here lets the service worker PUT the file without CORS (the
    // signed URL returns no Access-Control-Allow-Origin header).
    'https://storage.googleapis.com/*',
    // Kept in case some accounts get S3-backed upload URLs.
    'https://*.amazonaws.com/*',
  ],
  // Editor page is loaded from the extension origin in its own popup window.
  web_accessible_resources: [
    {
      resources: ['src/editor/editor.html', 'assets/*'],
      matches: ['<all_urls>'],
    },
  ],
})
