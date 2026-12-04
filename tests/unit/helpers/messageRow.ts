import type { MessageRow } from '../../../src/core/query/searchMessages.ts';

export const rowWith = (id: number): MessageRow => ({
  id,
  date: null,
  subject: `subject ${id}`,
  fromName: '',
  fromEmail: '',
  hasAttachment: false,
  isUnread: false,
  isFlagged: false,
  isDeleted: false,
  locationCount: 1,
});
