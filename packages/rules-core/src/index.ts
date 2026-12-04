/**
 * A small, dependency-free rules core for Chinese Official Mahjong (MCR).
 *
 * The public API accepts compact tile ids (m1..m9, s1..s9, p1..p9,
 * z1..z7, and the convenient E/S/W/N/C/F/P aliases) so it can be shared by
 * uni-app, a server, and a future native wrapper.
 */

export type Suit = "m" | "s" | "p" | "z";
export type TileId = string;
export type TileInput = TileId | { suit: Suit; rank: number };

export interface Tile {
  readonly id: TileId;
  readonly suit: Suit;
  readonly rank: number;
}

export interface TileDefinition extends Tile {
  readonly label: string;
}

/** Stable display order shared by the uni-app picker and future native clients. */
export const TILE_DEFINITIONS: readonly TileDefinition[] = [
  ...(["m", "s", "p"] as const).flatMap((suit) => Array.from({ length: 9 }, (_, index) => ({
    id: `${suit}${index + 1}`,
    suit,
    rank: index + 1,
    label: `${index + 1}${suit === "m" ? "万" : suit === "s" ? "条" : "饼"}`,
  }))),
  ...(["东", "南", "西", "北", "中", "发", "白"] as const).map((label, index) => ({
    id: `z${index + 1}`,
    suit: "z" as const,
    rank: index + 1,
    label,
  })),
];

export type MeldType = "chi" | "peng" | "gang";

export interface Meld {
  readonly type: MeldType;
  readonly tiles: readonly TileInput[];
  /** Whether the meld is exposed. An an-gang is represented as gang/open:false. */
  readonly open?: boolean;
}

export type WinType = "discard" | "selfDraw";

export type InitialWin = boolean | "heaven" | "earth" | "human";

export interface ScoreInput {
  /** Concealed tiles, including the winning tile. Exposed tiles are in melds. */
  readonly tiles: readonly TileInput[];
  readonly melds?: readonly Meld[];
  readonly flowers?: readonly TileInput[] | number;
  readonly winType?: WinType;
  /** The tile that completed the hand, when known. */
  readonly winningTile?: TileInput;
  /** The final remaining copy of a tile, when known to the caller. */
  readonly lastTile?: TileInput;
  /** Whether the winning sequence involved a kong or replacement draw. */
  readonly kongInvolved?: boolean;
  /** Whether the win was made on the last tile of the wall. */
  readonly wallLast?: boolean;
  /** Initial hand win marker: true or one of heaven/earth/human. */
  readonly initialWin?: InitialWin;
  readonly seatWind?: TileInput;
  readonly roundWind?: TileInput;
}

export interface ValidationIssue {
  readonly code:
    | "wrong_tile_count"
    | "invalid_tile"
    | "tile_more_than_four"
    | "invalid_meld"
    | "meld_tile_count"
    | "invalid_context";
  readonly message: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
  readonly allTiles: readonly Tile[];
}

export type GroupType = "sequence" | "triplet" | "kong" | "pair";

export interface Group {
  readonly type: GroupType;
  readonly tiles: readonly Tile[];
  readonly open: boolean;
}

export interface Decomposition {
  readonly kind: "regular" | "sevenPairs" | "thirteenOrphans";
  readonly groups: readonly Group[];
}

export interface PatternResult {
  readonly id: string;
  readonly name: string;
  readonly fan: number;
  readonly evidence: string;
}

export interface ScoreResult {
  readonly valid: boolean;
  readonly meetsMinimum: boolean;
  readonly totalFan: number;
  readonly minimumFan: number;
  readonly patterns: readonly PatternResult[];
  readonly decompositions: readonly Decomposition[];
  readonly issues: readonly ValidationIssue[];
  readonly explanations: readonly string[];
}

const HONOR_ALIASES: Record<string, string> = {
  E: "z1",
  S: "z2",
  W: "z3",
  N: "z4",
  C: "z5",
  F: "z6",
  P: "z7",
};

const TERMINAL_OR_HONOR_IDS = new Set<string>([
  "m1", "m9", "s1", "s9", "p1", "p9",
  "z1", "z2", "z3", "z4", "z5", "z6", "z7",
]);

function canonicalId(value: TileInput): string {
  if (typeof value === "object") {
    return `${value.suit}${value.rank}`;
  }
  return HONOR_ALIASES[value] ?? value.toLowerCase();
}

