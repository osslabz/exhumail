// A worker error arrives as Comlink rebuilds it: a plain Error that keeps its name and message.
export const REFUSAL = Object.assign(new Error('Another archive is open'), {
  name: 'OtherArchiveOpenError',
});
