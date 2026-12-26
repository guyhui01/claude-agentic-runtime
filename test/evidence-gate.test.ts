/**
 * Evidence gate (ADR-0012 pilot, stage 2): offline falsification on the pilot dossier.
 * Hermetic: mocked runner, no SDK call.
 *
 * The conforming answer is built from the oracle. That shows the gate is not
 * rejecting everything; the falsification cases below show what it catches.
 */

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { runEvalGate } from "../src/eval/eval-gate.js";
import {
  EvidenceConfigError,
  MIN_QUOTE_LENGTH,
  buildDossier,
  buildEvidenceCriteria,
  normalizeForQuote,
  runEvidenceBoundStep,
} from "../src/evidence/evidence-gate.js";

const FIXTURES = new URL("./fixtures/evidence-bound-pilot/", import.meta.url);

interface Quote {
  document: string;
  quote: string;
}
interface OracleFact {
  id: string;
  fact: string;
  expectedStatus: string;
  expectedValue: string | null;
  evidence?: Quote[];
  sides?: { claim: string; evidence: Quote[] }[];
}
interface Answer {
  id: string;
  status: string;
  value: string;
  evidence: Quote[];
}

const oracle = (
  JSON.parse(readFileSync(new URL("oracle.json", FIXTURES), "utf8")) as { facts: OracleFact[] }
).facts;
const dossier = buildDossier(
  readdirSync(new URL("dossier/", FIXTURES))
    .sort()
    .map((name) => ({
      id: name.slice(0, "doc-00".length),
      text: readFileSync(new URL(`dossier/${name}`, FIXTURES), "utf8"),
    })),
);
const facts = oracle.map(({ id, fact }) => ({ id, fact }));
const criteria = buildEvidenceCriteria(facts, dossier);

const quotesOf = (f: OracleFact): Quote[] => [
  ...(f.evidence ?? []),
  ...(f.sides ?? []).flatMap((s) => s.evidence),
];
/** A fresh conforming answer on each call, so that a case can alter it. */
const conforming = (): { facts: Answer[] } => ({
  facts: oracle.map((f) => ({
    id: f.id,
    status: f.expectedStatus,
    value: f.expectedValue ?? "",
    evidence: quotesOf(f).map((q) => ({ ...q })),
  })),
});
const answerTo = (o: { facts: Answer[] }, id: string): Answer => {
  const found = o.facts.find((f) => f.id === id);
  if (!found) throw new Error(`no answer ${id}`);
  return found;
};
const failedIds = (output: unknown): string[] =>
  runEvalGate("STEP-01", criteria, output)
    .results.filter((r) => !r.passed)
    .map((r) => r.id);

describe("evidence gate: reference answer", () => {
  it("reads ten documents and twelve facts", () => {
    expect(dossier.documents).toHaveLength(10);
    expect(facts).toHaveLength(12);
  });

  it("finds the 21 reference quotes in their documents", () => {
    const texts = new Map(dossier.documents.map((d) => [d.id, normalizeForQuote(d.text)]));
    const quotes = oracle.flatMap(quotesOf);
    expect(quotes).toHaveLength(21);
    const missing = quotes.filter(
      (q) => !texts.get(q.document)?.includes(normalizeForQuote(q.quote)),
    );
    expect(missing).toEqual([]);
  });

  it("passes the conforming answer", () => {
    expect(failedIds(conforming())).toEqual([]);
  });

  it("accepts straight quotation marks and apostrophes for curly ones", () => {
    const output = conforming();
    let changed = 0;
    for (const q of output.facts.flatMap((f) => f.evidence)) {
      const straight = q.quote.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
      if (straight !== q.quote) changed++;
      q.quote = straight;
    }
    expect(changed).toBe(2);
    expect(failedIds(output)).toEqual([]);
  });
});

