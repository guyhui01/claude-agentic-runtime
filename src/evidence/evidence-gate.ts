/**
 * Evidence gate (ADR-0012): an evidence-bound step answers a closed list
 * of facts from a dossier, and each fact is quoted from it, contradictory, or absent.
 *
 * Deterministic: text search only, no model judges another (ADR-0011 §1). The criteria
 * are built with the dossier in hand, so `Criterion`, the eval gate and `runSpine` are
 * unchanged. One criterion per rule, so a report names the rule that was broken.
 *
 * What it does NOT prove: that a quote supports the value given with it.
 */

import { createHash } from "node:crypto";
import type { Criterion } from "../eval/types.js";
import type { JsonSchema } from "../handoff/types.js";
import type {
  SpineResult,
  SpineStep,
  StepRunner,
} from "../orchestrator/types.js";
import { runSpine } from "../orchestrator/run-spine.js";
import {
  arrOf,
  asRecord,
  nonEmptyString,
  objSchema,
  str,
} from "../spines/spine-helpers.js";

/** Configuration error: raised before any agent runs. */
export class EvidenceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceConfigError";
  }
}

export interface DossierDocument {
  id: string;
  text: string;
  /** SHA-256 of `text` (UTF-8, hex): identifies the version that was quoted. */
  sha256: string;
}

export interface Dossier {
  documents: readonly DossierDocument[];
}

/** One fact of the closed list. */
export interface FactQuestion {
  id: string;
  fact: string;
}

export const FACT_STATUSES = ["evidenced", "contradictory", "absent"] as const;

/** Minimum length of a normalized quote. Set on 2026-12-26, before any live run. */
export const MIN_QUOTE_LENGTH = 20;

/** Builds a dossier. @throws {EvidenceConfigError} if empty, or on a blank or duplicate document. */
export function buildDossier(
  documents: readonly { id: string; text: string }[],
): Dossier {
  if (documents.length === 0) {
    throw new EvidenceConfigError("empty dossier: at least one document is required");
  }
  const seen = new Set<string>();
  return {
    documents: documents.map(({ id, text }) => {
      if (!nonEmptyString(id) || !nonEmptyString(text)) {
        throw new EvidenceConfigError(`dossier document "${id}": blank id or text`);
      }
      if (seen.has(id)) {
        throw new EvidenceConfigError(`dossier document "${id}": duplicate id`);
      }
      seen.add(id);
      return { id, text, sha256: createHash("sha256").update(text, "utf8").digest("hex") };
    }),
  };
}

/**
 * Normalization applied to both the document and the quote: Unicode NFKC, curly
 * quotation marks and apostrophes made straight (NFKC leaves them as they are), and
 * whitespace runs collapsed. Case, dashes and list markers are compared as written.
 */
