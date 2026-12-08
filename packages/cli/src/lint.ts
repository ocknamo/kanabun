/**
 * `kanabun lint` — first-party static analysis, not an ESLint plugin.
 *
 * kanabun has **no compiler** and ships **zero runtime dependencies**, so the
 * reactivity convention (a function is reactive, a called value is read once)
 * is normally enforced by discipline. This command catches the one slip the
 * type system can't (see `docs/dx.md`): calling an accessor *directly* in a
 * reactive position — `{count()}` where `{count}` (or `{() => …}`) was meant —
 * which silently reads once and stops updating.
 *
 * It reuses the project's pinned `typescript` dev dependency (TypeScript 7, the
 * native port). TS 7 has **no in-process compiler API**: the parser lives in the
 * native binary and is reached through its server API. So each run spawns one
 * native server (`typescript/unstable/async`), hands it the sources through a
 * virtual filesystem, gets the parsed `SourceFile`s back, and walks them with the
 * guards from `typescript/unstable/ast/is`. The async API is used deliberately:
 * the sync API's channel reads a Node-internal stdout handle that Bun does not
 * expose, while the async one works under Bun.
 *
 * The modules are loaded lazily via dynamic `import(...)` (not static imports):
 *   - only `lint` needs TypeScript — the other commands (`build`/`dev`/`create`/
 *     `generate`, even `--version`) reach this module through `index.ts`, so a
 *     static import would make every one of them pay to load it on startup;
 *   - `@kanabun/cli` deliberately does not list `typescript` as a dependency
 *     (it's a root *dev* dependency, not a CLI runtime dep), so the parser is
 *     required only when `lint` actually runs — a published CLI without
 *     TypeScript still runs every other command.
 * Like `build`/`generate`, `lint()` never throws; failures — including a missing
 * or pre-7 `typescript` (see {@link loadTypeScript}) — come back as `logs`.
 *
 * Follow-up: TypeScript 7.1 drops the `unstable/` prefix (`typescript/async`,
 * `typescript/ast/is`, …) and reshapes the virtual-filesystem API; only this
 * module's loading/parsing seam changes then (see docs/dx.md §4).
 */
import { relative, resolve } from "node:path";
import type {
  CallExpression,
  Expression,
  Node,
  SourceFile,
} from "typescript/unstable/ast";
import type * as AstGuards from "typescript/unstable/ast/is";
import type { API as TypeScriptServerAPI } from "typescript/unstable/async";
import type { createVirtualFileSystem as CreateVirtualFileSystem } from "typescript/unstable/fs";
import { errorMessages } from "./errors";

/** A single lint problem at a source location. */
export interface LintFinding {
  /** File path (relative to {@link LintOptions.cwd} when reported by {@link lint}). */
  file: string;
  /** 1-based line. */
  line: number;
  /** 1-based column. */
  column: number;
  /** The rule that produced this finding (e.g. `"reactive-call-in-jsx"`). */
  rule: string;
  /** Human-readable description + suggested fix. */
  message: string;
}

export interface LintOptions {
  /** File globs (or paths) to lint. Defaults to `["**\/*.tsx"]`. */
  globs?: string[];
  /** Directory globs are resolved against. Defaults to the current directory. */
  cwd?: string;
}

export interface LintResult {
  /** True when there were no findings and no internal errors. */
  success: boolean;
  /** Every problem found, in file/scan order. */
  findings: LintFinding[];
  /** Internal error messages (bad cwd, parser load failure, …). Not findings. */
  logs: string[];
}

const RULE = "reactive-call-in-jsx";

/**
 * The slice of the TypeScript 7 API the linter needs: the native server client,
 * the virtual filesystem it parses from, and the AST guards.
 */
export interface TypeScriptParser {
  API: typeof TypeScriptServerAPI;
  createVirtualFileSystem: typeof CreateVirtualFileSystem;
  is: typeof AstGuards;
}

/** Load the TypeScript 7 modules the linter uses (see {@link TypeScriptParser}). */
async function importTypeScript(): Promise<TypeScriptParser> {
  const [server, fs, is] = await Promise.all([
    import("typescript/unstable/async"),
    import("typescript/unstable/fs"),
    import("typescript/unstable/ast/is"),
  ]);
  return { API: server.API, createVirtualFileSystem: fs.createVirtualFileSystem, is };
}

/**
 * Mirror the DOM runtime's rule (`dom.ts` → `applyProp`): a prop named `on*`
 * (length > 2) is always an event listener, never a reactive thunk — so a call
 * in its value is correct, not a slip. Keeping this identical to the runtime
 * means the linter never flags what the runtime treats as an event.
 */
function isEventName(name: string): boolean {
  return name.length > 2 && name[0] === "o" && name[1] === "n";
}

/**
 * A callee that looks like a reactive accessor read: a bare identifier
 * (`count`) or a property/element access chain (`store.count`, `obj["sig"]`).
 * Excludes calls whose callee is itself a call (`a()()`) or other shapes, where
 * intent is murkier — keeping false positives down for this syntactic rule.
 */
