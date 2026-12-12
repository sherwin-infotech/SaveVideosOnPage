/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAX_BUFFER_BYTES?: string;
  readonly VITE_ALLOW_HTTP_HOSTS?: string;
  readonly VITE_TEMP_ASSET_TTL_MS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
