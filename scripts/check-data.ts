/**
 * Vérifie un dossier de données précalculées : venues.json, spots.json et parks.json présents, non vides
 * et au format attendu par le code actuel. Sort en erreur sinon (le workflow lance alors le précalcul complet).
 *
 *   npx tsx scripts/check-data.ts dist/data/paris
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DATASET_VERSION } from "../src/lib/dataset";
import { SPOTS_VERSION } from "../src/lib/spots";
import { PARKS_VERSION } from "../src/lib/parks";

const dir = process.argv[2] ?? "public/data/paris";

const checks: [file: string, version: number, ok: (d: any) => boolean][] = [
  ["venues.json", DATASET_VERSION, (d) => Array.isArray(d.venues) && d.venues.length > 0],
  ["spots.json", SPOTS_VERSION, (d) => Array.isArray(d.benches) && d.benches.length > 0 && Array.isArray(d.fountains) && typeof d.hz === "string"],
  ["parks.json", PARKS_VERSION, (d) => Array.isArray(d.parks) && d.parks.length > 0],
];

let failed = false;
for (const [file, version, ok] of checks) {
  try {
    const d = JSON.parse(await readFile(join(dir, file), "utf8"));
    if (d.version !== version) throw new Error(`version ${d.version}, attendue ${version}`);
    if (!ok(d)) throw new Error("contenu vide ou incomplet");
    console.log(`${file} : ok (version ${version})`);
  } catch (e) {
    console.log(`${file} : ${(e as Error).message}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