export function parseTile(value: TileInput): Tile {
  const id = canonicalId(value);
  const match = /^([mspz])(\d)$/.exec(id);
  if (!match) throw new Error(`Invalid tile: ${String(value)}`);
  const suit = match[1] as Suit;
  const rank = Number(match[2]);
  if ((suit === "z" && (rank < 1 || rank > 7)) || (suit !== "z" && (rank < 1 || rank > 9))) {
    throw new Error(`Invalid tile: ${String(value)}`);
  }
  return { id, suit, rank };
}

function safeParse(value: TileInput): Tile | undefined {
  try { return parseTile(value); } catch { return undefined; }
}

function sameTile(a: Tile, b: Tile): boolean { return a.id === b.id; }

function tileFor(suit: Suit, rank: number): Tile {
  return { id: `${suit}${rank}`, suit, rank };
}

function countTiles(tiles: readonly Tile[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tile of tiles) counts.set(tile.id, (counts.get(tile.id) ?? 0) + 1);
  return counts;
}

function sortedIds(counts: Map<string, number>): string[] {
  return [...counts.keys()].filter((id) => (counts.get(id) ?? 0) > 0).sort(tileSort);
}

function tileSort(a: string, b: string): number {
  const order: Record<string, number> = { m: 0, s: 1, p: 2, z: 3 };
  const suitCmp = order[a[0]] - order[b[0]];
  return suitCmp || Number(a.slice(1)) - Number(b.slice(1));
}

function removeCount(counts: Map<string, number>, id: string, amount: number): void {
  const next = (counts.get(id) ?? 0) - amount;
  if (next < 0) throw new Error("Internal count underflow");
  if (next === 0) counts.delete(id); else counts.set(id, next);
}

function cloneCounts(counts: Map<string, number>): Map<string, number> {
  return new Map(counts);
}

function groupFromIds(ids: readonly string[], type: GroupType, open = false): Group {
  return { type, tiles: ids.map((id) => parseTile(id)), open };
}

function groupKey(group: Group): string {
  return `${group.type}:${group.tiles.map((tile) => tile.id).sort(tileSort).join(",")}:${group.open ? "o" : "c"}`;
}

function decompositionKey(decomposition: Decomposition): string {
  return `${decomposition.kind}|${decomposition.groups.map(groupKey).sort().join("|")}`;
}

function fixedMeldGroups(melds: readonly Meld[]): Group[] {
  return melds.map((meld) => {
    const tiles = meld.tiles.map(parseTile);
    const open = meld.open ?? meld.type !== "gang";
    const type: GroupType = meld.type === "chi" ? "sequence" : meld.type === "peng" ? "triplet" : "kong";
    return { type, tiles, open };
  });
}

/** Validate tile limits and meld shape before any scoring is attempted. */
export function validateHand(input: ScoreInput): ValidationResult {
  const issues: ValidationIssue[] = [];
  const concealed: Tile[] = [];
  for (const value of input.tiles) {
    const tile = safeParse(value);
    if (!tile) issues.push({ code: "invalid_tile", message: `无效牌：${String(value)}` });
    else concealed.push(tile);
  }

  const meldGroups: Group[] = [];
  for (const [name, value] of [["winningTile", input.winningTile], ["lastTile", input.lastTile], ["seatWind", input.seatWind], ["roundWind", input.roundWind]] as const) {
    if (value !== undefined && !safeParse(value)) issues.push({ code: "invalid_context", message: `${name} 包含无效牌` });
  }
  const melds = input.melds ?? [];
  for (const meld of melds) {
    const tiles = meld.tiles.map(safeParse);
    if (tiles.some((tile) => !tile)) {
      issues.push({ code: "invalid_meld", message: "副露中包含无效牌" });
      continue;
    }
    const parsed = tiles as Tile[];
    const expected = meld.type === "chi" ? 3 : meld.type === "peng" ? 3 : 4;
    if (parsed.length !== expected) {
      issues.push({ code: "meld_tile_count", message: `${meld.type} 应包含 ${expected} 张牌` });
      continue;
    }
    const ids = parsed.map((tile) => tile.id).sort(tileSort);
    const isSame = ids.every((id) => id === ids[0]);
    const isSequence = parsed[0].suit !== "z" && new Set(ids).size === 3 &&
      ids.every((id, index) => index === 0 || Number(id.slice(1)) === Number(ids[index - 1].slice(1)) + 1);
    if ((meld.type === "chi" && !isSequence) || (meld.type !== "chi" && !isSame)) {
      issues.push({ code: "invalid_meld", message: "副露牌型不符合吃、碰或杠的结构" });
      continue;
    }
    meldGroups.push({ type: meld.type === "chi" ? "sequence" : meld.type === "peng" ? "triplet" : "kong", tiles: parsed, open: meld.open ?? meld.type !== "gang" });
  }

  const allTiles = [...concealed, ...meldGroups.flatMap((group) => group.tiles)];
  if (allTiles.length !== 14) {
    issues.push({ code: "wrong_tile_count", message: `和牌应有 14 张牌，当前为 ${allTiles.length} 张` });
  }
  const counts = countTiles(allTiles);
  for (const [id, count] of counts) {
    if (count > 4) issues.push({ code: "tile_more_than_four", message: `${id} 超过 4 张` });
  }
  return { valid: issues.length === 0, issues, allTiles };
}

