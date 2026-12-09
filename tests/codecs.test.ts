import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConfirmedCharacter, ConfirmedPsychube } from "../src/recognition/contract";
import { decodeRosterShareCode, encodeRosterShareCode } from "../src/codecs/rosterCodec";
import { decodeFleetShareToken, encodeFleetShareToken } from "../src/codecs/fleetCodec";
import { buildExportLinks } from "../src/codecs/exportLinks";

const sampleChars: ConfirmedCharacter[] = [
  { id: "3105", insight: 3, level: 60, portray: 3, variant: "310504" }, // Flutterpage skin
  { id: "3079", insight: 3, level: 60, portray: 2, variant: "307905" }, // 6 skin
  { id: "3094", insight: 0, level: 1, portray: 0, variant: "309401" },  // J default variant
  { id: "3023", insight: 2, level: 50, portray: 5, variant: null },     // Sonetto unknown skin -> null
];

const samplePsychubes: ConfirmedPsychube[] = [
  { psychubeId: "1565", amplification: 1 },
  { psychubeId: "1560", amplification: 5 },
  { psychubeId: "1540", amplification: 3 },
];

test("Roster v2 codec round-trips characters, portray, and non-default skins", () => {
  const token = encodeRosterShareCode(sampleChars);
  const decoded = decodeRosterShareCode(token);
  assert.ok(decoded, "token should decode cleanly");
  assert.deepEqual(Object.keys(decoded.characters).sort(), [
    "302301",
    "307901",
    "309401",
    "310501",
  ]);
  assert.equal(decoded.characters["310501"]?.portray, 3);
  assert.equal(decoded.characters["302301"]?.portray, 5);
  assert.equal(decoded.activeVariant["310501"], "310504");
  assert.equal(decoded.activeVariant["307901"], "307905");
  // Default variant and null variant should not be written as custom skins
  assert.equal(decoded.activeVariant["309401"], undefined);
  assert.equal(decoded.activeVariant["302301"], undefined);
  assert.equal(decoded.defaultSkinMode, "initial");
  assert.equal(decoded.showFutureSight, false);

  const futureToken = encodeRosterShareCode(sampleChars, undefined, { showFutureSight: true });
  const decodedFuture = decodeRosterShareCode(futureToken);
  assert.equal(decodedFuture?.showFutureSight, true);
});

test("Fleet v6 codec round-trips characters, builds, skins, and psychubes", () => {
  const token = encodeFleetShareToken(sampleChars, samplePsychubes);
  const decoded = decodeFleetShareToken(token);
  assert.ok(decoded, "token should decode cleanly");
  assert.deepEqual(Object.keys(decoded.characters).sort(), ["3023", "3079", "3094", "3105"]);
  assert.deepEqual(decoded.characters["3105"], {
    insight: 3,
    level: 60,
    portray: 3,
    resonance: 1,
    activeVariant: "310504",
  });
  assert.deepEqual(decoded.characters["3094"], {
    insight: 0,
    level: 1,
    portray: 0,
    resonance: 1,
    activeVariant: null,
  });
  assert.deepEqual(decoded.characters["3023"], {
    insight: 2,
    level: 50,
    portray: 5,
    resonance: 1,
    activeVariant: null,
  });
  assert.deepEqual(decoded.psychubes, {
    "1540": 3,
    "1560": 5,
    "1565": 1,
  });
});

test("buildExportLinks hides Roster URL when only psychubes exist", () => {
  const psyOnly = buildExportLinks([], samplePsychubes);
  assert.equal(psyOnly.rosterUrl, null);
  assert.ok(psyOnly.fleetUrl?.startsWith("https://underlotus.github.io/r1999-timekeeper-fleet/#p="));

  const both = buildExportLinks(sampleChars, samplePsychubes);
  assert.ok(both.rosterUrl?.startsWith("https://underlotus.github.io/r1999-roster/#b="));
  assert.ok(both.fleetUrl?.startsWith("https://underlotus.github.io/r1999-timekeeper-fleet/#p="));

  const empty = buildExportLinks([], []);
  assert.equal(empty.rosterUrl, null);
  assert.equal(empty.fleetUrl, null);
});

test("Roster and Fleet codecs both keep the first occurrence on duplicate IDs", () => {
  const dupChars: ConfirmedCharacter[] = [
    { id: "3105", insight: 3, level: 60, portray: 3, variant: "310504" },
    { id: "3105", insight: 1, level: 10, portray: 0, variant: "310501" },
  ];
  const dupPsys: ConfirmedPsychube[] = [
    { psychubeId: "1560", amplification: 5 },
    { psychubeId: "1560", amplification: 1 },
  ];

  const rosterDecoded = decodeRosterShareCode(encodeRosterShareCode(dupChars));
  assert.equal(rosterDecoded?.characters["310501"]?.portray, 3);
  assert.equal(rosterDecoded?.activeVariant["310501"], "310504");

  const fleetDecoded = decodeFleetShareToken(encodeFleetShareToken(dupChars, dupPsys));
  assert.equal(fleetDecoded?.characters["3105"]?.portray, 3);
  assert.equal(fleetDecoded?.characters["3105"]?.level, 60);
  assert.equal(fleetDecoded?.characters["3105"]?.activeVariant, "310504");
  assert.equal(fleetDecoded?.psychubes["1560"], 5);
});
