import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withPipelineLock } from "./sync-lock";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await withPipelineLock(async () => {
  // Per-run diff file: the end-of-run summary only ever reads the file this
  // run generated, so a failed persistence write cannot leak a stale diff
  // from an earlier run into the final reminder.
  const diffFile = path.join(
    tmpdir(),
    "r1999-box-rubbing-sync",
    `skin-mapping-diff-${randomUUID()}.json`,
  );
  // Per-run UTTU candidate, beside the committed snapshot so promotion is an
  // atomic rename. Only this run's children are told about it.
  const supplementCandidate = path.join(
    __dirname,
    "data",
    `uttu-supplement.staging-${randomUUID()}.json`,
  );
  const env = {
    ...process.env,
    R1999_SYNC_LOCK_HELD: "1",
    R1999_MAPPING_DIFF_FILE: diffFile,
    R1999_UTTU_SUPPLEMENT: supplementCandidate,
  };
  try {
    for (const script of [
      "sync:gl",
      "sync:cn",
      "sync:names",
      "sync:order",
      "sync:uttu",
      "build:source",
    ]) {
      execFileSync("npm", ["run", script], { stdio: "inherit", env });
    }
    execFileSync("npx", ["tsx", "scripts/sync-assets.ts"], {
      stdio: "inherit",
      env,
    });
    execFileSync("npm", ["run", "build:catalog"], {
      stdio: "inherit",
      env,
    });
    execFileSync("npm", ["run", "build:fingerprints", "--", "--sync-portraits"], {
      stdio: "inherit",
      env,
    });
    const file = existsSync(diffFile) ? diffFile : null;
    if (file) {
      try {
        const parsed = JSON.parse(readFileSync(file, "utf-8")) as {
          diff?: Array<{ id: string; baseId: string; name: string }>;
        };
        if (parsed.diff?.length) {
          console.log(
            `\n最終提醒：${parsed.diff.length} 個 CN 衣著未出現在 ArcanistMap（catalog 未收錄）`,
          );
          for (const entry of parsed.diff)
            console.log(`  - ${entry.id}（${entry.name}）`);
          console.log(`  清單：${file}`);
          console.log("  請人工確認；此提醒不會中斷更新流程。");
        }
      } catch {
        console.log("最終提醒：讀取本輪差異清單失敗，略過彙整。");
      }
    } else if (existsSync(path.dirname(diffFile))) {
      // 本輪 build:source 沒有產出差異檔（或持久化失敗）；中段提醒已是唯一來源。
      console.log(
        "最終提醒：本輪無法確認差異清單暫存；請回看 build:source 步驟的提醒輸出。",
      );
    }
  } finally {
    // An unfinished or unpromoted candidate never survives its run.
    rmSync(supplementCandidate, { force: true });
  }
});
