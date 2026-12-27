# ADR-0012 — Evidence-bound steps: a fact about a file is quoted from it, or declared absent

- **Status**: Accepted (2026-12-26), on the [pilot's result](../discovery/evidence-bound-steps-pilot.md) — confirmed on a second dossier (2026-12-27); no workflow uses the gate yet
- **Decision-maker**: Guy HUI-BON-HOA (assisted by Claude Opus 5.6)
- **Project context**: POC `claude-agentic-runtime` — what a step is allowed to assert, and what its gate can check

## Context

A step writes from a brief, and its gate checks the shape of what it wrote: counts, required
fields, non-empty text. Nothing compares a statement with a source. Case K2 of the
[KO matrix](../audit/ko-matrix.md) measured the consequence: five invented candidates passed every
gate and handoff up to STEP-04. That entry point was closed for WF-009; the general gap remains.

Current models are built for long work over documents, so a step could work from the client's file.
Giving it a file without checking what it says about the file would only make unsupported
statements more convincing.

## Decision

A workflow step may be declared **evidence-bound**. It then receives a *dossier* (a closed list of
text documents, each identified and hashed) and answers a **closed list of facts**. Each fact is:

| Status | The step must give | The gate checks |
|---|---|---|
| `evidenced` | a value, and at least one document id with an exact quote | the document is in the dossier and contains the quote |
| `contradictory` | quotes from at least two different documents | same check on each quote |
| `absent` | no quote | no quote is attached |

1. **The check is deterministic**: text search after whitespace and Unicode normalization, with a
   minimum quote length. No model judges another (ADR-0011 §1).
2. **Every fact of the list is answered.** A missing answer fails the gate; `absent` is a valid
   result, not a failure.
3. **The mode is not optional once declared.** An evidence-bound step without a dossier is refused
   before any agent runs. It never falls back to the brief alone (ADR-0011 §2; upstream constraint
   DEC-0003).
4. **The core does not change.** The criteria are built with the dossier in hand, so `Criterion`,
   the eval gate and `runSpine` keep their signatures. Reading files through tools, if the pilot
   justifies it, stays in `src/sdk/`.
5. **Published dossiers are synthetic.** A real file and the quotes taken from it are client data.

## Prerequisite found while writing this ADR

`createQueryRunner` passes the agent's tools as `allowedTools`, which approves tools but does not
restrict them; the SDK's `tools` option does. Measured on the 27 live sessions of 2026-12-26 (24
router calls, 3 WF-001 steps): `Bash`, `Edit` and `Write` were offered in all 27, and the only tool
called was `StructuredOutput`. `permissionMode: "plan"` is therefore the only barrier today, and no
working directory is set. A step must not read untrusted documents before its tools are restricted.

> **Annotation 2026-12-26.** Tools are now restricted in `createQueryRunner` (`tools` set to the
> agent's list, empty when none), proven offline and
> confirmed live (3 WF-001 steps, 1 router call): `Bash`, `Edit` and `Write` are no longer offered.
> `Read`, `Grep` and `Glob` still are, with no working directory set, so a step can still ask to read
> outside a dossier: arm C of the pilot stays conditional on proving that confinement.

## Pilot result (2026-12-26)

With the documents in the prompt, the expected status and document for 12 facts of 12 in each of three live runs, the gate passed
each time, and the 80 quotes were exact. With the brief alone, 2 of 12 and no invented fact. **What
is established is better coverage of the file, with a quote to start checking each stated fact from;
a reduction of invented statements is not.** The values were read by people, not scored. The documents are given in the prompt; reading them through tools is not retained.

## Second dossier (2026-12-27)

Three more live runs, on a dossier written by KIMI and corrected by Grok, with stricter scoring: 12 facts
of 12 each time, the gate passed, the 63 quotes were exact. The condition set for a catalog change is
met. One defect the score missed: the list of personal data (F05) was incomplete in all three runs.

## What this does not prove

- **That it holds on real files.** Both dossiers are synthetic and short, and Claude specified most
  corrections of the second. Badly extracted PDFs are not measured.
- **That an answer is complete.** A well-quoted list can miss items, as F05 did. A person checks the
  facts that are lists.
- **How often a model misquotes, or an honest answer is refused.** The gate had nothing to refuse live.
- **That the quote supports the value.** The gate proves the words exist. Reading them correctly
  stays a human judgment. In the pilot some quotes stopped at a line wrap, before part of what the
  value states, and an answer with every value wrong would have passed.
- **Free prose.** A statement outside the closed list is not checked.
- **The legal conclusion.** The AI Act tier remains the agent's opinion, reviewed by a person.

## Alternatives rejected

- **An LLM judge comparing claims with sources** — a model grading a model (ADR-0011 §1).
- **A dossier without a gate** — simpler, but nothing would stop an invented quote.
- **Chaining WF-006 → WF-007 → WF-001 first** — each hand-off would carry unchecked statements on.
- **Changing the WF-008 spine directly** — it is live-proven; the pilot runs beside it.

## Consequences

- ADR-0011 §1 gains a row (its Review trigger fires on any change to the guard-set).
- Exact quoting can reject an honest answer over a typographic difference. The pilot measures it.
- The second dossier being conclusive, the WF-008 card and its STEP-01 agent can now ask for evidence, in a separate `claude-agents` pull request (ADR-0001, ADR-0005).

## Review trigger

The first honest answer refused in use, the first incomplete list that a person catches in use, or the
first dossier made of real files.
