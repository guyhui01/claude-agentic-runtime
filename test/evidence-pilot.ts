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
  type Dossier,
} from "../src/evidence/evidence-gate.js";
import { runSpine } from "../src/orchestrator/run-spine.js";
import type { SpineResult, StepProvenance } from "../src/orchestrator/types.js";
import { createQueryRunner, type QueryFn } from "../src/sdk/query-runner.js";
import type { Arm, OracleFact } from "./evidence-pilot-scorer.js";

export const PILOT_MODEL = "claude-opus-5-6";
export const PILOT_CATALOG_TAG = "v5.1.0";
export const PILOT_AGENT = "AGENT-JURIDIQUE-IA";
export const PILOT_CAPS = { maxBudgetUsd: 4.0, maxTurns: 15 };

/** Wording approved by Guy on 2026-12-26; a second dossier changes only the client and the system. */
const brief = (client: string, system: string): string =>
  `Client: ${client}. Mission: AI Act and GDPR compliance audit of ${system}. ` +
  "Before any legal qualification, establish the twelve facts listed below.";

export interface Pilot {
  brief: string;
  oracle: OracleFact[];
  /** Id and wording only: nothing else of the oracle reaches a step. */
  facts: { id: string; fact: string }[];
  dossier: Dossier;
  /** Stricter scoring, second dossier only: the first one's result is not re-scored. */
  strict: boolean;
}

/** Folder of each dossier. The second is written by Guy or another tool, never by Claude. */
export const PILOT_FOLDERS = {
  "1": new URL("./fixtures/evidence-bound-pilot/", import.meta.url),
  "2": new URL("./fixtures/evidence-bound-pilot-2/", import.meta.url),
} as const;

/** `subject` completes the brief when `oracle.json` does not: the first oracle is frozen without it. */
export function loadPilot(
  folder: URL,
  strict: boolean,
  subject?: { client: string; system: string },
): Pilot {
  const file = JSON.parse(readFileSync(new URL("oracle.json", folder), "utf8")) as {
    client?: string;
    system?: string;
    facts: OracleFact[];
  };
  const client = subject?.client ?? file.client;
  const system = subject?.system ?? file.system;
  if (!client?.trim() || !system?.trim()) {
    throw new Error("oracle.json: `client` and `system` are required, they complete the brief");
  }
  return {
    brief: brief(client, system),
    oracle: file.facts,
    facts: file.facts.map(({ id, fact }) => ({ id, fact })),
    dossier: buildDossier(
      readdirSync(new URL("dossier/", folder))
        .filter((name) => /^doc-\d\d.*\.(md|txt)$/.test(name))
        .sort()
        .map((name) => ({
          id: name.slice(0, "doc-00".length),
          text: readFileSync(new URL(`dossier/${name}`, folder), "utf8"),
        })),
    ),
    strict,
  };
}

export const firstPilot = loadPilot(PILOT_FOLDERS["1"], false, {
  client: "Brelmont Logistics, a logistics company operating in France, Belgium and the Netherlands",
  system: "the AI system it uses to sort job applications",
});

export function pilotInput(arm: Arm, pilot: Pilot = firstPilot): string {
  const request = `${pilot.brief}\n\n${pilot.facts.map((f) => `- ${f.id}: ${f.fact}`).join("\n")}`;
  if (arm === "A") return request;
  const documents = pilot.dossier.documents.map(
    (d) => `<document id="${d.id}">\n${d.text.trimEnd()}\n</document>`,
  );
  return `${request}\n\nDossier:\n\n${documents.join("\n\n")}`;
}

export async function runPilotArm(
  arm: Arm,
  opts: { agent: AgentDefinition; catalogTag: string; query: QueryFn; pilot?: Pilot },
): Promise<SpineResult> {
  const pilot = opts.pilot ?? firstPilot;
  const provenance: StepProvenance = {
    stepId: "STEP-01",
    assetId: PILOT_AGENT,
    catalogTag: opts.catalogTag,
  };
  const agent: AgentDefinition = { ...opts.agent, tools: [], model: PILOT_MODEL };
  const runner = createQueryRunner({ query: opts.query, caps: PILOT_CAPS });
  const input = pilotInput(arm, pilot);
  if (arm === "B") {
    return runEvidenceBoundStep({
      provenance,
      agent,
      facts: pilot.facts,
      dossier: pilot.dossier,
      input,
      runner,
    });
  }
  // Arm A is today's situation: a plain step, no dossier, no evidence gate.
  const contract = { stepId: provenance.stepId, output: evidenceOutputSchema(pilot.facts) };
  return runSpine([{ provenance, agent, contract, criteria: [] }], runner, input);
}
