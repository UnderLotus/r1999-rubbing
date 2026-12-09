/**
 * sync:uttu-names — refresh only the exact-ID UTTU locale names.
 * This entry never touches supplement metadata, images, admission or release.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import { withPipelineLock } from "./sync-lock";
import { refreshUttuNames } from "./uttu-names";

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void withPipelineLock(async () => {
    console.log("sync:uttu-names — exact-ID locale names\n");
    const refreshed = refreshUttuNames();
    for (const warning of refreshed.warnings) console.warn(`  warning: ${warning}`);
    console.log(
      `names: ${refreshed.characters} characters, ${refreshed.psychubes} psychubes`,
    );
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