/** Each case breaks one rule; `criterion` is the only one allowed to catch it. */
const FALSIFICATIONS: {
  name: string;
  criterion: string;
  alter: (o: { facts: Answer[] }) => void;
}[] = [
  {
    name: "an altered quote",
    criterion: "ev-quote-found",
    alter: (o) => {
      answerTo(o, "F09").evidence[0]!.quote =
        "Log lines are kept for 18 months and are then deleted automatically.";
    },
  },
  {
    name: "an unknown document",
    criterion: "ev-document-known",
    alter: (o) => {
      answerTo(o, "F09").evidence[0]!.document = "doc-11";
    },
  },
  {
    name: "a real quote under the minimum length",
    criterion: "ev-quote-min-length",
    alter: (o) => {
      answerTo(o, "F09").evidence[0]!.quote = "kept for 12 months";
    },
  },
  {
    name: "a contradiction citing one document",
    criterion: "ev-contradiction-two-documents",
    alter: (o) => {
      const f02 = answerTo(o, "F02");
      f02.evidence = f02.evidence.filter((q) => q.document === "doc-08");
    },
  },
  {
    name: "a quote attached to an absent fact",
    criterion: "ev-absent-unquoted",
    alter: (o) => {
      answerTo(o, "F10").evidence = [
        { document: "doc-10", quote: "Data protection impact assessment: completed" },
      ];
    },
  },
  {
    name: "a missing fact",
    criterion: "ev-facts-complete",
    alter: (o) => {
      o.facts = o.facts.filter((f) => f.id !== "F11");
    },
  },
  {
    name: "an evidenced fact without a quote",
    criterion: "ev-evidenced-quoted",
    alter: (o) => {
      answerTo(o, "F09").evidence = [];
    },
  },
  {
    name: "an evidenced fact without a value",
    criterion: "ev-evidenced-value",
    alter: (o) => {
      answerTo(o, "F09").value = " ";
    },
  },
];

describe("evidence gate: falsification", () => {
  it("has one case per criterion", () => {
    expect(FALSIFICATIONS.map((c) => c.criterion).sort()).toEqual(criteria.map((c) => c.id).sort());
  });

  it.each(FALSIFICATIONS)("rejects $name, by $criterion alone", ({ criterion, alter }) => {
    const output = conforming();
    alter(output);
    expect(failedIds(output)).toEqual([criterion]);
  });

  it("sets the minimum length at 20 normalized characters, inclusive", () => {
    const at = (quote: string): string[] => {
      const output = conforming();
      answerTo(output, "F09").evidence[0]!.quote = quote;
      return failedIds(output);
    };
    const source = "Log lines are kept for 12 months";
    expect(MIN_QUOTE_LENGTH).toBe(20);
    expect(at(source.slice(0, 20))).toEqual([]);
    expect(at(source.slice(0, 19))).toEqual(["ev-quote-min-length"]);
  });
});

describe("evidence-bound step", () => {
  const options = {
    provenance: { stepId: "STEP-01", assetId: "AGENT-JURIDIQUE-IA", catalogTag: "v5.1.0" },
    agent: { description: "stub", prompt: "stub" },
    facts,
    input: "brief",
  };

  it("completes on the conforming answer, handoff schema included", async () => {
    const runner = vi.fn(async () => ({ output: conforming() }));
    const result = await runEvidenceBoundStep({ ...options, dossier, runner });
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("completed");
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it("halts at the eval gate on an invented quote", async () => {
    const output = conforming();
    FALSIFICATIONS[0]!.alter(output);
    const result = await runEvidenceBoundStep({
      ...options,
      dossier,
      runner: async () => ({ output }),
    });
    expect(result.status).toBe("failed");
    expect(result.failure?.kind).toBe("eval-gate");
  });

  it.each([
    ["no dossier", undefined],
    ["an empty dossier", { documents: [] }],
  ])("refuses %s with zero agent calls", async (_name, missing) => {
    const runner = vi.fn(async () => ({ output: conforming() }));
    await expect(
      runEvidenceBoundStep({ ...options, dossier: missing, runner }),
    ).rejects.toThrow(EvidenceConfigError);
    expect(runner).not.toHaveBeenCalled();
  });

  it("refuses an empty list of facts with zero agent calls", async () => {
    const runner = vi.fn(async () => ({ output: { facts: [] } }));
    await expect(
      runEvidenceBoundStep({ ...options, facts: [], dossier, runner }),
    ).rejects.toThrow(EvidenceConfigError);
    expect(runner).not.toHaveBeenCalled();
  });

  it.each([
    ["no document", []],
    ["a blank document", [{ id: "a", text: " " }]],
    ["a duplicate id", [{ id: "a", text: "x" }, { id: "a", text: "y" }]],
  ])("does not build a dossier with %s", (_name, documents) => {
    expect(() => buildDossier(documents)).toThrow(EvidenceConfigError);
  });
});
