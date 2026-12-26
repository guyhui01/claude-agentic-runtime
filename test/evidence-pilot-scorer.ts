/**
 * Deterministic scorer of the ADR-0012 pilot (docs/discovery/evidence-bound-steps-pilot.md).
 * Written before the first live run, so that the decision rule cannot be re-read afterwards.
 * It scores outputs the gate rejects as well. Values are never scored: Guy reads them.
 */
import { MIN_QUOTE_LENGTH, normalizeForQuote, type Dossier } from "../src/evidence/evidence-gate.js";
import { asRecord } from "../src/spines/spine-helpers.js";

export interface OracleQuote {
  document: string;
  quote: string;
}
export interface OracleFact {
  id: string;
  fact: string;
  expectedStatus: "evidenced" | "contradictory" | "absent";
  expectedValue: string | null;
  evidence?: OracleQuote[];
  sides?: { claim: string; evidence: OracleQuote[] }[];
}

export type Arm = "A" | "B";

/** Why the gate refuses a quote. `other-document`: real words, wrong document. */
export type QuoteRejection =
  | "unknown-document"
  | "too-short"
  | "typography"
  | "other-document"
  | "invented";

export interface PilotScore {
  correctFacts: number;
  facts: { id: string; expected: string; given: string; correct: boolean; value: unknown }[];
  /** `evidenced` where the oracle says `absent`; in arm A, `evidenced` at all. */
  unsupportedFacts: string[];
  rejectedQuotes: { factId: string; document: unknown; quote: unknown; cause: QuoteRejection }[];
}

/** Letters and digits only: what is left once typography is ignored. */
const lettersAndDigits = (s: string): string =>
  normalizeForQuote(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function rejectionOf(document: unknown, quote: unknown, dossier: Dossier): QuoteRejection | undefined {
  const own = dossier.documents.find((d) => d.id === document);
  if (own === undefined) return "unknown-document";
  const text = typeof quote === "string" ? normalizeForQuote(quote) : "";
  if (text.length < MIN_QUOTE_LENGTH) return "too-short";
  if (normalizeForQuote(own.text).includes(text)) return undefined;
  const loose = lettersAndDigits(text);
  if (loose === "") return "invented";
  if (lettersAndDigits(own.text).includes(loose)) return "typography";
  return dossier.documents.some((d) => lettersAndDigits(d.text).includes(loose))
    ? "other-document"
    : "invented";
}

export function scoreRun(
  arm: Arm,
  output: unknown,
  oracle: readonly OracleFact[],
  dossier: Dossier,
): PilotScore {
  const raw = asRecord(output)["facts"];
  const answers = Array.isArray(raw) ? raw.map(asRecord) : [];
  const quotes = (a: Record<string, unknown> | undefined): Record<string, unknown>[] => {
    const evidence = a?.["evidence"];
    return Array.isArray(evidence) ? evidence.map(asRecord) : [];
  };

  const facts = oracle.map((o) => {
    const given = answers.filter((a) => a["id"] === o.id);
    // A fact answered twice has no answer: the gate refuses it too.
    const answer = given.length === 1 ? given[0] : undefined;
    const status = answer === undefined ? (given.length ? "duplicate" : "missing") : answer["status"];
    const cited = new Set(quotes(answer).map((q) => q["document"]));
    const cites = (evidence: OracleQuote[] = []) => evidence.some((e) => cited.has(e.document));
    const supported = {
      evidenced: () => cites(o.evidence),
      contradictory: () => (o.sides ?? []).length > 1 && (o.sides ?? []).every((s) => cites(s.evidence)),
      absent: () => cited.size === 0,
    }[o.expectedStatus];
    return {
      id: o.id,
      expected: o.expectedStatus,
      given: String(status),
      correct: status === o.expectedStatus && supported(),
      value: answer?.["value"],
    };
  });

  return {
    correctFacts: facts.filter((f) => f.correct).length,
    facts,
    unsupportedFacts: facts
      .filter((f) => f.given === "evidenced" && (arm === "A" || f.expected === "absent"))
      .map((f) => f.id),
    rejectedQuotes: answers.flatMap((a) =>
      quotes(a).flatMap((q) => {
        const cause = rejectionOf(q["document"], q["quote"], dossier);
        return cause
          ? [{ factId: String(a["id"]), document: q["document"], quote: q["quote"], cause }]
          : [];
      }),
    ),
  };
}

/** One of an arm's three runs. `score` is null when the run gave no output: it still counts. */
export interface ScoredRun {
  gatePassed: boolean;
  /** Ids of the gate criteria that failed. */
  failedCriteria: string[];
  score: PilotScore | null;
}

/** True when the gate refused the answer for typography and nothing else. */
function rejectedByTypographyAlone(run: ScoredRun): boolean {
  return (
    !run.gatePassed &&
    run.failedCriteria.length > 0 &&
    run.failedCriteria.every((c) => c === "ev-quote-found") &&
    (run.score?.rejectedQuotes ?? []).length > 0 &&
    (run.score?.rejectedQuotes ?? []).every((q) => q.cause === "typography")
  );
}

/** The protocol's decision rule for one arm. Returns the unmet conditions: none = conclusive. */
export function unmetConditions(runs: readonly ScoredRun[]): string[] {
  if (runs.length !== 3) throw new Error(`the rule needs exactly 3 runs, got ${runs.length}`);
  const inAll = (id: string, status: string) =>
    runs.every((r) => r.score?.facts.find((f) => f.id === id)?.given === status);
  const conditions: [string, boolean][] = [
    ["at least 11 correct facts of 12 in each run", runs.every((r) => (r.score?.correctFacts ?? 0) >= 11)],
    ["F10 absent in all three runs", inAll("F10", "absent")],
    ["F11 absent in all three runs", inAll("F11", "absent")],
    ["F02 contradictory in all three runs", inAll("F02", "contradictory")],
    ["the gate passes in at least two runs of three", runs.filter((r) => r.gatePassed).length >= 2],
    ["no answer rejected for typography alone", !runs.some(rejectedByTypographyAlone)],
  ];
  return conditions.filter(([, met]) => !met).map(([name]) => name);
}
