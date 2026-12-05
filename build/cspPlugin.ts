import type { Plugin } from 'vite';
import type { BuildFlavor } from '../src/buildFlavor.ts';
import { CSP_POLICIES } from './cspPolicies.ts';

export function cspPlugin(flavor: BuildFlavor): Plugin {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP_POLICIES[flavor]}" />`;
  return {
    name: 'exhumail-csp',
    // Vite's dev client injects <style> elements, which style-src 'self' blocks.
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('<head>', `<head>\n    ${meta}`),
    },
  };
}
