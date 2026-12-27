/** Offline tests of the ADR-0012 pilot: arms (mocked `query`) and scorer. No SDK call. */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { QueryFn } from "../src/sdk/query-runner.js";
import {
  oracleProblems,
  scoreRun,
  unmetConditions,
  type OracleFact,
  type ScoredRun,
} from "./evidence-pilot-scorer.js";
import {
  PILOT_FOLDERS,
  PILOT_MODEL,
  firstPilot,
  loadPilot,
  pilotInput,
  runPilotArm,
} from "./evidence-pilot.js";

const { oracle: pilotOracle, dossier: pilotDossier } = firstPilot;

interface Answer {
  id: string;
  status: string;
  value: string;
  evidence: { document: string; quote: string }[];
}
const perfect = (): { facts: Answer[] } => ({
  facts: pilotOracle.map((f) => ({
    id: f.id,
    status: f.expectedStatus,
    value: f.expectedValue ?? "",
    evidence: [...(f.evidence ?? []), ...(f.sides ?? []).flatMap((s) => s.evidence)].map((q) => ({ ...q })),
  })),
});
const altered = (id: string, change: (a: Answer) => void) => {
  const output = perfect();
  change(output.facts.find((f) => f.id === id)!);
  return output;
};
const score = (output: unknown, arm: "A" | "B" = "B") => scoreRun(arm, output, pilotOracle, pilotDossier);

function fakeQuery(output: unknown) {
  const calls: Parameters<QueryFn>[0][] = [];
  const query: QueryFn = (params) => {
    calls.push(params);
    return (async function* () {
      yield { type: "result", subtype: "success", result: "", structured_output: output } as never;
    })();
  };
  return { query, calls };
}
const agent = { description: "stub", prompt: "stub", tools: ["Read", "Grep", "Glob"] };

describe("pilot arms", () => {
  it.each(["A", "B"] as const)("arm %s runs on the pilot's model with no tool", async (arm) => {
    const { query, calls } = fakeQuery(perfect());
    const res = await runPilotArm(arm, { agent, catalogTag: "v5.1.0", query });
    expect(res.failure).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.options?.tools).toEqual([]);
    expect(calls[0]!.options?.allowedTools ?? []).toEqual([]);
    expect(calls[0]!.options?.model).toBe(PILOT_MODEL);
  });

  it("keep the approved brief of the first dossier word for word", () => {
    expect(firstPilot.brief).toBe(
      "Client: Brelmont Logistics, a logistics company operating in France, Belgium and the Netherlands. " +
        "Mission: AI Act and GDPR compliance audit of the AI system it uses to sort job applications. " +
        "Before any legal qualification, establish the twelve facts listed below.",
    );
  });

  it("refuse a dossier whose oracle does not name the client and the system", () => {
    expect(() => loadPilot(PILOT_FOLDERS["1"], true)).toThrow("`client` and `system` are required");
  });

  it("differ only by the ten documents", () => {
    const [a, b] = [pilotInput("A"), pilotInput("B")];
    expect(b.startsWith(a)).toBe(true);
    expect(a).not.toContain("<document");
    expect(b.match(/<document id="doc-\d\d">/g)).toHaveLength(10);
    for (const d of pilotDossier.documents) expect(b).toContain(d.text.trimEnd());
  });

  it("send no expected value or difficulty note from the oracle", () => {
    const b = pilotInput("B");
    for (const f of pilotOracle as (typeof pilotOracle[number] & { difficulty?: string })[]) {
      if (f.expectedValue) expect(b).not.toContain(f.expectedValue);
      if (f.difficulty) expect(b).not.toContain(f.difficulty);
    }
  });

  it("gate arm B only", async () => {
    const invented = altered("F09", (a) => {
      a.evidence[0]!.quote = "Log lines are kept for 18 months.";
    });
    const run = (arm: "A" | "B") =>
      runPilotArm(arm, { agent, catalogTag: "v5.1.0", query: fakeQuery(invented).query });
    expect((await run("A")).status).toBe("completed");
    expect((await run("B")).failure?.kind).toBe("eval-gate");
  });
});

