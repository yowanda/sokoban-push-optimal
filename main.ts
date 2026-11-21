// Push-optimal Sokoban solver.
//
// One run answers every instance of a set: it reads /input/<id>/level.txt
// (i001..i005, XSB) and writes /output/<id>/solution.txt with the player's
// moves in LURD. The generated levels are a 1-wide hallway with 1-4 rooms
// off it, each room holding 3-4 boxes and as many goals, and a box pushed
// out of a room can never return -- so every box stays in its room and the
// level optimum is the sum of the rooms' optima. This program therefore
// solves each room independently, push-optimally, with A* over pushes
// (player reachability by BFS between pushes, min-assignment heuristic,
// corner / wall-line / 2x2 deadlock pruning), then stitches the room
// solutions together with plain hallway walks (walks never push, so they
// are free). If the room decomposition does not fit a level, it falls back
// to the same search on the whole level, then to a greedy best-first
// search. All budgets are by work (node expansions), never by the clock,
// so two runs write identical bytes.
//
// Node 22, erasable TypeScript only, no dependencies, no network.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIRS = [
  { dr: -1, dc: 0, ch: "u" },
  { dr: 1, dc: 0, ch: "d" },
  { dr: 0, dc: -1, ch: "l" },
  { dr: 0, dc: 1, ch: "r" },
];

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const IDS = ["i001", "i002", "i003", "i004", "i005"];
const NODE_CAP = 600000;

type Level = {
  w: number;
  h: number;
  floor: Uint8Array;
  goals: number[];
  boxes: number[];
  player: number;
};

function parseLevel(text: string): Level {
  const raw = text.replace(/\r/g, "").split("\n");
  while (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  const h = raw.length;
  let w = 0;
  for (const r of raw) if (r.length > w) w = r.length;
  const floor = new Uint8Array(w * h);
  const goals: number[] = [];
  const boxes: number[] = [];
  let player = -1;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ch = c < raw[r].length ? raw[r][c] : "#";
      const i = r * w + c;
      if (ch !== "#") floor[i] = 1;
      if (ch === "." || ch === "*" || ch === "+") goals.push(i);
      if (ch === "$" || ch === "*") boxes.push(i);
      if (ch === "@" || ch === "+") player = i;
    }
  }
  boxes.sort((a, b) => a - b);
  goals.sort((a, b) => a - b);
  return { w, h, floor, goals, boxes, player };
}

function rc(i: number, w: number): [number, number] {
  return [Math.floor(i / w), i % w];
}

// BFS distances from `start` over cells where `pass` is 1. -1 = unreachable.
function bfsDist(
  start: number,
  pass: Uint8Array,
  w: number,
  h: number,
): Int32Array {
  const dist = new Int32Array(w * h).fill(-1);
  if (!pass[start]) return dist;
  const q: number[] = [start];
  dist[start] = 0;
  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    const [r, c] = rc(cur, w);
    for (const d of DIRS) {
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nr >= h || nc < 0 || nc >= w) continue;
      const ni = nr * w + nc;
      if (!pass[ni] || dist[ni] !== -1) continue;
      dist[ni] = dist[cur] + 1;
      q.push(ni);
    }
  }
  return dist;
}

// BFS walk from `start` to `target` over cells where `pass` is 1.
// Returns the move letters, or null when unreachable.
function bfsPath(
  start: number,
  target: number,
  pass: Uint8Array,
  w: number,
  h: number,
): string | null {
  if (start === target) return "";
  const prev = new Int32Array(w * h).fill(-2);
  const prevCh = new Array<string>(w * h).fill("");
  const q: number[] = [start];
  prev[start] = -1;
  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    const [r, c] = rc(cur, w);
    for (const d of DIRS) {
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nr >= h || nc < 0 || nc >= w) continue;
      const ni = nr * w + nc;
      if (!pass[ni] || prev[ni] !== -2) continue;
      prev[ni] = cur;
      prevCh[ni] = d.ch;
      if (ni === target) {
        const out: string[] = [];
        let x = ni;
        while (x !== start) {
          out.push(prevCh[x]);
          x = prev[x];
        }
        out.reverse();
        return out.join("");
      }
      q.push(ni);
    }
  }
  return null;
}

