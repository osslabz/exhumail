import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errors } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  indexFailure,
  openFailure,
  oracleFailure,
  uploadFailure,
} from '../../../tests/acceptance/appOutcome';

describe('openFailure', () => {
  it('passes an opened archive', () => {
    expect(openFailure('archive-name')).toBeUndefined();
  });

  it('names a folder without an archive and a notice by their class only', () => {
    expect(openFailure('no-archive-result')).toBe(
      'The app found no archive in the folder.',
    );
    expect(openFailure('start-notice')).toBe(
      'The app showed a start notice instead of the archive.',
    );
  });
});

describe('indexFailure', () => {
  it('passes a complete index', () => {
    expect(indexFailure('index-status', 'Index complete.')).toBeUndefined();
  });

  it('names a canceled run and an error by their class only', () => {
    expect(indexFailure('index-status', 'Indexing canceled.')).toBe(
      'Indexing was canceled.',
    );
    expect(indexFailure('index-error', 'Indexing failed: Mail/Secret')).toBe(
      'Indexing stopped with an error.',
    );
  });
});

describe('oracleFailure', () => {
  it('names a file system error by its code only', async () => {
    const error: unknown = await stat(join(tmpdir(), 'Mail', 'Secret')).catch(
      (failure: unknown) => failure,
    );
    expect(String(error)).toContain('Secret');

    expect(oracleFailure(error)).toBe(
      'The oracle could not read the archive (ENOENT).',
    );
  });

  it('names any other error by its class only', () => {
    expect(oracleFailure(new TypeError('Mail/Secret'))).toBe(
      'The oracle could not read the archive (TypeError).',
    );
    expect(oracleFailure('Mail/Secret')).toBe(
      'The oracle could not read the archive (unknown error).',
    );
  });
});

describe('uploadFailure', () => {
  it('names a file system error by its code only', async () => {
    const error: unknown = await stat(join(tmpdir(), 'Mail', 'Secret')).catch(
      (failure: unknown) => failure,
    );
    expect(String(error)).toContain('Secret');

    expect(uploadFailure(error)).toBe(
      'Playwright could not hand the archive to the app (ENOENT).',
    );
  });

  it('names any other error by its class only', () => {
    expect(
      uploadFailure(new errors.TimeoutError('setInputFiles: Mail/Secret')),
    ).toBe('Playwright could not hand the archive to the app (TimeoutError).');
  });
});