function enumerateRegular(concealed: readonly Tile[], melds: readonly Meld[]): Decomposition[] {
  const requiredGroups = 4 - melds.length;
  if (requiredGroups < 0) return [];
  const counts = countTiles(concealed);
  const output: Decomposition[] = [];

  const searchGroups = (remaining: Map<string, number>, groups: Group[], pair: Group | undefined): void => {
    if (remaining.size === 0) {
      if (pair && groups.length === requiredGroups) {
        const decomposition: Decomposition = { kind: "regular", groups: [...fixedMeldGroups(melds), ...groups, pair] };
        if (!output.some((item) => decompositionKey(item) === decompositionKey(decomposition))) output.push(decomposition);
      }
      return;
    }
    if (groups.length > requiredGroups) return;
    const firstId = sortedIds(remaining)[0];
    if (!firstId) return;
    const first = parseTile(firstId);
    const count = remaining.get(firstId) ?? 0;

    if (!pair && count >= 2) {
      const next = cloneCounts(remaining);
      removeCount(next, firstId, 2);
      searchGroups(next, groups, groupFromIds([firstId, firstId], "pair"));
    }
    if (groups.length >= requiredGroups) return;
    if (count >= 3) {
      const next = cloneCounts(remaining);
      removeCount(next, firstId, 3);
      searchGroups(next, [...groups, groupFromIds([firstId, firstId, firstId], "triplet")], pair);
    }
    if (first.suit !== "z" && first.rank <= 7) {
      const ids = [`${first.suit}${first.rank}`, `${first.suit}${first.rank + 1}`, `${first.suit}${first.rank + 2}`];
      if (ids.every((id) => (remaining.get(id) ?? 0) > 0)) {
        const next = cloneCounts(remaining);
        ids.forEach((id) => removeCount(next, id, 1));
        searchGroups(next, [...groups, groupFromIds(ids, "sequence")], pair);
      }
    }
  };

  searchGroups(counts, [], undefined);
  return output;
}

function isSevenPairs(tiles: readonly Tile[], melds: readonly Meld[]): boolean {
  if (melds.length > 0 || tiles.length !== 14) return false;
  const counts = countTiles(tiles);
  return counts.size === 7 && [...counts.values()].every((count) => count === 2);
}

function isThirteenOrphans(tiles: readonly Tile[], melds: readonly Meld[]): boolean {
  if (melds.length > 0 || tiles.length !== 14) return false;
  const counts = countTiles(tiles);
  if (counts.size !== 13) return false;
  if (![...TERMINAL_OR_HONOR_IDS].every((id) => (counts.get(id) ?? 0) >= 1)) return false;
  return [...counts.values()].some((count) => count === 2) && [...counts.values()].every((count) => count <= 2);
}

/** Enumerate all legal structures, including the three special MCR forms. */
export function decomposeHand(input: ScoreInput): Decomposition[] {
  const melds = input.melds ?? [];
  const concealed = input.tiles.map(parseTile);
  const output: Decomposition[] = [];
  if (isSevenPairs(concealed, melds)) output.push({ kind: "sevenPairs", groups: concealed.reduce<Group[]>((groups, tile, index, all) => {
    if (index === 0 || all[index - 1].id !== tile.id) groups.push({ type: "pair", tiles: [tile, tile], open: false });
    return groups;
  }, []) });
  if (isThirteenOrphans(concealed, melds)) output.push({ kind: "thirteenOrphans", groups: [] });
  output.push(...enumerateRegular(concealed, melds));
  const seen = new Set<string>();
  return output.filter((item) => { const key = decompositionKey(item); if (seen.has(key)) return false; seen.add(key); return true; });
}

