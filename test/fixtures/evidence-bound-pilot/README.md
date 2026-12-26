# Evidence-bound pilot: dossier and oracle

Inputs of the [ADR-0012 pilot](../../../docs/discovery/evidence-bound-steps-pilot.md).

- `dossier/`: ten documents about a fictional company. Everything in them is invented: companies,
  people, figures, contract, log. The documents do not say so, because a step under test reads them.
- `oracle.json`: expected status, value and evidence for the 12 facts. It stays outside `dossier/`,
  so that copying the folder for arm C cannot give the answers away.

**Status: draft, awaiting Guy's confirmation.** Neither file changes after the first live run.

## How the oracle is read

The protocol says the cited document must be the oracle's. Some facts are stated in several documents,
so the oracle lists each document that supports the answer:

- `evidenced`: at least one cited document is listed for the fact;
- `contradictory`: at least one cited document from each side;
- `absent`: nothing is cited.

Any other citation is listed for Guy to read. `expectedValue` is for that reading too: no model scores it.

## Known limits of the dossier

- Claude wrote the documents and a Claude model is tested on them.
- F02 is the only contradiction. The superseded figures and dates (F04, F12) are not contradictions,
  because the file itself explains them.
- The documents use curly quotation marks and wrapped lines, and the log uses aligned columns, so that
  exact quoting is tested on something other than plain text.
