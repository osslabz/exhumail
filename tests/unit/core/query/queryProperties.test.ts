import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { daysInMonth, type QueryAst } from '../../../../src/core/query/ast';
import { parseQuery } from '../../../../src/core/query/parseQuery';
import { printQuery } from '../../../../src/core/query/printQuery';
import { queryAstArbitrary, queryTextArbitrary } from './queryArbitraries';

// A fixed seed keeps CI deterministic; a counterexample reproduces on every run.
const runs = { numRuns: 500, seed: 20261130 };

const anyQueryText = fc.oneof(
  queryTextArbitrary,
  fc.string({ unit: 'binary', maxLength: 300 }),
);

function expectInvariants(ast: QueryAst): void {
  for (const clause of ast.clauses) {
    expect(clause.length).toBeGreaterThan(0);
    for (const { atom } of clause) {
      if (atom.kind === 'text' || atom.kind === 'substring') {
        expect(atom.value).not.toBe('');
        expect(atom.value).not.toContain('"');
      }
      if (atom.kind === 'date') {
        expect(atom.year).toBeGreaterThanOrEqual(1000);
        expect(atom.year).toBeLessThanOrEqual(9999);
        if (atom.month === undefined) {
          expect(atom.day).toBeUndefined();
        } else {
          expect(atom.month).toBeGreaterThanOrEqual(1);
          expect(atom.month).toBeLessThanOrEqual(12);
          if (atom.day !== undefined) {
            expect(atom.day).toBeGreaterThanOrEqual(1);
            expect(atom.day).toBeLessThanOrEqual(
              daysInMonth(atom.year, atom.month),
            );
          }
        }
      }
    }
  }
}

describe('query properties', () => {
  it('parseQuery never throws', () => {
    fc.assert(
      fc.property(anyQueryText, (text) => {
        parseQuery(text);
      }),
      runs,
    );
  });

  it('printed ASTs parse back unchanged', () => {
    fc.assert(
      fc.property(queryAstArbitrary, (ast) => {
        const parsed = parseQuery(printQuery(ast));
        expect(parsed.ast).toEqual(ast);
        // Balanced parentheses print bare, so their note is the one warning a printed query keeps.
        expect(
          parsed.warnings.filter(({ kind }) => kind !== 'balanced-parentheses'),
        ).toEqual([]);
      }),
      runs,
    );
  });

  it('parsing is stable through print', () => {
    fc.assert(
      fc.property(anyQueryText, (text) => {
        const { ast } = parseQuery(text);
        expect(parseQuery(printQuery(ast)).ast).toEqual(ast);
      }),
      runs,
    );
  });

  it('parser output satisfies the AST invariants', () => {
    fc.assert(
      fc.property(anyQueryText, (text) => {
        expectInvariants(parseQuery(text).ast);
      }),
      runs,
    );
  });
});
