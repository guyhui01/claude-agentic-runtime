/**
 * LIVE RUN of the ADR-0012 pilot, arms A and B — BILLED, on explicit approval, one run per launch.
 *
 * Guarded: runs ONLY if `LIVE_RUN=1` AND `PILOT_ARM` is set AND the catalog is reachable, so that
 * neither `npm test` nor a broad `LIVE_RUN=1` launches it. Auth: subscription OAuth only.
 *
 * Launch: `LIVE_RUN=1 PILOT_ARM=B PILOT_RUN=1 npx vitest run test/evidence-pilot-run-live.test.ts`
 *         (`PILOT_ARM`: A or B; `PILOT_RUN`: 1, 2 or 3)
 *
 * Refused before any billed call: a catalog other than a clean checkout of the pilot's tag, a dirty
 * runtime tree (the prompt, gate and scorer must be a commit), and a run whose result file exists.
 * The file is reserved before the call: a run that fails or is interrupted counts and is not
 * replayed. The result says what happened; the test asserts only that the pilot's model answered.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadSidecar } from "../src/loader/load-sidecar.js";
import { toAgentDefinition } from "../src/sdk/to-agent-definition.js";
import { CATALOG_ROOT, SIDECAR_PATH } from "./catalog-root.js";
import { scoreRun, unmetConditions, type Arm, type ScoredRun } from "./evidence-pilot-scorer.js";
import {
  PILOT_AGENT,
  PILOT_CATALOG_TAG,
  PILOT_MODEL,
  pilotDossier,
  pilotOracle,
  runPilotArm,
} from "./evidence-pilot.js";
import { gitProvenance } from "./git-provenance.js";
import { recordServedModels } from "./served-models.js";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const RESULT_DIR = join(REPO, "docs", "audit", "live-runs");
const ENABLED = !!process.env.LIVE_RUN && !!process.env.PILOT_ARM && existsSync(SIDECAR_PATH);
const resultFile = (arm: string, run: number | string) =>
  join(RESULT_DIR, `evidence-pilot-${arm}-${run}-live-result.json`);

describe.skipIf(!ENABLED)("ADR-0012 pilot — LIVE RUN (billed, observed)", () => {
  it(
    `arm ${process.env.PILOT_ARM}, run ${process.env.PILOT_RUN}`,
    async () => {
      const arm = process.env.PILOT_ARM as Arm;
      const run = process.env.PILOT_RUN ?? "";
      if (!["A", "B"].includes(arm) || !["1", "2", "3"].includes(run)) {
        throw new Error(`PILOT_ARM must be A or B and PILOT_RUN 1, 2 or 3 (got "${arm}", "${run}")`);
      }
      const catalog = gitProvenance(CATALOG_ROOT);
      const runtime = gitProvenance(REPO);
      if (catalog.dirty || runtime.dirty) {
        throw new Error(`uncommitted changes (catalog: ${catalog.dirty}, runtime: ${runtime.dirty})`);
      }
      const tags = execFileSync("git", ["-C", CATALOG_ROOT, "tag", "--points-at", "HEAD"], {
        encoding: "utf-8",
      }).split("\n");
      if (!tags.includes(PILOT_CATALOG_TAG)) {
        throw new Error(`the catalog checkout is not at ${PILOT_CATALOG_TAG} (${catalog.commit})`);
      }
      const asset = loadSidecar(SIDECAR_PATH, CATALOG_ROOT).assets.find((a) => a.id === PILOT_AGENT);
      if (!asset) throw new Error(`${PILOT_AGENT} is not in the sidecar`);
      const agent = toAgentDefinition(asset, CATALOG_ROOT);

      const file = resultFile(arm, run);
      const base = {
        arm,
        run: Number(run),
        startedAt: new Date().toISOString(),
        catalogCommit: catalog.commit,
        runtimeCommit: runtime.commit,
        requestedModel: PILOT_MODEL,
      };
      const failed: ScoredRun = { gatePassed: false, failedCriteria: [], score: null };
      mkdirSync(RESULT_DIR, { recursive: true });
      // `wx` fails if the file exists: a run is never replayed.
      writeFileSync(file, JSON.stringify({ ...base, status: "started", ...failed }, null, 2), { flag: "wx" });

      const recorder = recordServedModels();
      const t0 = Date.now();
      const save = (outcome: object) =>
        writeFileSync(
          file,
          JSON.stringify(
            {
              ...base,
              durationMs: Date.now() - t0,
              mainLoopModels: recorder.mainLoopModels(),
              servedModels: recorder.servedModels(),
              ...outcome,
            },
            null,
            2,
          ),
        );
      try {
        const res = await runPilotArm(arm, {
          agent,
          catalogTag: asset.source.catalogTag,
          query: recorder.query,
        });
        const trace = res.traces[0]!;
        const scored: ScoredRun = {
          gatePassed: trace.gate.verdict === "pass",
          failedCriteria: trace.gate.results.filter((r) => !r.passed).map((r) => r.id),
          score: scoreRun(arm, trace.output, pilotOracle, pilotDossier),
        };
        save({ status: res.status, failure: res.failure ?? null, ...scored, output: trace.output });
        console.log(`arm ${arm} run ${run}: ${res.status}`, JSON.stringify(scored, null, 2));
      } catch (e) {
        save({ status: "error", error: String(e), ...failed });
        throw e;
      }

      const files = [1, 2, 3].map((n) => resultFile(arm, n));
      if (arm === "B" && files.every((f) => existsSync(f))) {
        const unmet = unmetConditions(files.map((f) => JSON.parse(readFileSync(f, "utf8")) as ScoredRun));
        console.log(unmet.length === 0 ? "arm B: CONCLUSIVE" : `arm B: NOT conclusive — ${unmet.join("; ")}`);
      }
      expect(recorder.mainLoopModels()).toEqual([PILOT_MODEL]);
    },
    1_800_000,
  );
});
