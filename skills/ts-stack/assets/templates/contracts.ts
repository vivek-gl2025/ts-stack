/**
 * Rattle-TS Contract Runtime (zero dependencies).
 *
 * Mirrors Rattle's compile-time verification semantics in TypeScript:
 * - `Brand<T, Tag>` represents a proof witness (e.g. a validated precondition).
 * - `Result<T, E>` mirrors Lean 4 `Except E T`.
 * - `Option<T>` mirrors Lean 4 `Option T`.
 * - `contract(...)` enforces `requires` / `ensures` during dev and test, and
 *   dead-code eliminates them when `Bun.build` defines `__RATTLE_CONTRACTS__`
 *   to `"false"` AFTER `rattle_verify.ts` confirms the Lean 4 proofs pass.
 * - `loopWithInvariant(...)` enforces loop `invariant` and strictly decreasing
 *   non-negative `decreases` termination metrics.
 *
 * NOTE: `unsafeMintBrand` is banned inside `src/core/` by `rattle_verify.ts`.
 * Call it ONLY inside `src/schemas/` after a Zod 4 boundary check succeeds.
 */

declare const __RATTLE_CONTRACTS__: boolean | undefined;

export const contractsEnabled = (): boolean =>
  typeof __RATTLE_CONTRACTS__ === "boolean" ? __RATTLE_CONTRACTS__ : true;

export declare const RATTLE_BRAND: unique symbol;

export type Brand<T, Tag extends string> = T & {
  readonly [RATTLE_BRAND]: Tag;
};

/**
 * Mint a branded proof witness.
 * FORBIDDEN in `src/core/`. Allowed ONLY inside `src/schemas/` after Zod 4 validation.
 */
export function unsafeMintBrand<T, Tag extends string>(value: T): Brand<T, Tag> {
  return value as Brand<T, Tag>;
}

export type NonNegInt = Brand<number, "Requires:NonNegInt">;
export type PosInt = Brand<number, "Requires:PosInt">;

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
export const err = <E>(error: E): Err<E> => ({ ok: false, error });

export function mapResult<T, U, E>(
  result: Result<T, E>,
  fn: (value: T) => U,
): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result;
}

export function andThen<T, U, E>(
  result: Result<T, E>,
  fn: (value: T) => Result<U, E>,
): Result<U, E> {
  return result.ok ? fn(result.value) : result;
}

export type Some<T> = { readonly some: true; readonly value: T };
export type None = { readonly some: false };
export type Option<T> = Some<T> | None;

export const some = <T>(value: T): Some<T> => ({ some: true, value });
export const none: None = { some: false };

export function safeAt<T>(items: readonly T[], index: number): Option<T> {
  if (!Number.isInteger(index) || index < 0 || index >= items.length) {
    return none;
  }
  const value = items[index];
  return value === undefined ? none : some(value);
}

export class RattleContractError extends Error {
  readonly contractName: string;
  readonly leanTheorem: string;
  readonly kind: "requires" | "ensures" | "invariant" | "decreases";

  constructor(
    kind: "requires" | "ensures" | "invariant" | "decreases",
    contractName: string,
    leanTheorem: string,
    detail?: string,
  ) {
    const suffix = detail ? `: ${detail}` : "";
    super(
      `[Rattle ${kind}] ${contractName} (Lean: ${leanTheorem}) violated${suffix}`,
    );
    this.name = "RattleContractError";
    this.contractName = contractName;
    this.leanTheorem = leanTheorem;
    this.kind = kind;
  }
}

export interface ContractSpec<Args extends readonly unknown[], Out> {
  readonly name: string;
  readonly leanTheorem: string;
  readonly requires?: (...args: Args) => boolean;
  readonly ensures?: (result: Out, ...args: Args) => boolean;
  readonly fn: (...args: Args) => Out;
}

/**
 * Wraps a pure total core function with Rattle `requires` / `ensures` checks.
 * When `CONTRACTS_ENABLED` is statically `false` in verified production builds,
 * this returns `spec.fn` directly with zero runtime contract overhead.
 */
export function contract<Args extends readonly unknown[], Out>(
  spec: ContractSpec<Args, Out>,
): (...args: Args) => Out {
  if (typeof __RATTLE_CONTRACTS__ === "boolean" && !__RATTLE_CONTRACTS__) {
    return spec.fn;
  }
  return (...args: Args): Out => {
    if (spec.requires !== undefined && !spec.requires(...args)) {
      throw new RattleContractError("requires", spec.name, spec.leanTheorem);
    }
    const result = spec.fn(...args);
    if (spec.ensures !== undefined && !spec.ensures(result, ...args)) {
      throw new RattleContractError("ensures", spec.name, spec.leanTheorem);
    }
    return result;
  };
}

export interface LoopSpec<S> {
  readonly name: string;
  readonly leanTheorem?: string;
  readonly init: S;
  readonly cond: (state: S) => boolean;
  readonly invariant: (state: S) => boolean;
  readonly decreases: (state: S) => number;
  readonly step: (state: S) => S;
}

/**
 * Total loop combinator with Rattle `invariant` and `decreases` obligations.
 * Replaces unbounded imperative `while` loops in `src/core/`.
 */
export function loopWithInvariant<S>(spec: LoopSpec<S>): S {
  const theorem = spec.leanTheorem ?? "termination_by";
  let state = spec.init;
  let prevMeasure = 0;

  if (typeof __RATTLE_CONTRACTS__ !== "boolean" || __RATTLE_CONTRACTS__) {
    if (!spec.invariant(state)) {
      throw new RattleContractError(
        "invariant",
        spec.name,
        theorem,
        "failed on initial state",
      );
    }
    prevMeasure = spec.decreases(state);
    if (!Number.isInteger(prevMeasure) || prevMeasure < 0) {
      throw new RattleContractError(
        "decreases",
        spec.name,
        theorem,
        `initial measure must be a non-negative integer, got ${prevMeasure}`,
      );
    }
  }

  while (spec.cond(state)) {
    state = spec.step(state);

    if (typeof __RATTLE_CONTRACTS__ !== "boolean" || __RATTLE_CONTRACTS__) {
      const nextMeasure = spec.decreases(state);
      if (
        !Number.isInteger(nextMeasure) ||
        nextMeasure < 0 ||
        nextMeasure >= prevMeasure
      ) {
        throw new RattleContractError(
          "decreases",
          spec.name,
          theorem,
          `measure did not strictly decrease (${prevMeasure} -> ${nextMeasure})`,
        );
      }
      prevMeasure = nextMeasure;

      if (!spec.invariant(state)) {
        throw new RattleContractError(
          "invariant",
          spec.name,
          theorem,
          "failed after loop step",
        );
      }
    }
  }

  return state;
}

export function assertNever(value: never, context = "unreachable case"): never {
  throw new Error(`[Rattle Exhaustiveness] ${context}: ${String(value)}`);
}