export function normalizeForQuote(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Output contract of an evidence-bound step. */
export function evidenceOutputSchema(facts: readonly FactQuestion[]): JsonSchema {
  return objSchema(["facts"], {
    facts: arrOf(
      objSchema(["id", "status", "evidence"], {
        id: { type: "string", enum: facts.map((f) => f.id) },
        status: {
          type: "string",
          enum: [...FACT_STATUSES],
          description:
            "« evidenced »: the dossier states the fact. « contradictory »: two documents give " +
            "incompatible answers, including when one states a rule and the other shows what is done " +
            "in practice; a forecast or a date replaced by a more recent document is not a " +
            "contradiction. « absent »: the dossier does not establish the fact.",
        },
        value: { type: "string", description: "The answer. Required when « evidenced »." },
        evidence: {
          ...arrOf(objSchema(["document", "quote"], { document: str, quote: str })),
          description:
            "« evidenced »: at least one quote. « contradictory »: quotes from at least two " +
            "different documents. « absent »: empty. Each quote is copied exactly from one " +
            `continuous passage, at least ${MIN_QUOTE_LENGTH} characters long, in whole sentences (or ` +
            "whole list items or log lines): a sentence that runs over several lines is quoted to its " +
            "end. The quotes together cover everything the value states.",
        },
      }),
      { min: facts.length, max: facts.length },
    ),
  });
}

interface Quote {
  document: unknown;
  quote: unknown;
}

function factsOf(output: unknown): Record<string, unknown>[] {
  const facts = asRecord(output)["facts"];
  return Array.isArray(facts) ? facts.map(asRecord) : [];
}

function quotesOf(fact: Record<string, unknown>): Quote[] {
  const evidence = fact["evidence"];
  return Array.isArray(evidence)
    ? evidence.map((e) => ({ document: asRecord(e)["document"], quote: asRecord(e)["quote"] }))
    : [];
}

/** Builds the blocking criteria of an evidence-bound step from its facts and dossier. */
export function buildEvidenceCriteria(
  facts: readonly FactQuestion[],
  dossier: Dossier,
): Criterion[] {
  const texts = new Map<unknown, string>(
    dossier.documents.map((d) => [d.id, normalizeForQuote(d.text)]),
  );
  const expectedIds = facts.map((f) => f.id).sort();

  const rule = (id: string, description: string, check: Criterion["check"]): Criterion => ({
    id,
    description,
    severity: "blocking",
    check,
  });
  const everyFact =
    (status: string, ok: (fact: Record<string, unknown>) => boolean) => (o: unknown) =>
      factsOf(o).every((f) => f["status"] !== status || ok(f));
  const everyQuote = (ok: (q: Quote) => boolean) => (o: unknown) =>
    factsOf(o).every((f) => quotesOf(f).every(ok));

  return [
    rule("ev-facts-complete", "Every fact of the list is answered exactly once, with a known status", (o) => {
      const answered = factsOf(o);
      return (
        JSON.stringify(answered.map((f) => f["id"]).sort()) === JSON.stringify(expectedIds) &&
        answered.every((f) => (FACT_STATUSES as readonly unknown[]).includes(f["status"]))
      );
    }),
    rule(
      "ev-evidenced-value",
      "An evidenced fact gives a value",
      everyFact("evidenced", (f) => nonEmptyString(f["value"])),
    ),
    rule(
      "ev-evidenced-quoted",
      "An evidenced fact gives at least one quote",
      everyFact("evidenced", (f) => quotesOf(f).length > 0),
    ),
    rule(
      "ev-contradiction-two-documents",
      "A contradictory fact quotes at least two different documents",
      everyFact("contradictory", (f) => new Set(quotesOf(f).map((q) => q.document)).size >= 2),
    ),
    rule(
      "ev-absent-unquoted",
      "An absent fact carries no quote",
      everyFact("absent", (f) => quotesOf(f).length === 0),
    ),
    rule(
      "ev-document-known",
      "Every quote names a document of the dossier",
      everyQuote((q) => texts.has(q.document)),
    ),
    rule(
      "ev-quote-min-length",
      `Every quote has at least ${MIN_QUOTE_LENGTH} characters once normalized`,
      everyQuote(
        (q) => typeof q.quote === "string" && normalizeForQuote(q.quote).length >= MIN_QUOTE_LENGTH,
      ),
    ),
    rule(
      "ev-quote-found",
      "Every quote is found in the document it names",
      // An unknown document is reported by `ev-document-known`, not twice.
      everyQuote((q) => {
        const text = texts.get(q.document);
        return (
          text === undefined ||
          (typeof q.quote === "string" && text.includes(normalizeForQuote(q.quote)))
        );
      }),
    ),
  ];
}

export interface EvidenceBoundStepOptions {
  provenance: SpineStep["provenance"];
  agent: SpineStep["agent"];
  facts: readonly FactQuestion[];
  /** Required to run. Typed as optional so that its absence is refused, not assumed away. */
  dossier: Dossier | undefined;
  /** What the step receives. Handing the documents over is the caller's job. */
  input: unknown;
  runner: StepRunner;
}

/**
 * Runs one evidence-bound step behind its gate. Without a dossier or facts it is
 * refused before the runner is called: it never falls back to the brief alone.
 * @throws {EvidenceConfigError}
 */
export async function runEvidenceBoundStep(
  opts: EvidenceBoundStepOptions,
): Promise<SpineResult> {
  const { provenance, agent, facts, dossier, input, runner } = opts;
  if (dossier === undefined || dossier.documents.length === 0) {
    throw new EvidenceConfigError(
      `step "${provenance.stepId}": evidence-bound step without a dossier, refused before any agent runs`,
    );
  }
  if (facts.length === 0) {
    throw new EvidenceConfigError(
      `step "${provenance.stepId}": evidence-bound step without facts to establish`,
    );
  }
  const step: SpineStep = {
    provenance,
    agent,
    contract: { stepId: provenance.stepId, output: evidenceOutputSchema(facts) },
    criteria: buildEvidenceCriteria(facts, dossier),
  };
  return runSpine([step], runner, input);
}
