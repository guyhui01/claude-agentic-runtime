/**
 * Wiring for the WF-009 "IT/AI Recruitment" spine run (§2.4-B.4) — assembles the real
 * manifest (`WF_009_RECRUTEMENT_MANIFEST`) into `SpineStep[]` via `loadSpine`, then runs
 * it with `runSpine` wired to the `query()` runner.
 *
 * Strictly modeled on `run-wf-004.ts` (same injection contract, same guards): the
 * orchestrator does not change, this module assembles manifest + registry + agent
 * resolver + runner.
 *
 * Injection:
 *   - `resolveAgent`: prod = `toAgentDefinition(asset, catalogRoot)` (real prose,
 *     ADR-0001 read-only); tests = injected stub.
 *   - `runnerDeps`  : passed to `createQueryRunner` (caps, env, injectable `query`
 *     → hermetic test with no network or billed call).
 *
 * ⚠️ Real LIVE run: only with the SDK's `query()` + a real sidecar + OAuth
 * subscription (never `ANTHROPIC_API_KEY`, a runner guard) — on explicit approval
 * + an observed run. The workflow's recommended model is `claude-sonnet-5-6`
 * (operational HR deliverables); route it via `model`.
 */

import type { Sidecar } from "../sidecar/types.js";
import type { SpineStep, SpineResult } from "../orchestrator/types.js";
import { loadSpine, type AgentResolver } from "../manifest/load-manifest.js";
import { runSpine, type StepProgressHook } from "../orchestrator/run-spine.js";
import { toAgentDefinition } from "../sdk/to-agent-definition.js";
import { createQueryRunner, type QueryRunnerDeps } from "../sdk/query-runner.js";
import {
  WF_009_RECRUTEMENT_MANIFEST,
  buildWf009RecrutementRegistry,
  candidatePoolSchema,
} from "./wf-009-recrutement.js";

/** Call configuration error (insufficient parameters). */
export class Wf009ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Wf009ConfigError";
  }
}

export interface RunWf009Options {
  /** Pinned catalog sidecar (real in prod, interim in tests). */
  sidecar: Sidecar;
  /** Recruitment context = the spine's initial input. */
  initialInput?: unknown;
  /**
   * Catalog root used to read the agents' prose (`toAgentDefinition`).
   * Required unless `resolveAgent` is provided.
   */
  catalogRoot?: string;
  /** Injected agent resolver (tests); otherwise derived from `catalogRoot`. */
  resolveAgent?: AgentResolver;
  /** `query()` runner dependencies (caps/env/injectable query). */
  runnerDeps?: QueryRunnerDeps;
  /** Per-step observability hook (progress of a long live run). */
  onStep?: StepProgressHook;
  /**
   * Model override applied to EVERY step agent (SDK alias like "fable"/"opus",
   * or a full model id like "claude-sonnet-5-6"). Only used when the resolver is
   * derived from `catalogRoot`; an injected `resolveAgent` owns its definitions
   * entirely. Rationale: route live runs to the workflow's recommended model.
   */
  model?: string;
}

/**
 * Assembles the WF-009 backbone into `SpineStep[]` (real manifest + criteria
 * registry + resolver). Fail-closed via `loadSpine` (sidecar/registry cross-checks).
 */
export function assembleWf009Spine(
  sidecar: Sidecar,
  resolveAgent: AgentResolver,
): SpineStep[] {
  return loadSpine(
    WF_009_RECRUTEMENT_MANIFEST,
    sidecar,
    buildWf009RecrutementRegistry(),
    resolveAgent,
  );
}

/**
 * Runs the WF-009 spine end to end: assembly then `runSpine` wired to the
 * `query()` runner. Returns the `SpineResult`, or throws on insufficient config /
 * an uncaught runner error (fail-closed).
 */
export async function runWf009(opts: RunWf009Options): Promise<SpineResult> {
  let resolveAgent: AgentResolver;
  if (opts.resolveAgent) {
    resolveAgent = opts.resolveAgent;
  } else {
    const root = opts.catalogRoot;
    if (root === undefined) {
      throw new Wf009ConfigError(
        "runWf009: provide `catalogRoot` (resolution via toAgentDefinition) or `resolveAgent`.",
      );
    }
    const overrides = opts.model === undefined ? {} : { model: opts.model };
    resolveAgent = (asset) => toAgentDefinition(asset, root, overrides);
  }

  assertSeedCarriesCandidatePool(opts.initialInput);

  const steps = assembleWf009Spine(opts.sidecar, resolveAgent);
  const runner = createQueryRunner(opts.runnerDeps);
  return runSpine(steps, runner, opts.initialInput ?? {}, opts.onStep);
}

/**
 * Seed precondition: the recruitment context must carry the sourced candidate pool
 * (at least the pool schema's `minItems` entries) BEFORE any agent runs.
 *
 * Why here and not in the spine: the handoff contract only checks the pool's SHAPE in
 * STEP-01's output, never where it came from. Measured offline (2026-11-24): a seed with
 * no pool, followed by a STEP-01 output carrying five fabricated but plausible profiles,
 * passes every gate and handoff — the spine has no rule comparing the output pool to the
 * seed. Refusing a seed without CVs closes that path with no orchestrator change and no
 * model call: a recruitment run with no candidates never starts, so it never completes.
 */
function assertSeedCarriesCandidatePool(seed: unknown): void {
  const min = candidatePoolSchema["minItems"] as number;
  const pool =
    typeof seed === "object" && seed !== null
      ? (seed as Record<string, unknown>)["candidatePool"]
      : undefined;
  const size = Array.isArray(pool) ? pool.length : 0;
  if (size < min) {
    throw new Wf009ConfigError(
      `runWf009: the seed must carry a \`candidatePool\` of at least ${min} profiles (got ${size}); ` +
        "a recruitment run with no CVs is refused before any agent runs.",
    );
  }
}
