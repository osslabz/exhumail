// Error messages sometimes end with a full stop or another end mark and sometimes not.
export const endSentence = (text: string): string =>
  /[.!?]$/.test(text) ? text : `${text}.`;