function isAccessorLikeCallee(is: typeof AstGuards, callee: Expression): boolean {
  return (
    is.isIdentifier(callee) ||
    is.isPropertyAccessExpression(callee) ||
    is.isElementAccessExpression(callee)
  );
}

/**
 * True when `error` is the module-resolution failure the `typescript` imports
 * raise when the dev dependency isn't installed — or is older than 7, which has
 * no `typescript/unstable/*` entry points (Bun reports both the same way).
 * `@kanabun/cli` doesn't depend on TypeScript itself (it's a dev-only dep), so a consumer can genuinely hit
 * this — worth a tailored hint instead of a raw resolver error.
 *
 * Keyed off the `code` (`*MODULE_NOT_FOUND`) plus a `typescript`-specific message
 * — deliberately **not** `instanceof Error`: Bun 1.3's `ResolveMessage` does not
 * extend `Error` (1.4's does), so an `instanceof` check would miss consumers
 * still on 1.3. Both Bun and Node set the same `code` on a failed dynamic import.
 */
export function isMissingTypeScript(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    typeof code === "string" &&
    code.includes("MODULE_NOT_FOUND") &&
    typeof message === "string" &&
    /Cannot find (package|module) ['"]typescript['"]/.test(message)
  );
}

/**
 * Load the pinned `typescript` parser. When it isn't installed (or predates 7),
 * throw a clear "install it" hint rather than leaking the raw resolver error;
 * any other import failure is rethrown untouched. `importer` is injectable so
 * the absent-/failed-load paths are unit-testable without uninstalling it.
 */
export async function loadTypeScript(
  importer: () => Promise<TypeScriptParser> = importTypeScript,
): Promise<TypeScriptParser> {
  try {
    return await importer();
  } catch (error) {
    if (isMissingTypeScript(error)) {
      throw new Error(
        "`kanabun lint` needs the `typescript` dev dependency (version 7 or later) " +
          "to parse sources. Install it with `bun add -d typescript@7`.",
      );
    }
    throw error;
  }
}

/** Virtual root the sources are mounted under for the native server. */
const VIRTUAL_ROOT = "/kanabun-lint";

/**
 * Parse TSX sources with one native-server session, returning their
 * `SourceFile`s in input order. Each source is mounted in a virtual filesystem
 * under a synthetic name (labels are applied by the caller), and the project is
 * configured for pure syntax: no default lib, no import resolution, so nothing
 * outside the given strings is read. The server is always closed afterwards.
 *
 * Known limitation: no timeout. A server that crashes or fails to start rejects
 * (and `lint()` logs it), but one that stays alive without answering would leave
 * the call pending — and killing it needs the client's private child handle, so
 * a bounded wait is a follow-up (see docs/dx.md §4).
 */
async function parseSources(
  ts: TypeScriptParser,
  sources: readonly string[],
): Promise<SourceFile[]> {
  const names = sources.map((_, i) => `${VIRTUAL_ROOT}/source-${i}.tsx`);
  const tsconfig = `${VIRTUAL_ROOT}/tsconfig.json`;
  const files: Record<string, string> = {
    [tsconfig]: JSON.stringify({
      compilerOptions: { jsx: "preserve", noLib: true, noResolve: true, types: [] },
      files: names,
    }),
  };
  // Drop a leading byte-order mark: the server counts it as a character, which
  // would shift every reported column (and the quoted callee) on that line.
  names.forEach((name, i) => (files[name] = sources[i]!.replace(/^\uFEFF/, "")));

  const api = new ts.API({ cwd: VIRTUAL_ROOT, fs: ts.createVirtualFileSystem(files) });
  try {
    const snapshot = await api.updateSnapshot({ openProjects: [tsconfig] });
    // The project and its files were created just above, so both lookups are
    // invariants; a violation surfaces as a thrown error that `lint()` logs.
    const program = snapshot.getProjects()[0]!.program;
    return await Promise.all(
      names.map(async (name) => (await program.getSourceFile(name))!),
    );
  } finally {
    await api.close();
  }
}

/**
 * Analyze a single TSX source string and return its findings. Exposed so the
 * rule can be unit-tested from fixture strings without touching the filesystem
 * ({@link lint} shares the same parse/walk, batched over all matched files).
 * `fileName` is only used to label findings.
 *
 * Note: unlike {@link lint}, this is not wrapped in the never-throw contract —
 * it rejects if the TypeScript parser can't be loaded (with an install hint when
 * `typescript` is absent or pre-7 — see {@link loadTypeScript}) or the native
 * server fails. Syntax errors do not reject: the parser yields a partial AST.
 */
export async function lintSource(
  source: string,
  fileName = "input.tsx",
): Promise<LintFinding[]> {
  const ts = await loadTypeScript();
  const [sf] = await parseSources(ts, [source]);
  return collectFindings(ts.is, sf!, fileName);
}

