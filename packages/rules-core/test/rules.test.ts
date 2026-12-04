import assert from "node:assert/strict";
import { decomposeHand, parseTile, score, validateHand } from "../src/index.ts";

const sevenPairs = ["m1", "m1", "m2", "m2", "m3", "m3", "m4", "m4", "m5", "m5", "m6", "m6", "m7", "m7"];

assert.equal(parseTile("E").id, "z1");
assert.equal(validateHand({ tiles: sevenPairs }).valid, true);
assert.equal(score({ tiles: sevenPairs, winType: "selfDraw" }).valid, true);
const sevenResult = score({ tiles: sevenPairs, winType: "selfDraw" });
assert.equal(sevenResult.totalFan, 50);
assert.equal(sevenResult.meetsMinimum, true);
assert.ok(sevenResult.patterns.some((pattern) => pattern.id === "sevenPairs"));

const regular = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "s2", "s3", "s4", "p5", "p5"];
assert.ok(decomposeHand({ tiles: regular }).some((item) => item.kind === "regular"));
assert.equal(score({ tiles: regular }).valid, true);

const thirteenOrphans = ["m1", "m9", "s1", "s9", "p1", "p9", "E", "S", "W", "N", "C", "F", "P", "m1"];
const orphanResult = score({ tiles: thirteenOrphans });
assert.equal(orphanResult.valid, true);
assert.equal(orphanResult.patterns[0]?.id, "thirteenOrphans");
assert.equal(orphanResult.totalFan, 88);

assert.equal(score({ tiles: ["m1"] }).valid, false);
assert.equal(score({ tiles: [...sevenPairs, "m8"] }).valid, false);
assert.equal(score({ tiles: [...sevenPairs.slice(0, 12), "m8", "m9"] }).valid, false);

console.log("rules-core tests passed");