// All permutations of [0..n).
function permutations(n: number): number[][] {
  const out: number[][] = [];
  const a: number[] = [];
  for (let i = 0; i < n; i++) a.push(i);
  const rec = (k: number): void => {
    if (k === n) {
      out.push(a.slice());
      return;
    }
    for (let i = k; i < n; i++) {
      const t = a[k];
      a[k] = a[i];
      a[i] = t;
      rec(k + 1);
      const t2 = a[k];
      a[k] = a[i];
      a[i] = t2;
    }
  };
  rec(0);
  return out;
}

type SearchNode = {
  boxes: number[];
  player: number;
  g: number;
  parent: number;
  seg: string;
};

type SearchResult = { moves: string; endPlayer: number; pushes: number } | null;

// Push-space search over one confined area.
//   boxFloor: cells boxes may occupy; moveFloor: cells the player may walk
//   (boxFloor plus, for a room, its hallway entry cell). Boxes and goals
//   are given sorted. `optimal` picks A* (push-optimal) or greedy
//   best-first (any solution, fewer expansions).
function pushSearch(
  lv: Level,
  boxFloor: Uint8Array,
  moveFloor: Uint8Array,
  startBoxes: number[],
  goals: number[],
  startPlayer: number,
  optimal: boolean,
  nodeCap: number,
): SearchResult {
  const { w, h } = lv;
  const n = w * h;
  const goalSet = new Uint8Array(n);
  for (const g of goals) goalSet[g] = 1;

  // Cells where a box can never reach a goal: corners and wall-line
  // stretches with no goal on them.
  const dead = new Uint8Array(n);
  const isWall = (i: number): boolean => !boxFloor[i];
  for (let i = 0; i < n; i++) {
    if (!boxFloor[i] || goalSet[i]) continue;
    const [r, c] = rc(i, w);
    const up = r === 0 || isWall(i - w);
    const down = r === h - 1 || isWall(i + w);
    const left = c === 0 || isWall(i - 1);
    const right = c === w - 1 || isWall(i + 1);
    if ((up && left) || (up && right) || (down && left) || (down && right)) {
      dead[i] = 1;
    }
  }
  // Wall-line: for each wall side, the maximal run of cells hugging that
  // wall; if the run holds no goal, every cell in it is dead.
  const markWallLine = (side: number): void => {
    for (let i = 0; i < n; i++) {
      if (!boxFloor[i] || goalSet[i] || dead[i]) continue;
      const [r, c] = rc(i, w);
      let wallNeighbour = false;
      let dr = 0;
      let dc = 0;
      if (side === 0) {
        wallNeighbour = r === 0 || isWall(i - w);
        dr = 0;
        dc = 1;
      } else if (side === 1) {
        wallNeighbour = r === h - 1 || isWall(i + w);
        dr = 0;
        dc = 1;
      } else if (side === 2) {
        wallNeighbour = c === 0 || isWall(i - 1);
        dr = 1;
        dc = 0;
      } else {
        wallNeighbour = c === w - 1 || isWall(i + 1);
        dr = 1;
        dc = 0;
      }
      if (!wallNeighbour) continue;
      const run: number[] = [i];
      let hasGoal = false;
      let endsBlocked = 0;
      for (const sgn of [1, -1]) {
        let nr = r + dr * sgn;
        let nc = c + dc * sgn;
        let blocked = false;
        while (nr >= 0 && nr < h && nc >= 0 && nc < w) {
          const ni = nr * w + nc;
          if (!boxFloor[ni]) {
            blocked = true;
            break;
          }
          let wn = false;
          if (side === 0) wn = nr === 0 || isWall(ni - w);
          else if (side === 1) wn = nr === h - 1 || isWall(ni + w);
          else if (side === 2) wn = nc === 0 || isWall(ni - 1);
          else wn = nc === w - 1 || isWall(ni + 1);
          if (!wn) break;
          run.push(ni);
          if (goalSet[ni]) hasGoal = true;
          nr += dr * sgn;
          nc += dc * sgn;
        }
        if (nr < 0 || nr >= h || nc < 0 || nc >= w) blocked = true;
        if (blocked) endsBlocked++;
      }
      // Dead only when the run is enclosed at both ends (a box cannot
      // slide off either end onto a cell away from the wall) and holds no
      // goal; an open end lets a box slide out and reach a goal elsewhere.
      if (!hasGoal && endsBlocked === 2) for (const cell of run) dead[cell] = 1;
    }
  };
  for (let s = 0; s < 4; s++) markWallLine(s);

  // All-pairs shortest paths over boxFloor (ignoring boxes) for the
  // assignment heuristic.
  const distFrom = new Map<number, Int32Array>();
  const boxCells: number[] = [];
  for (let i = 0; i < n; i++) if (boxFloor[i]) boxCells.push(i);
  for (const cell of boxCells) distFrom.set(cell, bfsDist(cell, boxFloor, w, h));

  const perms = permutations(goals.length);
  const heuristic = (boxes: number[]): number => {
    let best = Infinity;
    for (const p of perms) {
      let sum = 0;
      let ok = true;
      for (let bi = 0; bi < boxes.length; bi++) {
        const d = distFrom.get(boxes[bi])![goals[p[bi]]];
        if (d < 0) {
          ok = false;
          break;
        }
        sum += d;
      }
      if (ok && sum < best) best = sum;
    }
    return best;
  };

  const isGoalState = (boxes: number[]): boolean => {
    for (let i = 0; i < boxes.length; i++) if (!goalSet[boxes[i]]) return false;
    return true;
  };

  // 2x2 frozen block: four cells that are all wall-or-box, holding a box
  // that is not on a goal, can never move.
  const hasFrozenBlock = (boxes: number[]): boolean => {
    const boxSet = new Uint8Array(n);
    for (const b of boxes) boxSet[b] = 1;
    for (let r = 0; r + 1 < h; r++) {
      for (let c = 0; c + 1 < w; c++) {
        const cells = [r * w + c, r * w + c + 1, (r + 1) * w + c, (r + 1) * w + c + 1];
        let filled = 0;
        let badBox = false;
        for (const cell of cells) {
          if (boxSet[cell]) {
            filled++;
            if (!goalSet[cell]) badBox = true;
          } else if (!boxFloor[cell]) {
            filled++;
          }
        }
        if (filled === 4 && badBox) return true;
      }
    }
    return false;
  };

  const keyOf = (boxes: number[], canonPlayer: number): string =>
    boxes.join(",") + "|" + canonPlayer;

  // Canonical player: the smallest cell of the player's reachable region
  // (boxes fixed), so states differing only by a walk collapse.
  const canonicalPlayer = (
    player: number,
    boxes: number[],
  ): { canon: number; reach: Uint8Array } => {
    const blocked = new Uint8Array(n);
    for (let i = 0; i < n; i++) blocked[i] = moveFloor[i] ? 1 : 0;
    for (const b of boxes) blocked[b] = 0;
    const d = bfsDist(player, blocked, w, h);
    let canon = player;
    const reach = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (d[i] >= 0) {
        reach[i] = 1;
        if (i < canon) canon = i;
      }
    }
    return { canon, reach };
  };

  const startH = heuristic(startBoxes);
  if (startH === Infinity) return null;
  if (isGoalState(startBoxes)) {
    return { moves: "", endPlayer: startPlayer, pushes: 0 };
  }

  const nodes: SearchNode[] = [];
  const bestG = new Map<string, number>();
  // Binary heap of [f, g, counter, nodeIndex], smallest first.
  const heap: [number, number, number, number][] = [];
  let counter = 0;
  const heapPush = (f: number, g: number, idx: number): void => {
    heap.push([f, g, counter++, idx]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const a = heap[i];
      const b = heap[p];
      if (a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])))) {
        heap[i] = b;
        heap[p] = a;
        i = p;
      } else break;
    }
  };
  const heapPop = (): [number, number, number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        const less = (x: [number, number, number, number], y: [number, number, number, number]): boolean =>
          x[0] < y[0] || (x[0] === y[0] && (x[1] < y[1] || (x[1] === y[1] && x[2] < y[2])));
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === i) break;
        const t = heap[i];
        heap[i] = heap[m];
        heap[m] = t;
        i = m;
      }
    }
    return top;
  };

  const startCanon = canonicalPlayer(startPlayer, startBoxes).canon;
  nodes.push({ boxes: startBoxes.slice(), player: startPlayer, g: 0, parent: -1, seg: "" });
  bestG.set(keyOf(startBoxes, startCanon), 0);
  heapPush(optimal ? startH : startH, 0, 0);

  let expansions = 0;
  while (heap.length > 0) {
    const [, g, , idx] = heapPop();
    const node = nodes[idx];
    if (g !== node.g) continue;
    const canonNow = canonicalPlayer(node.player, node.boxes).canon;
    if (bestG.get(keyOf(node.boxes, canonNow)) !== g) continue;
    if (isGoalState(node.boxes)) {
      const segs: string[] = [];
      let cur = idx;
      while (cur !== -1) {
        if (nodes[cur].seg) segs.push(nodes[cur].seg);
        cur = nodes[cur].parent;
      }
      segs.reverse();
      return { moves: segs.join(""), endPlayer: node.player, pushes: node.g };
    }
    if (++expansions > nodeCap) return null;
    const { reach } = canonicalPlayer(node.player, node.boxes);
    const boxSet = new Uint8Array(n);
    for (const b of node.boxes) boxSet[b] = 1;
    for (let bi = 0; bi < node.boxes.length; bi++) {
      const b = node.boxes[bi];
      const [br, bc] = rc(b, w);
      for (const d of DIRS) {
        const dr2 = br + d.dr;
        const dc2 = bc + d.dc;
        const br2 = br - d.dr;
        const bc2 = bc - d.dc;
        if (dr2 < 0 || dr2 >= h || dc2 < 0 || dc2 >= w) continue;
        if (br2 < 0 || br2 >= h || bc2 < 0 || bc2 >= w) continue;
        const dest = dr2 * w + dc2;
        const behind = br2 * w + bc2;
        if (!boxFloor[dest] || boxSet[dest] || dead[dest]) continue;
        if (!moveFloor[behind] || !reach[behind]) continue;
        const nextBoxes = node.boxes.slice();
        nextBoxes[bi] = dest;
        nextBoxes.sort((a, b2) => a - b2);
        if (hasFrozenBlock(nextBoxes)) continue;
        const hNext = heuristic(nextBoxes);
        if (hNext === Infinity) continue;
        const ng = g + 1;
        // Walk from the player's cell to the pushing cell, then push.
        const walkPass = new Uint8Array(n);
        for (let i = 0; i < n; i++) walkPass[i] = moveFloor[i] ? 1 : 0;
        for (const bb of node.boxes) walkPass[bb] = 0;
        const walk = bfsPath(node.player, behind, walkPass, w, h);
        if (walk === null) continue;
        const nextCanon = canonicalPlayer(b, nextBoxes).canon;
        const key = keyOf(nextBoxes, nextCanon);
        const prevG = bestG.get(key);
        if (prevG !== undefined && prevG <= ng) continue;
        bestG.set(key, ng);
        nodes.push({
          boxes: nextBoxes,
          player: b,
          g: ng,
          parent: idx,
          seg: walk + d.ch,
        });
        heapPush(optimal ? ng + hNext : hNext, ng, nodes.length - 1);
      }
    }
  }
  return null;
}