/** Walk the AST and flag accessor calls sitting in JSX reactive positions. */
function collectFindings(
  is: typeof AstGuards,
  sf: SourceFile,
  fileName: string,
): LintFinding[] {
  const findings: LintFinding[] = [];

  const report = (call: CallExpression): void => {
    const callee = call.expression.getText(sf);
    const { line, character } = sf.getLineAndCharacterOfPosition(call.getStart(sf));
    findings.push({
      file: fileName,
      line: line + 1,
      column: character + 1,
      rule: RULE,
      message:
        `\`${callee}()\` is called directly in a JSX reactive position, so it is ` +
        `read once and the view won't update. Pass \`${callee}\` to keep it ` +
        `reactive, or wrap it in a thunk: \`() => ${callee}()\`.`,
    });
  };

  // Scan one reactive-position expression for zero-arg accessor calls. Stop
  // descending at two kinds of boundary, so each is handled exactly once:
  //   - a nested function (arrow/function) is a deferred thunk — its calls run
  //     later and stay reactive, so they are not slips;
  //   - a nested JSX element/fragment opens its own reactive positions (its
  //     children and attributes), which the main `visit` walk reaches on its
  //     own. Descending into it here would double-count those calls.
  const scanReactive = (expr: Expression): void => {
    const walk = (node: Node): void => {
      if (
        is.isArrowFunction(node) ||
        is.isFunctionExpression(node) ||
        is.isJsxElement(node) ||
        is.isJsxFragment(node) ||
        is.isJsxSelfClosingElement(node)
      ) {
        return;
      }
      if (
        is.isCallExpression(node) &&
        node.arguments.length === 0 &&
        isAccessorLikeCallee(is, node.expression)
      ) {
        report(node);
      }
      node.forEachChild(walk);
    };
    walk(expr);
  };

  const visit = (node: Node): void => {
    if (is.isJsxExpression(node) && node.expression) {
      const parent = node.parent;
      if (is.isJsxAttribute(parent)) {
        // An attribute value. Skip event props (`on*`), which are listeners.
        const name = is.isIdentifier(parent.name)
          ? parent.name.text
          : parent.name.getText(sf);
        if (!isEventName(name)) scanReactive(node.expression);
      } else if (is.isJsxElement(parent) || is.isJsxFragment(parent)) {
        // A child expression (`<div>{…}</div>`, `<>{…}</>`).
        scanReactive(node.expression);
      }
      // Other parents (e.g. a spread `{...x}`) are not reactive positions.
    }
    node.forEachChild(visit);
  };
  visit(sf);

  return findings;
}

/**
 * Lint every file matched by `globs` and collect their findings. Never throws:
 * an internal failure (an unreadable cwd, a parser that won't load) comes back
 * as `success: false` with the reason in `logs`, mirroring {@link build} /
 * {@link generate}. Findings themselves are not errors — `success` is simply
 * "clean", so the CLI can distinguish a failed run from a run that found problems.
 */
export async function lint(options: LintOptions = {}): Promise<LintResult> {
  const cwd = resolve(options.cwd ?? ".");
  const globs = options.globs ?? ["**/*.tsx"];
  const findings: LintFinding[] = [];
  try {
    const seen = new Set<string>();
    const labels: string[] = [];
    const sources: string[] = [];
    for (const pattern of globs) {
      const glob = new Bun.Glob(pattern);
      for await (const match of glob.scan({ cwd, absolute: true })) {
        // node_modules is third-party; never lint it.
        if (match.includes("/node_modules/") || seen.has(match)) continue;
        seen.add(match);
        labels.push(relative(cwd, match));
        sources.push(await Bun.file(match).text());
      }
    }
    // Nothing matched: no need to load TypeScript or start the native server.
    if (sources.length > 0) {
      // One native-server session parses every file (starting it per file
      // would multiply its startup cost by the file count).
      const ts = await loadTypeScript();
      const files = await parseSources(ts, sources);
      files.forEach((sf, i) => findings.push(...collectFindings(ts.is, sf, labels[i]!)));
    }
    return { success: findings.length === 0, findings, logs: [] };
  } catch (error) {
    return { success: false, findings, logs: errorMessages(error) };
  }
}

/** Format findings as `file:line:col  rule  message` lines (one per finding). */
export function formatFindings(findings: LintFinding[]): string {
  return findings
    .map((f) => `${f.file}:${f.line}:${f.column}  ${f.rule}  ${f.message}`)
    .join("\n");
}

/**
 * The CLI's error for a failed run. An internal failure (logs) and lint problems
 * share the same non-zero exit but need different detail.
 */
export function lintFailureMessage(result: LintResult): string {
  const reason =
    result.logs.length > 0
      ? `\n${result.logs.join("\n")}`
      : ` ${result.findings.length} problem(s) found.`;
  return `kanabun: lint reported problems.${reason}`;
}
