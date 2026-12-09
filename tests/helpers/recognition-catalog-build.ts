/** 產出物讀取與乾淨環境重建的測試輔助（票 03：§3.2 clean-build、§11.6 動態擴充）。 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/** 讀出 build 產生的 `export const x = [...]` 陣列（與上游 generated-catalog 同一慣例）。 */
export function readGeneratedArray<T>(file: string): T[] {
  const text = readFileSync(file, "utf-8");
  const match = text.match(/=\s*(\[[\s\S]*\]);\s*$/);
  if (!match) throw new Error("cannot parse generated array: " + file);
  return JSON.parse(match[1]) as T[];
}

/**
 * 複製一份不依賴 sibling repo 的 repo 樹（scripts、src、public、package.json），
 * node_modules 以符號連結共用；在建置與擴充測試中當作乾淨環境。
 */
export function createRepoTreeCopy(): string {
  const tree = mkdtempSync(path.join(tmpdir(), "r1999-box-rubbing-catalog-"));
  for (const entry of ["package.json", "tsconfig.json", "scripts", "src", "public"])
    cpSync(path.join(REPO_ROOT, entry), path.join(tree, entry), { recursive: true });
  symlinkSync(path.join(REPO_ROOT, "node_modules"), path.join(tree, "node_modules"), "dir");
  return tree;
}

/** 在指定樹下執行 build 腳本（預設輸出路徑相對於該樹）。 */
export function runCatalogBuild(tree: string, args: string[] = []): string {
  return execFileSync(
    path.join(REPO_ROOT, "node_modules/.bin/tsx"),
    [path.join(tree, "scripts/build-recognition-catalog.ts"), ...args],
    { cwd: tree, encoding: "utf-8" },
  );
}