function flowerCount(input: ScoreInput): number {
  if (typeof input.flowers === "number") return Math.max(0, Math.floor(input.flowers));
  return input.flowers?.length ?? 0;
}

function hasSuit(tiles: readonly Tile[], suit: Suit): boolean { return tiles.some((tile) => tile.suit === suit); }

function makePattern(id: string, name: string, fan: number, evidence: string): PatternResult {
  return { id, name, fan, evidence };
}

function isMeldGroup(group: Group): boolean {
  return group.type === "sequence" || group.type === "triplet" || group.type === "kong";
}

function isPungGroup(group: Group): boolean {
  return group.type === "triplet" || group.type === "kong";
}

function groupContainsOnly(group: Group, predicate: (tile: Tile) => boolean): boolean {
  return group.tiles.every(predicate);
}

function groupRank(group: Group): number | undefined {
  return group.tiles[0]?.rank;
}

function regularWith(
  decompositions: readonly Decomposition[],
  predicate: (groups: readonly Group[], pair: Group) => boolean,
): Decomposition | undefined {
  return decompositions.find((decomposition) => {
    if (decomposition.kind !== "regular") return false;
    const pair = decomposition.groups.find((group) => group.type === "pair");
    const groups = decomposition.groups.filter(isMeldGroup);
    return pair ? predicate(groups, pair) : false;
  });
}

function everyGroupIs(decomposition: Decomposition, predicate: (group: Group) => boolean): boolean {
  return decomposition.kind === "regular" && decomposition.groups.filter(isMeldGroup).every(predicate);
}

function hasSequenceStarts(decomposition: Decomposition, wanted: readonly string[]): boolean {
  if (decomposition.kind !== "regular") return false;
  const starts = new Set(decomposition.groups
    .filter((group) => group.type === "sequence")
    .map((group) => group.tiles.slice().sort((a, b) => a.rank - b.rank)[0]?.id));
  return wanted.every((id) => starts.has(id));
}

function isTerminalOrHonor(tile: Tile): boolean {
  return tile.suit === "z" || tile.rank === 1 || tile.rank === 9;
}

function isEvenNumbered(tile: Tile): boolean {
  return tile.suit !== "z" && tile.rank % 2 === 0;
}

function groupIsTerminalOrHonor(group: Group): boolean {
  return group.tiles.every(isTerminalOrHonor);
}

function groupIsEvenPung(group: Group): boolean {
  return isPungGroup(group) && group.tiles.every(isEvenNumbered);
}

/**
 * Score one hand. Pattern detection is intentionally explainable and versionable;
 * later releases can add the full 81-pattern table without changing this API.
 */
