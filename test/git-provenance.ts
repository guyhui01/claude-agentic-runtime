/** Git provenance of a checkout, recorded in live-run traces. */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

/**
 * Commit and dirty state of the checkout at `root`. Throws unless `root` is itself the top of a git
 * checkout — a plain folder nested in another repo would otherwise borrow that repo's commit.
 */
export function gitProvenance(root: string): { commit: string; dirty: boolean } {
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf-8" }).trim();
  const top = git("rev-parse", "--show-toplevel");
  if (realpathSync(top) !== realpathSync(root)) {
    throw new Error(`${root} is not the top of a git checkout (enclosing repo: ${top})`);
  }
  return { commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain") !== "" };
}
