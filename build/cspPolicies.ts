export type BuildFlavor = 'hosted' | 'single';

// srcdoc message frames inherit this policy; each frame's own CSP meta narrows it per message.
export const CSP_POLICIES: Record<BuildFlavor, string> = {
  hosted:
    "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data: blob: http: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'",
  single:
    "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; connect-src data:; img-src data: blob: http: https:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'",
};