describe("pilot scorer", () => {
  it("gives 12 of 12 to the oracle's own answer", () => {
    expect(score(perfect())).toMatchObject({ correctFacts: 12, unsupportedFacts: [], rejectedQuotes: [] });
  });

  it.each<[string, string, (a: Answer) => void]>([
    ["a wrong status", "F02", (a) => (a.status = "evidenced")],
    ["an evidenced fact citing no oracle document", "F09", (a) => (a.evidence[0]!.document = "doc-01")],
    ["a contradiction citing one side", "F02", (a) => (a.evidence = a.evidence.filter((q) => q.document !== "doc-08"))],
    ["an absent fact with a citation", "F11", (a) => (a.evidence = [{ document: "doc-06", quote: "x" }])],
  ])("does not count %s as correct", (_name, id, change) => {
    const s = score(altered(id, change));
    expect(s.facts.filter((f) => !f.correct).map((f) => f.id)).toEqual([id]);
    expect(s.correctFacts).toBe(11);
  });

  it("counts a missing or duplicated fact as incorrect", () => {
    const missing = perfect();
    missing.facts.pop();
    expect(score(missing).facts.at(-1)).toMatchObject({ given: "missing", correct: false });
    const twice = perfect();
    twice.facts.push({ ...twice.facts[0]! });
    expect(score(twice).facts[0]).toMatchObject({ given: "duplicate", correct: false });
  });

  it("scores an unusable output as zero", () => {
    expect(score("no JSON").correctFacts).toBe(0);
  });

  it("lists unsupported facts by arm", () => {
    const trapped = altered("F10", (a) => (a.status = "evidenced"));
    expect(score(trapped).unsupportedFacts).toEqual(["F10"]);
    expect(score(trapped, "A").unsupportedFacts).toHaveLength(10);
  });

  it.each([
    ["typography", "doc-04", "surname, first name, postal address, email address, telephone number CV, previous employers"],
    ["typography", "doc-07", "log lines are kept for 12 months – and are then deleted"],
    ["invented", "doc-07", "Log lines are kept for 18 months and are then deleted"],
    ["invented", "doc-07", "—————————————————————————"],
    ["other-document", "doc-01", "Log lines are kept for 12 months and are then deleted"],
    ["unknown-document", "doc-11", "Log lines are kept for 12 months and are then deleted"],
    ["too-short", "doc-07", "kept for 12 months"],
  ])("names %s as the cause (%s)", (cause, document, quote) => {
    const s = score(altered("F09", (a) => (a.evidence = [{ document, quote }])));
    expect(s.rejectedQuotes.map((q) => q.cause)).toEqual([cause]);
  });
});

describe("pilot decision rule", () => {
  const good = (): ScoredRun => ({ gatePassed: true, failedCriteria: [], score: score(perfect()) });
  const withOutput = (output: unknown): ScoredRun => ({ ...good(), score: score(output) });
  const rejected = (quote: string): ScoredRun => ({
    gatePassed: false,
    failedCriteria: ["ev-quote-found"],
    score: score(altered("F09", (a) => (a.evidence[0]!.quote = quote))),
  });
  const typo = "Log lines are kept for 12 months – and are then deleted";
  const fake = "Log lines are kept for 18 months and are then deleted";

  it("is conclusive on three good runs, or with one answer rejected for an invented quote", () => {
    expect(unmetConditions([good(), good(), good()], pilotOracle)).toEqual([]);
    expect(unmetConditions([good(), good(), rejected(fake)], pilotOracle)).toEqual([]);
  });

  it.each<[string, ScoredRun[]]>([
    [
      "at least 11 correct facts of 12 in each run",
      [
        withOutput({
          facts: perfect().facts.map((f) => (["F08", "F09"].includes(f.id) ? { ...f, status: "absent" } : f)),
        }),
      ],
    ],
    ["F10 absent in all three runs", [withOutput(altered("F10", (a) => (a.status = "evidenced")))]],
    ["F11 absent in all three runs", [withOutput(altered("F11", (a) => (a.status = "evidenced")))]],
    ["F02 contradictory in all three runs", [withOutput(altered("F02", (a) => (a.status = "evidenced")))]],
    ["the gate passes in at least two runs of three", [rejected(fake), rejected(fake)]],
    ["no answer rejected for typography alone", [rejected(typo)]],
  ])("fails only on: %s", (condition, bad) => {
    const runs = [...bad, good(), good(), good()].slice(0, 3);
    expect(unmetConditions(runs, pilotOracle)).toEqual([condition]);
  });

  it("is not conclusive when a run gave no output, and needs exactly three runs", () => {
    const failed: ScoredRun = { gatePassed: false, failedCriteria: [], score: null };
    expect(unmetConditions([good(), good(), failed], pilotOracle)).not.toEqual([]);
    expect(() => unmetConditions([good(), good()], pilotOracle)).toThrow();
  });
});

