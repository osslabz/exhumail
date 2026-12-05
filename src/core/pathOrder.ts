/** UTF-16 code unit order of `path`, the order every list of archive paths uses. */
export const byPath = (a: { path: string }, b: { path: string }): number =>
  a.path < b.path ? -1 : +(a.path > b.path);
