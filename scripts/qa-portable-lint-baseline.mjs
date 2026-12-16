import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { ESLint } from "eslint";

// Read-only lint comparison. Existing baseline findings are documented, never
// suppressed or repaired here. No generated artifacts or credentials are read.
const root = process.cwd();
const baseline = process.argv[2] || "90cb82aaa45c63930d642fd9a2a70468b9e0957f";
const directory = path.resolve(root, process.argv[3] || "qa-evidence/portable-completion-20261215/lint-audit");
const relativeOutput = path.relative(root, directory);
if (!relativeOutput || relativeOutput.startsWith("..") || path.isAbsolute(relativeOutput)) throw Error("Choose an evidence directory inside this workspace.");
const git = (...args) => execFileSync("git", args, { cwd: root, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
const lines = value => value.toString("utf8").trim().split(/\r?\n/).filter(Boolean);
const normalize = filename => path.relative(root, filename).replaceAll("\\", "/");
const sourcePattern = /^(?:app|lib|components|desktop|scripts|tests)\/.*\.(?:[cm]?js|jsx|ts|tsx)$/;
const changedFiles = () => [...new Set([
  ...lines(git("diff", "--name-only", "--diff-filter=ACMRTUXB", baseline, "--", "app", "lib", "components", "desktop", "scripts", "tests")),
  ...lines(git("ls-files", "--others", "--exclude-standard", "--", "app", "lib", "components", "desktop", "scripts", "tests")),
])].filter(file => sourcePattern.test(file) && fs.existsSync(path.join(root, file))).sort();
const baselineFiles = new Set(lines(git("ls-tree", "-r", "--name-only", baseline)));
const sha = buffer => crypto.createHash("sha256").update(buffer).digest("hex");
const blob = filename => git("show", baseline + ":" + filename);
const hashFiles = files => Object.fromEntries(files.map(file => [file, sha(fs.readFileSync(path.join(root, file)))]));
const message = item => ({
  ruleId: item.ruleId ?? null, severity: item.severity, message: item.message,
  messageId: item.messageId ?? null, line: item.line ?? null, column: item.column ?? null,
  endLine: item.endLine ?? null, endColumn: item.endColumn ?? null,
});
const result = item => ({
  file: normalize(item.filePath), errors: item.errorCount, warnings: item.warningCount,
  messages: item.messages.map(message),
});
const signature = item => JSON.stringify([item.ruleId, item.severity, item.messageId, item.message]);
function introduced(current, previous) {
  const frequencies = new Map();
  for (const item of previous) { const key = signature(item); frequencies.set(key, (frequencies.get(key) || 0) + 1); }
  return current.filter(item => {
    const key = signature(item), count = frequencies.get(key) || 0;
    if (count) { frequencies.set(key, count - 1); return false; }
    return true;
  });
}
const totals = results => ({ files: results.length, errors: results.reduce((sum, item) => sum + item.errors, 0), warnings: results.reduce((sum, item) => sum + item.warnings, 0) });
const equalBytes = filename => {
  const current = fs.readFileSync(path.join(root, filename));
  const previous = baselineFiles.has(filename) ? blob(filename) : null;
  return { file: filename, currentSha256: sha(current), baselineSha256: previous ? sha(previous) : null, identicalBytes: previous ? current.equals(previous) : false };
};
const startFiles = changedFiles(), before = hashFiles(startFiles);
const lint = new ESLint({ cwd: root, ignorePatterns: ["artifacts/**", "qa-evidence/**"] });
const startedAt = new Date().toISOString();
const full = (await lint.lintFiles(["."])).map(result);
const scopedSet = new Set(startFiles);
const scoped = full.filter(item => scopedSet.has(item.file));
const ignored = [];
for (const filename of startFiles) if (!scoped.some(item => item.file === filename)) ignored.push({ file: filename, ignored: await lint.isPathIgnored(path.join(root, filename)) });

const previousByFile = new Map();
async function baselineLint(filename) {
  if (previousByFile.has(filename)) return previousByFile.get(filename);
  const results = baselineFiles.has(filename)
    ? (await lint.lintText(blob(filename).toString("utf8"), { filePath: path.join(root, filename), warnIgnored: false })).map(result)
    : [{ file: filename, errors: 0, warnings: 0, messages: [] }];
  const value = results[0] || { file: filename, errors: 0, warnings: 0, messages: [] };
  previousByFile.set(filename, value); return value;
}
const baselineScoped = [];
const newFindings = [];
for (const current of scoped) {
  const previous = await baselineLint(current.file); baselineScoped.push(previous);
  newFindings.push(...introduced(current.messages, previous.messages).map(item => ({ file: current.file, ...item })));
}
const fullErrorFiles = full.filter(item => item.errors > 0);
const baselineErrors = [], fullErrorProof = [], unexplainedErrors = [];
for (const current of fullErrorFiles) {
  const previous = await baselineLint(current.file); baselineErrors.push(previous);
  const errors = introduced(current.messages.filter(item => item.severity === 2), previous.messages.filter(item => item.severity === 2));
  unexplainedErrors.push(...errors.map(item => ({ file: current.file, ...item })));
  fullErrorProof.push({ ...equalBytes(current.file), errors: current.errors, baselineErrors: previous.errors, sameErrorMessages: errors.length === 0 });
}
const configuration = ["eslint.config.mjs", "package.json", "package-lock.json", "tsconfig.json"].filter(file => fs.existsSync(path.join(root, file))).map(equalBytes);
const representativeConfig = await lint.calculateConfigForFile(path.join(root, "app/pos/pos-desk-client.tsx"));
const parserOptions = representativeConfig.languageOptions?.parserOptions || {};
const finalFiles = changedFiles(), after = hashFiles(finalFiles);
const sourceStable = JSON.stringify(startFiles) === JSON.stringify(finalFiles) && JSON.stringify(before) === JSON.stringify(after);
const sourceChangesDuringRun = [...new Set([...startFiles, ...finalFiles])].filter(file => before[file] !== after[file]);
const eslintConfigurationStable = configuration.find(item => item.file === "eslint.config.mjs")?.identicalBytes === true;
const report = {
  baseline, startedAt, finishedAt: new Date().toISOString(),
  scope: "Changed/new app, lib, components, desktop, scripts and tests code; generated artifacts/evidence excluded.",
  sourceStable, sourceHashesAtStart: before, sourceHashes: after, sourceChangesDuringRun, configuration,
  eslintParserUsesTypeProject: Boolean(parserOptions.project || parserOptions.projectService),
  full: totals(full), scoped: totals(scoped), baselineScoped: totals(baselineScoped),
  unchangedBaselineFindings: scoped.reduce((sum, item) => sum + item.messages.length, 0) - newFindings.length,
  introducedFindings: newFindings, ignoredScopedFiles: ignored,
  fullErrorFiles: fullErrorProof,
  fullErrorsExplainedByBaseline: unexplainedErrors.length === 0 && fullErrorProof.every(item => item.identicalBytes && item.sameErrorMessages),
  unexplainedFullErrors: unexplainedErrors,
  passed: sourceStable && eslintConfigurationStable && newFindings.length === 0 && unexplainedErrors.length === 0 && fullErrorProof.every(item => item.identicalBytes && item.sameErrorMessages),
  notes: [
    "Baseline text is linted through ESLint.lintText with each original filename and the unchanged workspace ESLint configuration/dependencies.",
    "Finding comparison keeps rule, severity and exact message; line shifts caused by intended edits do not turn existing findings into new ones.",
    "Full lint remains nonzero when baseline errors exist. This comparison never changes rules, suppresses findings or fixes unrelated baseline code.",
  ],
};
fs.mkdirSync(directory, { recursive: true });
for (const [name, value] of Object.entries({ "current-full-eslint.json": full, "current-scoped-eslint.json": scoped, "baseline-scoped-eslint.json": baselineScoped, "baseline-error-eslint.json": baselineErrors, "audit.json": report }))
  fs.writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2) + "\n");
console.log(JSON.stringify({ passed: report.passed, sourceStable, full: report.full, scoped: report.scoped, introduced: newFindings.length, baselineErrorFiles: fullErrorProof.length, fullErrorsExplainedByBaseline: report.fullErrorsExplainedByBaseline, report: path.join(relativeOutput, "audit.json") }));
process.exitCode = report.passed ? 0 : 1;
