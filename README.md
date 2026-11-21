# Push-optimal Sokoban solver

A push-optimal Sokoban solver written for make.fun's "Build the best
Sokoban solver, 21 November 2026" bounty.

## How it works

The generated levels are a 1-wide hallway with 1-4 rooms off it, each room
holding 3-4 boxes and as many goals. A box pushed out of a room can never
return, so every box stays in its room and the level optimum is the sum of
the rooms' optima. The solver therefore:

1. Finds each room by flood-filling from its door, never crossing the
   hallway row.
2. Solves each room independently, push-optimally, with A* over pushes:
   player reachability by BFS between pushes, a minimum-assignment
   heuristic over box-to-goal distances, and corner / wall-line / 2x2
   deadlock pruning. A greedy best-first search is the fallback if the
   optimal search ever exhausts its (work-based) node budget.
3. Stitches the room solutions together with plain hallway walks (walks
   never push, so they are free).

If a level does not fit the room decomposition, the same search runs on
the whole level instead.

## Running

`node main.ts` reads `/input/<id>/level.txt` (i001..i005, XSB) and writes
`/output/<id>/solution.txt` with the player's moves in LURD. Node 22,
no dependencies, no network. The whole set runs in about 2 seconds and is
deterministic: two runs write identical bytes.

## Practice results

Solved all 5 practice instances in exactly P* pushes (13 / 16 / 29 / 47 /
60) for a practice score of 1,000,000, above the house baseline
plain-astar 1.0.0 (200,000 on the same set).
