/** Offline tests of the ADR-0012 pilot: arms (mocked `query`) and scorer. No SDK call. */
import { describe, expect, it } from "vitest";
import type { QueryFn } from "../src/sdk/query-runner.js";
import { scoreRun, unmetConditions, type ScoredRun } from "./evidence-pilot-scorer.js";
import {
  PILOT_MODEL,
  pilotDossier,
  pilotInput,
  pilotOracle,
  runPilotArm,
} from "./evidence-pilot.js";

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
    expect(unmetConditions([good(), good(), good()])).toEqual([]);
    expect(unmetConditions([good(), good(), rejected(fake)])).toEqual([]);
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
    expect(unmetConditions(runs)).toEqual([condition]);
  });

  it("is not conclusive when a run gave no output, and needs exactly three runs", () => {
    const failed: ScoredRun = { gatePassed: false, failedCriteria: [], score: null };
    expect(unmetConditions([good(), good(), failed])).not.toEqual([]);
    expect(() => unmetConditions([good(), good()])).toThrow();
  });
});