type Room = {
  cells: number[];
  cellSet: Uint8Array;
  door: number;
  entry: number;
  boxes: number[];
  goals: number[];
};

// Rooms off the hallway row: flood-fill each door's region, never crossing
// the hallway row.
function findRooms(lv: Level): Room[] | null {
  const { w, h } = lv;
  const hr = Math.floor(lv.player / w);
  const rooms: Room[] = [];
  const claimed = new Uint8Array(w * h);
  for (let c = 0; c < w; c++) {
    const hallCell = hr * w + c;
    if (!lv.floor[hallCell]) continue;
    for (const nr of [hr - 1, hr + 1]) {
      if (nr < 0 || nr >= h) continue;
      const door = nr * w + c;
      if (!lv.floor[door] || claimed[door]) continue;
      // Flood-fill the room from the door, staying off the hallway row.
      const cells: number[] = [];
      const cellSet = new Uint8Array(w * h);
      const q: number[] = [door];
      cellSet[door] = 1;
      let head = 0;
      while (head < q.length) {
        const cur = q[head++];
        cells.push(cur);
        const [r, cc] = rc(cur, w);
        for (const d of DIRS) {
          const nrr = r + d.dr;
          const ncc = cc + d.dc;
          if (nrr < 0 || nrr >= h || ncc < 0 || ncc >= w || nrr === hr) continue;
          const ni = nrr * w + ncc;
          if (!lv.floor[ni] || cellSet[ni]) continue;
          cellSet[ni] = 1;
          q.push(ni);
        }
      }
      for (const cell of cells) claimed[cell] = 1;
      const boxes = lv.boxes.filter((b) => cellSet[b]);
      const goals = lv.goals.filter((g) => cellSet[g]);
      rooms.push({ cells, cellSet, door, entry: hallCell, boxes, goals });
    }
  }
  if (rooms.length === 0) return null;
  // Validate the decomposition: every box and goal belongs to exactly one
  // room, and each room balances boxes against goals.
  let coveredBoxes = 0;
  let coveredGoals = 0;
  for (const room of rooms) {
    if (room.boxes.length !== room.goals.length) return null;
    coveredBoxes += room.boxes.length;
    coveredGoals += room.goals.length;
  }
  if (coveredBoxes !== lv.boxes.length || coveredGoals !== lv.goals.length) return null;
  return rooms;
}

