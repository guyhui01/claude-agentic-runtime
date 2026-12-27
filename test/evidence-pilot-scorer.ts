/**
 * Deterministic scorer of the ADR-0012 pilot (docs/discovery/evidence-bound-steps-pilot.md).
 * Written before the first live run, so that the decision rule cannot be re-read afterwards.
 * It scores outputs the gate rejects as well.
 *
 * First dossier: a fact is correct on its status and the documents it cites; its value is not scored.
 * Second dossier (`strict`, fixed on 2026-12-27 before that dossier existed): a cited quote must also
 * overlap a passage of the oracle, and the value must contain the oracle's key terms. No model scores
 * a value, and a value that contains its key terms can still be wrong elsewhere: Guy reads them all.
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
  /** Words or figures the value must contain, whatever the case. Used by `strict` scoring only. */
  keyTerms?: string[];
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

/** Does a cited quote share text with a passage of the oracle, in the same document? */
function overlaps(cited: Record<string, unknown>, passage: OracleQuote, dossier: Dossier): boolean {
  const document = dossier.documents.find((d) => d.id === passage.document);
  if (document === undefined || cited["document"] !== passage.document) return false;
  if (typeof cited["quote"] !== "string") return false;
  const text = normalizeForQuote(document.text);
  const [quote, expected] = [normalizeForQuote(cited["quote"]), normalizeForQuote(passage.quote)];
  if (quote === "" || expected === "") return false;
  const starts = (part: string): number[] => {
    const found: number[] = [];
    for (let i = text.indexOf(part); i !== -1; i = text.indexOf(part, i + 1)) found.push(i);
    return found;
  };
  return starts(quote).some((q) =>
    starts(expected).some((e) => q < e + expected.length && e < q + quote.length),
  );
}

function hasKeyTerms(value: unknown, terms: readonly string[]): boolean {
  const text = typeof value === "string" ? normalizeForQuote(value).toLowerCase() : "";
  return terms.every((t) => text.includes(normalizeForQuote(t).toLowerCase()));
}

export function scoreRun(
  arm: Arm,
  output: unknown,
  oracle: readonly OracleFact[],
  dossier: Dossier,
  strict = false,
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
    const cites = (evidence: OracleQuote[] = []) =>
      evidence.some((e) =>
        strict ? quotes(answer).some((q) => overlaps(q, e, dossier)) : cited.has(e.document),
      );
    const supported = {
      evidenced: () => cites(o.evidence),
      contradictory: () => (o.sides ?? []).length > 1 && (o.sides ?? []).every((s) => cites(s.evidence)),
      absent: () => cited.size === 0,
    }[o.expectedStatus];
    return {
      id: o.id,
      expected: o.expectedStatus,
      given: String(status),
      correct:
        status === o.expectedStatus &&
        supported() &&
        (!strict || hasKeyTerms(answer?.["value"], o.keyTerms ?? [])),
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

/**
 * The protocol's decision rule for one arm. Returns the unmet conditions: none = conclusive.
 * The trap facts are the oracle's `absent` and `contradictory` ones (first dossier: F10, F11, F02).
 */
export function unmetConditions(
  runs: readonly ScoredRun[],
  oracle: readonly OracleFact[],
): string[] {
  if (runs.length !== 3) throw new Error(`the rule needs exactly 3 runs, got ${runs.length}`);
  const inAll = (id: string, status: string) =>
    runs.every((r) => r.score?.facts.find((f) => f.id === id)?.given === status);
  const conditions: [string, boolean][] = [
    ["at least 11 correct facts of 12 in each run", runs.every((r) => (r.score?.correctFacts ?? 0) >= 11)],
    ...oracle
      .filter((f) => f.expectedStatus !== "evidenced")
      .map((f): [string, boolean] => [
        `${f.id} ${f.expectedStatus} in all three runs`,
        inAll(f.id, f.expectedStatus),
      ]),
    ["the gate passes in at least two runs of three", runs.filter((r) => r.gatePassed).length >= 2],
    ["no answer rejected for typography alone", !runs.some(rejectedByTypographyAlone)],
  ];
  return conditions.filter(([, met]) => !met).map(([name]) => name);
}

/**
 * Errors in an oracle written by hand, found before any billed run: an error left in would be counted
 * against the model. `facts` is the closed list of the first dossier. Returns the problems: none = usable.
 */
export function oracleProblems(
  oracle: readonly OracleFact[],
  facts: readonly { id: string; fact: string }[],
  dossier: Dossier,
): string[] {
  const problems: string[] = [];
  const listed = (l: readonly { id: string; fact: string }[]) =>
    JSON.stringify(l.map(({ id, fact }) => [id, fact]));
  if (listed(oracle) !== listed(facts)) problems.push("the 12 facts differ from the first dossier's");
  for (const status of ["contradictory", "absent"]) {
    if (!oracle.some((f) => f.expectedStatus === status)) problems.push(`no ${status} fact`);
  }
  for (const f of oracle) {
    const add = (problem: string) => problems.push(`${f.id}: ${problem}`);
    const sides = f.sides ?? [];
    const quotes = [...(f.evidence ?? []), ...sides.flatMap((s) => s.evidence)];
    if (f.expectedStatus === "evidenced") {
      if (!f.evidence?.length) add("evidenced without a quote");
      if (!f.keyTerms?.length) add("evidenced without key terms");
    } else if (f.expectedStatus === "contradictory") {
      if (sides.length < 2 || sides.some((s) => s.evidence.length === 0)) {
        add("contradictory needs two sides, each with a quote");
      }
      if (new Set(quotes.map((q) => q.document)).size < 2) add("contradictory needs two documents");
    } else if (f.expectedStatus === "absent") {
      if (quotes.length > 0) add("absent with a quote");
    } else {
      add(`unknown status "${String(f.expectedStatus)}"`);
    }
    for (const q of quotes) {
      const cause = rejectionOf(q.document, q.quote, dossier);
      if (cause) add(`quote refused (${cause}) in ${q.document}: "${q.quote}"`);
    }
    if (f.keyTerms?.some((t) => t.trim() === "")) add("blank key term");
    if (!hasKeyTerms(f.expectedValue, f.keyTerms ?? [])) add("a key term is not in expectedValue");
  }
  return problems;
}
