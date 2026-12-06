import {
  sanitizeMessageHtml,
  type SanitizedHtml,
  type SanitizeOptions,
} from '../../../src/ui/reader/sanitizeMessageHtml';

export interface BrowserSanitizer {
  sanitize(
    html: string,
    options: {
      allowRemoteImages: boolean;
      highlightTerms?: string[];
    },
  ): SanitizedHtml;
}

declare global {
  interface Window {
    exhumailSanitizer?: BrowserSanitizer;
  }
}

window.exhumailSanitizer = {
  sanitize: (html, { allowRemoteImages, highlightTerms = [] }) => {
    const options: SanitizeOptions = {
      allowRemoteImages,
      cidImages: new Map(),
      highlightTerms,
    };
    return sanitizeMessageHtml(html, options);
  },
};