export function score(input: ScoreInput, options: { minimumFan?: number } = {}): ScoreResult {
  const minimumFan = options.minimumFan ?? 8;
  const validation = validateHand(input);
  if (!validation.valid) {
    return { valid: false, meetsMinimum: false, totalFan: 0, minimumFan, patterns: [], decompositions: [], issues: validation.issues, explanations: validation.issues.map((issue) => issue.message) };
  }

  const decompositions = decomposeHand(input);
  if (decompositions.length === 0) {
    const issue: ValidationIssue = { code: "wrong_tile_count", message: "牌面数量正确，但不能组成合法和牌结构" };
    return { valid: false, meetsMinimum: false, totalFan: 0, minimumFan, patterns: [], decompositions: [], issues: [issue], explanations: [issue.message] };
  }

  const tiles = validation.allTiles;
  const numbered = tiles.filter((tile) => tile.suit !== "z");
  const suits = new Set(numbered.map((tile) => tile.suit));
  const honors = tiles.some((tile) => tile.suit === "z");
  const patterns: PatternResult[] = [];
  const hasSevenPairs = decompositions.some((decomposition) => decomposition.kind === "sevenPairs");
  const hasThirteenOrphans = decompositions.some((decomposition) => decomposition.kind === "thirteenOrphans");
  const hasAllSameNumberedSuit = tiles.length > 0 && suits.size === 1 && !honors;
  const hasOneNumberedSuitWithHonors = tiles.length > 0 && suits.size === 1 && honors;
  const allSimples = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && tile.rank >= 2 && tile.rank <= 8);
  const noHonors = tiles.length > 0 && !honors;
  const missingOneSuit = suits.size === 2;
  // A hand may have an incidental 4-meld decomposition even when it is a
  // special form (for example, seven pairs can also be split into chows).
  // Group-based patterns must use the special form exclusively in that case.
  const regularDecompositions = (hasSevenPairs || hasThirteenOrphans)
    ? []
    : decompositions.filter((decomposition) => decomposition.kind === "regular");
  const allPungsDecomposition = regularDecompositions.find((decomposition) => everyGroupIs(decomposition, isPungGroup));
  const allChowsDecomposition = regularDecompositions.find((decomposition) => everyGroupIs(decomposition, (group) => group.type === "sequence"));
  const allDoublePungsDecomposition = regularDecompositions.find((decomposition) => {
    if (!everyGroupIs(decomposition, groupIsEvenPung)) return false;
    const pair = decomposition.groups.find((group) => group.type === "pair");
    return Boolean(pair && pair.tiles.every(isEvenNumbered));
  });
  const allTerminalsOrHonors = tiles.length > 0 && tiles.every(isTerminalOrHonor);
  const hasTerminal = tiles.some((tile) => tile.suit !== "z" && (tile.rank === 1 || tile.rank === 9));
  const allHonors = tiles.length > 0 && tiles.every((tile) => tile.suit === "z");
  const allTerminals = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && (tile.rank === 1 || tile.rank === 9));
  // 特殊和型十三幺不重复计混幺九等基本和型番种。
  const mixedTerminalsHonors = !hasThirteenOrphans && allTerminalsOrHonors && hasTerminal && honors;
  const allLarge = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && tile.rank >= 7);
  const allMiddle = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && tile.rank >= 4 && tile.rank <= 6);
  const allSmall = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && tile.rank <= 3);
  const greaterThanFive = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && tile.rank > 5);
  const lessThanFive = tiles.length > 0 && tiles.every((tile) => tile.suit !== "z" && tile.rank < 5);
  const allTypes = !hasThirteenOrphans && suits.size === 3 && honors;
  const dragonPungCount = regularDecompositions.reduce((max, decomposition) => Math.max(max, decomposition.groups
    .filter(isPungGroup)
    .filter((group) => group.tiles[0]?.suit === "z" && (group.tiles[0]?.rank ?? 0) >= 5)
    .length), 0);
  const terminalPungCount = regularDecompositions.reduce((max, decomposition) => Math.max(max, decomposition.groups
    .filter(isPungGroup)
    .filter(groupIsTerminalOrHonor).length), 0);
  const seatWind = input.seatWind ? safeParse(input.seatWind) : undefined;
  const roundWind = input.roundWind ? safeParse(input.roundWind) : undefined;
  const seatWindPung = seatWind && regularDecompositions.some((decomposition) => decomposition.groups
    .some((group) => isPungGroup(group) && sameTile(group.tiles[0], seatWind)));
  const roundWindPung = roundWind && regularDecompositions.some((decomposition) => decomposition.groups
    .some((group) => isPungGroup(group) && sameTile(group.tiles[0], roundWind)));
  const pureStraight = regularDecompositions.some((decomposition) =>
    (["m", "s", "p"] as const).some((suit) => hasSequenceStarts(decomposition, [`${suit}1`, `${suit}4`, `${suit}7`])));
  const mixedStraight = regularDecompositions.some((decomposition) => {
    const sequences = decomposition.groups.filter((group) => group.type === "sequence");
    for (const first of sequences) for (const second of sequences) for (const third of sequences) {
      if (first === second || first === third || second === third) continue;
      const selected = [first, second, third];
      const ranks = selected.map((group) => group.tiles.slice().sort((a, b) => a.rank - b.rank)[0]?.rank);
      const selectedSuits = new Set(selected.map((group) => group.tiles[0]?.suit));
      if (selectedSuits.size === 3 && new Set(ranks).size === 3 && [1, 4, 7].every((rank) => ranks.includes(rank))) return true;
    }
    return false;
  });
  const highPatternSuppressesPungs = allDoublePungsDecomposition || allHonors || allTerminals || mixedTerminalsHonors;

  if (hasThirteenOrphans) patterns.push(makePattern("thirteenOrphans", "十三幺", 88, "13 种幺九及字牌齐全，并有一张重复牌"));
  if (hasSevenPairs) patterns.push(makePattern("sevenPairs", "七对", 24, "14 张牌由 7 个对子组成"));
  if (allHonors) patterns.push(makePattern("allHonors", "字一色", 64, "和牌全部由风牌、箭牌组成"));
  if (allTerminals) patterns.push(makePattern("allTerminals", "清幺九", 64, "和牌全部由序数牌一、九组成"));
  if (mixedTerminalsHonors) patterns.push(makePattern("mixedTerminalsHonors", "混幺九", 32, "和牌全部由序数牌一、九和字牌组成"));
  if (hasAllSameNumberedSuit) patterns.push(makePattern("fullFlush", "清一色", 24, "和牌只包含一种序数牌花色"));
  else if (hasOneNumberedSuitWithHonors) patterns.push(makePattern("halfFlush", "混一色", 6, "和牌由一种序数牌花色和字牌组成"));
  if (allDoublePungsDecomposition) patterns.push(makePattern("allEvenPungs", "全双刻", 24, "所有面子均为 2、4、6、8 的刻子或杠，雀头也是偶数牌"));
  if (allLarge) patterns.push(makePattern("upperTiles", "全大", 24, "和牌只包含 7、8、9"));
  if (allMiddle) patterns.push(makePattern("middleTiles", "全中", 24, "和牌只包含 4、5、6"));
  if (allSmall) patterns.push(makePattern("lowerTiles", "全小", 24, "和牌只包含 1、2、3"));
  if (greaterThanFive && !allLarge) patterns.push(makePattern("upperFour", "大于五", 12, "和牌全部由 6、7、8、9 组成"));
  if (lessThanFive && !allSmall) patterns.push(makePattern("lowerFour", "小于五", 12, "和牌全部由 1、2、3、4 组成"));
  if (allPungsDecomposition && !highPatternSuppressesPungs) patterns.push(makePattern("allPungs", "碰碰和", 6, "四副面子全部为刻子或杠"));
  if (allChowsDecomposition) {
    patterns.push(makePattern("allChows", "平和", 2, "四副面子全部为顺子，雀头为序数牌"));
  }
  if (dragonPungCount > 0 && !allHonors && !allTerminals) patterns.push(makePattern("dragonPung", "箭刻", dragonPungCount * 2, `${dragonPungCount} 副箭牌刻子或杠`));
  if (roundWindPung && !allHonors && !allTerminals) patterns.push(makePattern("prevalentWind", "圈风刻", 2, "包含与圈风相同的风牌刻子或杠"));
  if (seatWindPung && !allHonors && !allTerminals) patterns.push(makePattern("seatWind", "门风刻", 2, "包含与门风相同的风牌刻子或杠"));
  if (terminalPungCount > 0 && !allHonors && !allTerminals && !mixedTerminalsHonors) patterns.push(makePattern("terminalPung", "幺九刻", terminalPungCount, `${terminalPungCount} 副幺九或字牌刻子/杠`));
  if (allTypes) patterns.push(makePattern("allTypes", "五门齐", 6, "万、条、饼、风牌和箭牌五类牌均出现"));
  if (pureStraight) patterns.push(makePattern("pureStraight", "清龙", 16, "同一花色包含 123、456、789 三副顺子"));
  if (mixedStraight) patterns.push(makePattern("mixedStraight", "花龙", 8, "三种花色分别组成 123、456、789"));
  if (allSimples && !allDoublePungsDecomposition) patterns.push(makePattern("allSimples", "断幺", 2, "和牌中没有 1、9 和字牌"));
  if (noHonors && !allTerminals && !mixedTerminalsHonors) patterns.push(makePattern("noHonors", "无字", 1, "和牌中没有风牌、箭牌"));
  if (missingOneSuit && !mixedTerminalsHonors) patterns.push(makePattern("oneVoidedSuit", "缺一门", 1, "序数牌只使用两种花色"));
  if (input.winType === "selfDraw") patterns.push(makePattern("selfDraw", "自摸", 1, "和牌方式为自己摸牌"));
  const flowers = flowerCount(input);
  if (flowers > 0) patterns.push(makePattern("flowerTiles", "花牌", flowers, `计入 ${flowers} 张花牌`));

  const totalFan = patterns.reduce((sum, pattern) => sum + pattern.fan, 0);
  const explanations = patterns.map((pattern) => `${pattern.name}：${pattern.fan} 番（${pattern.evidence}）`);
  return { valid: true, meetsMinimum: totalFan >= minimumFan, totalFan, minimumFan, patterns, decompositions, issues: [], explanations };
}

export function tileIdToLabel(value: TileInput): string {
  const tile = parseTile(value);
  if (tile.suit === "m") return `${tile.rank}万`;
  if (tile.suit === "s") return `${tile.rank}条`;
  if (tile.suit === "p") return `${tile.rank}饼`;
  return ["东", "南", "西", "北", "中", "发", "白"][tile.rank - 1];
}
