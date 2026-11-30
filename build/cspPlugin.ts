import type { Plugin } from 'vite';
import { CSP_POLICIES, type BuildFlavor } from './cspPolicies.ts';

export function cspPlugin(flavor: BuildFlavor): Plugin {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP_POLICIES[flavor]}" />`;
  return {
    name: 'exhumail-csp',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('<head>', `<head>\n    ${meta}`),
    },
  };
}
