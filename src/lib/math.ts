/**
 * Sandboxed math.js instance shared by formulas, graphs and LaTeX variables.
 * Per the math.js security guide: keep private references to evaluate/compile,
 * then disable functions that would let an expression re-enter the parser or
 * change the instance.
 */
import { all, create } from "mathjs";

const math = create(all);
export const evaluate = math.evaluate.bind(math);
export const compile = math.compile.bind(math);

const blocked = () => {
  throw new Error("function disabled in expressions");
};
math.import(
  {
    import: blocked,
    createUnit: blocked,
    evaluate: blocked,
    parse: blocked,
    simplify: blocked,
    derivative: blocked,
    resolve: blocked,
    reviver: blocked,
    compile: blocked,
  },
  { override: true },
);

/** Compile an expression once; returns a scope → number function, or an error. */
export function compileNumeric(expr: string): ((scope: Record<string, unknown>) => number) | { error: string } {
  try {
    const c = compile(expr);
    return (scope) => {
      const v = c.evaluate({ ...scope });
      return typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : NaN;
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
