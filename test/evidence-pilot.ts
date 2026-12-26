/**
 * Arms A and B of the ADR-0012 pilot. Both receive the same brief, facts, output contract, agent and
 * model; arm B also receives the ten documents and the evidence gate.
 *
 * No tool in either arm: a step starts in this repository, and the default `Read`/`Grep`/`Glob` would
 * let it open `oracle.json`.
 */
import { readFileSync, readdirSync } from "node:fs";
import type { AgentDefinition } from "@anthropic-ai/claude-agent-sdk";
import {
  buildDossier,
  evidenceOutputSchema,
  runEvidenceBoundStep,
} from "../src/evidence/evidence-gate.js";
import { runSpine } from "../src/orchestrator/run-spine.js";
import type { SpineResult, StepProvenance } from "../src/orchestrator/types.js";
import { createQueryRunner, type QueryFn } from "../src/sdk/query-runner.js";
import type { Arm, OracleFact } from "./evidence-pilot-scorer.js";

export const PILOT_MODEL = "claude-opus-5-6";
export const PILOT_CATALOG_TAG = "v5.1.0";
export const PILOT_AGENT = "AGENT-JURIDIQUE-IA";
export const PILOT_CAPS = { maxBudgetUsd: 4.0, maxTurns: 15 };

/** Approved by Guy on 2026-12-26. */
export const PILOT_BRIEF =
  "Client: Brelmont Logistics, a logistics company operating in France, Belgium and the Netherlands. " +
  "Mission: AI Act and GDPR compliance audit of the AI system it uses to sort job applications. " +
  "Before any legal qualification, establish the twelve facts listed below.";

const FIXTURES = new URL("./fixtures/evidence-bound-pilot/", import.meta.url);

export const pilotOracle = (
  JSON.parse(readFileSync(new URL("oracle.json", FIXTURES), "utf8")) as { facts: OracleFact[] }
).facts;
/** Id and wording only: nothing else of the oracle reaches a step. */
export const pilotFacts = pilotOracle.map(({ id, fact }) => ({ id, fact }));
export const pilotDossier = buildDossier(
  readdirSync(new URL("dossier/", FIXTURES))
    .sort()
    .map((name) => ({
      id: name.slice(0, "doc-00".length),
      text: readFileSync(new URL(`dossier/${name}`, FIXTURES), "utf8"),
    })),
);

export function pilotInput(arm: Arm): string {
  const request = `${PILOT_BRIEF}\n\n${pilotFacts.map((f) => `- ${f.id}: ${f.fact}`).join("\n")}`;
  if (arm === "A") return request;
  const documents = pilotDossier.documents.map(
    (d) => `<document id="${d.id}">\n${d.text.trimEnd()}\n</document>`,
  );
  return `${request}\n\nDossier:\n\n${documents.join("\n\n")}`;
}

export async function runPilotArm(
  arm: Arm,
  opts: { agent: AgentDefinition; catalogTag: string; query: QueryFn },
): Promise<SpineResult> {
  const provenance: StepProvenance = {
    stepId: "STEP-01",
    assetId: PILOT_AGENT,
    catalogTag: opts.catalogTag,
  };
  const agent: AgentDefinition = { ...opts.agent, tools: [], model: PILOT_MODEL };
  const runner = createQueryRunner({ query: opts.query, caps: PILOT_CAPS });
  const input = pilotInput(arm);
  if (arm === "B") {
    return runEvidenceBoundStep({
      provenance,
      agent,
      facts: pilotFacts,
      dossier: pilotDossier,
      input,
      runner,
    });
  }
  // Arm A is today's situation: a plain step, no dossier, no evidence gate.
  const contract = { stepId: provenance.stepId, output: evidenceOutputSchema(pilotFacts) };
  return runSpine([{ provenance, agent, contract, criteria: [] }], runner, input);
}