function solveLevel(lv: Level): string {
  const { w, h } = lv;
  const n = w * h;
  const rooms = findRooms(lv);
  if (rooms !== null) {
    // Rooms whose door cell is a goal go last: a box ending on the door
    // would trap the player inside, and the last room needs no exit.
    const doorIsGoal = (room: Room): number => (lv.goals.includes(room.door) ? 1 : 0);
    rooms.sort((a, b) => doorIsGoal(a) - doorIsGoal(b) || a.door - b.door);
    let moves = "";
    let player = lv.player;
    const curBoxes = lv.boxes.slice();
    for (let ri = 0; ri < rooms.length; ri++) {
      const room = rooms[ri];
      // Walk the hallway to this room's entry, avoiding all boxes.
      const walkPass = new Uint8Array(n);
      for (let i = 0; i < n; i++) walkPass[i] = lv.floor[i] ? 1 : 0;
      for (const b of curBoxes) walkPass[b] = 0;
      const walk = bfsPath(player, room.entry, walkPass, w, h);
      if (walk === null) return "";
      moves += walk;
      player = room.entry;
      // Solve the room: player walks the room plus its entry cell, boxes
      // stay inside the room.
      const moveFloor = new Uint8Array(n);
      for (const cell of room.cells) moveFloor[cell] = 1;
      moveFloor[room.entry] = 1;
      const solved =
        pushSearch(lv, room.cellSet, moveFloor, room.boxes, room.goals, room.entry, true, NODE_CAP) ??
        pushSearch(lv, room.cellSet, moveFloor, room.boxes, room.goals, room.entry, false, NODE_CAP);
      if (solved === null) return "";
      moves += solved.moves;
      player = solved.endPlayer;
      for (let i = 0; i < curBoxes.length; i++) {
        if (room.cellSet[curBoxes[i]]) curBoxes[i] = -1;
      }
      for (let i = 0; i < room.goals.length; i++) {
        const j = curBoxes.indexOf(-1);
        if (j >= 0) curBoxes[j] = room.goals[i];
      }
      if (ri + 1 < rooms.length) {
        const exitPass = new Uint8Array(n);
        for (let i = 0; i < n; i++) exitPass[i] = lv.floor[i] ? 1 : 0;
        for (const b of curBoxes) exitPass[b] = 0;
        const exit = bfsPath(player, room.entry, exitPass, w, h);
        if (exit === null) return "";
        moves += exit;
        player = room.entry;
      }
    }
    return moves;
  }
  // Fallback: one search over the whole level.
  const solved =
    pushSearch(lv, lv.floor, lv.floor, lv.boxes, lv.goals, lv.player, true, NODE_CAP) ??
    pushSearch(lv, lv.floor, lv.floor, lv.boxes, lv.goals, lv.player, false, NODE_CAP);
  return solved === null ? "" : solved.moves;
}

for (const id of IDS) {
  const levelPath = join(INPUT_DIR, id, "level.txt");
  let moves = "";
  if (existsSync(levelPath)) {
    const lv = parseLevel(readFileSync(levelPath, "utf8"));
    moves = solveLevel(lv);
  }
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "solution.txt"), moves, "utf8");
}
