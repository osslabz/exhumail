import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { QueryAst } from '../../../../src/core/query/ast.ts';
import { printQuery } from '../../../../src/core/query/printQuery.ts';
import {
  astToForm,
  formFromQuery,
  formToAst,
  formToQuery,
} from '../../../../src/ui/search/queryForm.ts';
import { queryAstArbitrary } from '../../core/query/queryArbitraries.ts';

const runs = { numRuns: 1000, seed: 20261201 };

/** Clause order is not meaning, and a coarse date means its first day. */
function canonical(ast: QueryAst): string[] {
  return ast.clauses
    .map((clause) =>
      printQuery({
        clauses: [
          clause.map((term) =>
            term.atom.kind === 'date'
              ? {
                  ...term,
                  atom: {
                    ...term.atom,
                    month: term.atom.month ?? 1,
                    day: term.atom.day ?? 1,
                  },
                }
              : term,
          ),
        ],
      }),
    )
    .sort();
}

describe('queryForm properties', () => {
  it('keeps the meaning of any query', () => {
    fc.assert(
      fc.property(queryAstArbitrary, (ast) => {
        expect(canonical(formToAst(astToForm(ast)))).toEqual(canonical(ast));
      }),
      runs,
    );
  });

  it('is stable once normalised', () => {
    fc.assert(
      fc.property(queryAstArbitrary, (ast) => {
        const form = astToForm(ast);
        expect(formFromQuery(formToQuery(form))).toEqual(form);
      }),
      runs,
    );
  });
});
