/**
 * npm run check:text            every interface text has an English and a Hindi version, with the same {parts}
 * npm run check:text -- --list  print what is missing as JSON
 *
 * Texts are found in the code: t("..."), <Rich text="...">, and the label tables and server
 * messages that are translated where they are shown.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/** Files whose texts are passed to t() somewhere else, and the property names that hold them. */
const TABLES: [file: string, props: string[]][] = [
  ["src/components/shell/NavLinks.tsx", ["label", "hint"]],
  ["src/components/shell/ThemeSegment.tsx", ["label"]],
  ["src/components/books/BooksTools.tsx", ["label"]],
  ["src/components/connect/ConnectCard.tsx", ["why"]],
  ["src/components/settings/IntegrationHealth.tsx", ["label", "does"]],
  ["src/components/ledger/LedgerTable.tsx", ["label"]],
  ["src/app/trust/page.tsx", ["label", "one"]],
  ["src/lib/plans.ts", ["forWhom", "features"]],
  ["src/lib/ledger.ts", ["draft", "awaiting_approval", "sent", "part_paid", "overdue", "paid", "disputed", "cancelled"]],
  ["src/lib/collect/home.ts", ["label"]],
];
const CONSTANTS: [file: string, names: string[]][] = [
  ["src/components/command/RunTimeline.tsx", ["STATUS_TEXT", "FINAL_VERB"]],
  ["src/components/home/HomeBoard.tsx", ["LABELS"]],
  ["src/components/home/DecisionCard.tsx", ["BUTTONS", "LABELS"]],
  ["src/components/settings/CollectionsSettings.tsx", ["STAGE"]],
  ["src/components/account/Onboarding.tsx", ["STEPS"]],
  ["src/components/account/SignInForm.tsx", ["SAID"]],
  ["src/app/notice/[id]/page.tsx", ["NO_INTEREST"]],
  ["src/hooks/useVoice.ts", ["ERROR_COPY"]],
  ["src/lib/plans.ts", ["EVERY_PLAN"]],
  ["src/lib/swytch/errors.ts", ["PLAN_FULL"]],
];
/** Server answers shown as they are: { error: "..." }, { message: "..." }, no("..."), bad("..."). */
const ANSWERS = ["src/app/api", "src/lib/owner-api.ts", "src/lib/collect/decide.ts", "src/lib/swytch/connect.ts", "src/components/home/post.ts"];

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)).map((e) => path.join(e.parentPath, e.name).replaceAll("\\", "/"));
const parse = (f: string) => ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const found = new Set<string>();
const add = (n: ts.Node | undefined): void => {
  if (!n) return;
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) void (/\p{L}{2}/u.test(n.text) && found.add(n.text));
  else if (ts.isConditionalExpression(n)) [n.whenTrue, n.whenFalse].forEach(add);
  else if (ts.isBinaryExpression(n)) [n.left, n.right].forEach(add);
  else if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isJsxExpression(n)) add(n.expression);
};
const deep = (n: ts.Node): void => {
  add(n);
  if (ts.isPropertyAssignment(n)) return deep(n.initializer);
  ts.forEachChild(n, deep);
};
const walk = (f: string, visit: (n: ts.Node) => void) => {
  const go = (n: ts.Node): void => (visit(n), ts.forEachChild(n, go));
  go(parse(f));
};

for (const f of [...files("src/app"), ...files("src/components"), ...files("src/lib")]) {
  walk(f, (n) => {
    if (ts.isCallExpression(n) && (n.expression.getText() === "t" || n.expression.getText() === "tr")) add(n.arguments[0]);
    if (ts.isJsxAttribute(n) && n.name.getText() === "text" && ts.isJsxSelfClosingElement(n.parent.parent) && n.parent.parent.tagName.getText() === "Rich") add(n.initializer);
  });
}
for (const [f, props] of TABLES) walk(f, (n) => void (ts.isPropertyAssignment(n) && props.includes(n.name.getText().replace(/"/g, "")) && deep(n.initializer)));
for (const [f, names] of CONSTANTS) walk(f, (n) => void (ts.isVariableDeclaration(n) && names.includes(n.name.getText()) && n.initializer && ts.forEachChild(n.initializer, function each(c): void { if (ts.isPropertyAssignment(c)) return void deep(c.initializer); if (ts.isArrayLiteralExpression(c)) return c.elements.slice(ts.isArrayLiteralExpression(n.initializer!) && c.elements.length > 1 ? 1 : 0).forEach(deep); deep(c); })));
walk("src/lib/swytch/tools.ts", (n) => void (ts.isCallExpression(n) && n.expression.getText() === "t" && [n.arguments[2], n.arguments[3]].forEach(add)));
walk("src/lib/guardrails/policies.ts", (n) => void (ts.isCallExpression(n) && n.expression.getText() === "e" && [n.arguments[3], n.arguments[5]].forEach(add)));
walk("src/components/command/CommandBar.tsx", (n) => void (ts.isReturnStatement(n) && add(n.expression)));
for (const f of ANSWERS.flatMap((a) => (a.endsWith(".ts") ? [a] : files(a)))) {
  if (f.includes("/guest/") || f.includes("/webhooks/")) continue;
  walk(f, (n) => {
    if (ts.isPropertyAssignment(n) && ["error", "message"].includes(n.name.getText())) add(n.initializer);
    if (ts.isCallExpression(n) && ["no", "yes", "bad"].includes(n.expression.getText())) add(n.arguments[0]);
  });
}

/** Label ids and program words that sit in the same tables. */
const NOT_TEXT = new Set(["angry", "dispute", "needs_time", "other", "paid_claim", "promise", "kind", "ref", "swy", "not found", "no sign-in link came back"]);
const texts = [...found].filter((s) => !NOT_TEXT.has(s) && !/^[a-z_]+(\.[a-z_0-9]+)+$/.test(s)).sort((a, b) => a.localeCompare(b));
const dicts = { en: JSON.parse(readFileSync("src/locales/en.json", "utf8")) as Record<string, string>, hi: JSON.parse(readFileSync("src/locales/hi.json", "utf8")) as Record<string, string> };
const parts = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
const missing = { en: texts.filter((s) => !(s in dicts.en)), hi: texts.filter((s) => !(s in dicts.hi)) };
if (process.argv.includes("--list")) {
  console.log(JSON.stringify(missing.en, null, 0));
} else {
  const wrong = Object.entries(dicts).flatMap(([lang, d]) => Object.entries(d).filter(([k, v]) => parts(k) !== parts(v)).map(([k]) => `${lang}: parts differ in "${k}"`));
  const unused = Object.entries(dicts).flatMap(([lang, d]) => Object.keys(d).filter((k) => !found.has(k)).map((k) => `${lang}: not used any more: "${k}"`));
  for (const line of [...missing.en.map((s) => `en: missing "${s}"`), ...missing.hi.map((s) => `hi: missing "${s}"`), ...wrong, ...unused]) console.error(line);
  if (missing.en.length + missing.hi.length + wrong.length + unused.length) process.exit(1);
  console.log(`${texts.length} texts, each in Hinglish, English and Hindi.`);
}
