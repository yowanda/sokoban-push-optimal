<!-- yowanda-polish:start -->
<div align="center">

# 🎮 Push-optimal Sokoban solver

### Push-optimal Sokoban solver: per-room A* with deadlock pruning, stitched through the hallway.

<img src="https://readme-typing-svg.demolab.com?font=Fira+Code&size=17&duration=2800&pause=900&color=8957E5&center=true&vCenter=true&width=720&lines=Push-optimal+Sokoban+solver%3A+per-room+A%2A+with+deadlock+pruning%2C%E2%80%A6;Game+%C2%B7+TypeScript;Built+by+%40yowanda" alt="Project typing banner" />

<br/>

![Stack: TypeScript](https://img.shields.io/badge/Stack-TypeScript-8957e5?style=for-the-badge&logo=typescript&logoColor=white) ![Type: Game](https://img.shields.io/badge/Type-Game-24292f?style=for-the-badge) [![Stars](https://img.shields.io/github/stars/yowanda/sokoban-push-optimal?style=for-the-badge&color=8957e5)](https://github.com/yowanda/sokoban-push-optimal/stargazers) [![Last commit](https://img.shields.io/github/last-commit/yowanda/sokoban-push-optimal?style=for-the-badge&color=8957e5)](https://github.com/yowanda/sokoban-push-optimal/commits)

</div>

---

## ✨ At a glance

| | |
|---|---|
| **Project** | `sokoban-push-optimal` |
| **Category** | 🎮 Game |
| **Primary stack** | TypeScript |
| **Visibility** | Public |
| **Link** | [Open link](https://make.fun/bounty/sokoban-solver-01-run-20261121) |

<details>
<summary><b>About this repository</b></summary>

Part of [@yowanda](https://github.com/yowanda)'s game portfolio. The original project documentation is preserved below.

</details>

> [!NOTE]
> Archived creative/agent experiment. The original entry and implementation are preserved below.

---

<!-- yowanda-polish:end -->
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

---

<div align="center">

Built and maintained by [@yowanda](https://github.com/yowanda) · [Back to top](#readme)

<img src="https://capsule-render.vercel.app/api?type=waving&color=2f81f7&height=70&section=footer" alt="" />

</div>