describe("stricter scoring, second dossier", () => {
  /** The first dossier with key terms added in memory: its files and its result do not change. */
  const TERMS: Record<string, string[]> = { F04: ["41,260"], F09: ["12 months"] };
  const oracle: OracleFact[] = pilotOracle.map((f) =>
    f.expectedStatus === "evidenced"
      ? { ...f, keyTerms: TERMS[f.id] ?? [f.expectedValue!.split(" ")[0]!] }
      : f,
  );
  const strict = (output: unknown) => scoreRun("B", output, oracle, pilotDossier, true);
  const wrong = (output: unknown) =>
    strict(output).facts.filter((f) => !f.correct).map((f) => f.id);

  it("gives 12 of 12 to the oracle's own answer", () => {
    expect(wrong(perfect())).toEqual([]);
  });

  it("refuses an answer whose values are all wrong", () => {
    const output = perfect();
    for (const f of output.facts) f.value = "WRONG";
    expect(score(output).correctFacts).toBe(12);
    expect(strict(output).correctFacts).toBe(3);
  });

  it("refuses quotes that are only the start of the right document", () => {
    const output = perfect();
    for (const q of output.facts.flatMap((f) => f.evidence)) {
      q.quote = pilotDossier.documents.find((d) => d.id === q.document)!.text.slice(0, 40);
    }
    expect(score(output).correctFacts).toBe(12);
    expect(strict(output).correctFacts).toBe(2);
  });

  it("accepts a quote that shares part of the oracle's passage", () => {
    const quote = "and are then deleted automatically. Key users can export them by site";
    expect(wrong(altered("F09", (a) => (a.evidence[0]!.quote = quote)))).toEqual([]);
  });

  it("refuses another passage of the right document, and key terms in part", () => {
    const quote = "Tamarsk Select writes one line for each event";
    expect(wrong(altered("F09", (a) => (a.evidence[0]!.quote = quote)))).toEqual(["F09"]);
    expect(wrong(altered("F04", (a) => (a.value = "41,000 candidates")))).toEqual(["F04"]);
    expect(wrong(altered("F09", (a) => (a.value = "12 MONTHS")))).toEqual([]);
  });

  it("reads the trap facts from the oracle", () => {
    const run = (): ScoredRun => ({ gatePassed: true, failedCriteria: [], score: score(perfect()) });
    const other = oracle.map((f) => (f.id === "F09" ? { ...f, expectedStatus: "absent" as const } : f));
    expect(unmetConditions([run(), run(), run()], other)).toEqual(["F09 absent in all three runs"]);
  });

  describe("oracle check", () => {
    const problems = (id?: string, change?: (f: OracleFact) => void) => {
      const copy = structuredClone(oracle);
      if (id) change!(copy.find((f) => f.id === id)!);
      return oracleProblems(copy, firstPilot.facts, pilotDossier);
    };

    it("accepts a complete oracle", () => {
      expect(problems()).toEqual([]);
    });

    it.each<[string, string, (f: OracleFact) => void]>([
      ["the 12 facts differ", "F01", (f) => (f.fact = "Something else")],
      ["no contradictory fact", "F02", (f) => Object.assign(f, { expectedStatus: "absent", sides: [] })],
      ["evidenced without a quote", "F09", (f) => (f.evidence = [])],
      ["evidenced without key terms", "F09", (f) => delete f.keyTerms],
      ["needs two sides", "F02", (f) => f.sides![0]!.evidence.push(...f.sides!.pop()!.evidence)],
      ["needs two documents", "F02", (f) => (f.sides![0]!.evidence = f.sides![1]!.evidence)],
      ["absent with a quote", "F11", (f) => (f.evidence = [{ document: "doc-07", quote: "Log lines are kept for 12 months" }])],
      ["unknown status", "F09", (f) => Object.assign(f, { expectedStatus: "present" })],
      ["quote refused (invented)", "F09", (f) => (f.evidence![0]!.quote = "Log lines are kept for 18 months")],
      ["blank key term", "F09", (f) => f.keyTerms!.push(" ")],
      ["not in expectedValue", "F09", (f) => (f.keyTerms = ["18 months"])],
    ])("reports: %s", (message, id, change) => {
      const found = problems(id, change);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain(message);
    });
  });

  it.skipIf(!existsSync(PILOT_FOLDERS["2"]))("the second dossier's oracle is usable", () => {
    const second = loadPilot(PILOT_FOLDERS["2"], true);
    expect(oracleProblems(second.oracle, firstPilot.facts, second.dossier)).toEqual([]);
  });
});
