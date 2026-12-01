export interface EmptyListState {
  query: string;
  indexing: boolean;
  folderName: string | null;
}

export interface EmptyListDescription {
  text: string;
  offerAllFolders: boolean;
}

export function describeEmptyList({
  query,
  indexing,
  folderName,
}: EmptyListState): EmptyListDescription {
  if (query.trim() !== '') {
    return folderName === null
      ? { text: 'No messages match this search.', offerAllFolders: false }
      : {
          text: `No messages match this search in ${folderName}.`,
          offerAllFolders: true,
        };
  }
  return {
    text: indexing
      ? 'Messages appear here as they are indexed.'
      : 'This folder is empty.',
    offerAllFolders: false,
  };
}
