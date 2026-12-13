# Deep Delve — Procedural Roguelike

**Deep Delve** is a turn-based dungeon crawler that runs from a single HTML file. Every run drops a lone knight into a brand-new, BSP-generated dungeon lit only by a radius-9 torch: real recursive-shadowcasting line of sight for you *and* for the things hunting you, enemies that pursue your last known position and then search for you, permadeath, and an endless descent that grows larger and deadlier with every level. It loads in attract mode — an AI explorer plays the game by itself until you press a key — and it needs no build step, no server, and no network: vanilla JavaScript and Canvas 2D, zero dependencies, zero external requests.

![Gameplay](gameplay.gif)

*The AI explorer (attract mode) fights a goblin, loots, quaffs a potion, and maps the level — the same AI that plays until you take over.*

## How to run

- **Local:** open `index.html` (identical to `Deep Delve.html`) in any modern browser. No server required.
- **Live:** <https://linhtruong.com/game/deepdelve>

## Design & architecture

The whole game is one HTML file in two script blocks. The first block (`/*CORE_BEGIN*/ … /*CORE_END*/`) is pure, DOM-free logic — RNG, generator, FOV, pathfinding — which is exactly what the test suite extracts and exercises under Node. The second block is the game itself: state, turn engine, enemy and explorer AI, sprite factory, renderer, input, and synthesized sound.

```mermaid
graph TD
    subgraph CORE["Core logic (pure, testable — no DOM)"]
        RNG["Seeded RNG<br/>mulberry32"]
        GEN["Dungeon generator<br/>BSP + repair"]
        FOV["Field of view<br/>recursive shadowcasting"]
        PATH["Pathfinding<br/>A* and BFS path"]
    end
    subgraph GAME["Game layer"]
        STATE["Run / level state<br/>player, enemies, items"]
        TURN["Turn engine<br/>tryMove → endTurn"]
        EAI["Enemy AI<br/>sense · pursue · search · wander"]
        XAI["AI explorer<br/>attract / autoplay mode"]
        SPR["Sprite factory<br/>offscreen-canvas vector art"]
        REN["Renderer<br/>camera, FOV gradient, particles"]
        IN["Input<br/>keyboard · tap-to-path · D-pad"]
        SND["WebAudio beeps<br/>synthesized, no assets"]
        LS["localStorage<br/>records + mute"]
    end
    RNG --> GEN
    GEN --> STATE
    FOV --> STATE
    FOV --> EAI
    PATH --> EAI
    PATH --> XAI
    PATH --> IN
    IN --> TURN
    XAI --> TURN
    TURN --> EAI
    TURN --> STATE
    STATE --> REN
    SPR --> REN
    TURN --> SND
    STATE --> LS
```

### BSP generation flowchart

```mermaid
flowchart TD
    A["Seed mulberry32<br/>level seed = run seed + depth × 7919"] --> B["Size grid<br/>W = min(76, 54 + 2·depth)<br/>H = min(52, 36 + depth)"]
    B --> C["BSP split: recursively halve leaves<br/>random axis, min leaf size 9"]
    C --> D["Carve one random room per leaf<br/>room centre recorded"]
    D --> E["Corridors: L-shaped chain through<br/>room centres in order"]
    E --> F["Extra loop corridors<br/>floor(rooms / 3) random pairs"]
    F --> G{"Flood fill from room 0:<br/>all floor tiles reachable?"}
    G -- "No" --> H["Repair: take an unreachable tile,<br/>carve an L-corridor to the nearest<br/>reachable tile (bounded, 200 iterations)"]
    H --> G
    G -- "Yes — 100% connected" --> I["Player start = room 0 centre"]
    I --> J["Stairs = room centre with the greatest<br/>BFS distance from the start"]
    J --> K["Scatter enemies and loot<br/>on sampled tiles in the other rooms"]
```

### Enemy AI state diagram

Sensing is literal: each enemy runs the same shadowcasting FOV routine as the player, from its own tile — radius **8** for melee types, **7** for the Skeleton Archer. No line of sight, no hunt.

```mermaid
stateDiagram-v2
    [*] --> Wander
    Wander --> Pursue: player visible in enemy FOV<br/>(store lastKnown, searchTurns = 3)
    Pursue --> Pursue: still visible<br/>(refresh lastKnown each turn)
    Pursue --> ToLastKnown: line of sight lost
    ToLastKnown --> Pursue: player visible again
    ToLastKnown --> Search: arrived at lastKnown<br/>without seeing player (searchTurns = 2)
    Search --> Pursue: player visible
    Search --> Wander: searchTurns exhausted<br/>(wander one step per turn while counting down)
    Pursue --> Attack: adjacent to player (melee)<br/>or archer in range 2–6 with LOS
    Attack --> Pursue: player still visible
    Attack --> ToLastKnown: line of sight lost
```

## Algorithms

### Seeded RNG — mulberry32

All generation randomness comes from `mulberry32`, a 32-bit seeded PRNG. The run seed is `Date.now() % 2,147,483,647` unless one is supplied; each level is generated with `runSeed + depth × 7919`, and enemy/loot placement uses a second stream seeded `runSeed + depth × 131`. Same seed ⇒ identical dungeon — the property the smoke tests rely on. (Runtime combat rolls, enemy wandering, and particles deliberately use unseeded `Math.random()`.)

### BSP generation + verified connectivity

The grid is split recursively (random axis where both are possible, minimum leaf size 9); one room of random size is carved inside each leaf, room centres are joined by an L-shaped corridor chain, and `floor(rooms/3)` extra random corridors add loops. Connectivity is then **proven, not assumed**: a flood fill from the player start must reach every floor tile. If it doesn't, the repair loop finds an unreachable floor tile, locates the nearest reachable tile by Manhattan distance, carves an L-corridor between them, and re-checks — up to 200 iterations. `generateDungeon` returns a `connected` flag computed the same way, and the test suite asserts it (plus `floodFillCount === countFloor`) over 50 seeds × 3 depths. Finally, BFS distances from the start place the stairs at the farthest room centre, so the exit is always meaningfully far away.

### Recursive shadowcasting FOV

`computeFOV(tiles, x, y, radius)` implements classic recursive shadowcasting across the 8 octants (axis/sign transform matrices). Each octant scans rows outward, tracking the unshadowed slope interval; hitting a wall recurses into the sub-interval beyond it and narrows the current scan. Tiles are added when within the radius circle (`dx² + dy² ≤ r²`). Cost is proportional to the visible disc — O(r²) tile visits with small constants. The player uses radius **9**; the result feeds both rendering (visible set) and fog-of-war memory (every visible tile is copied into a persistent `explored` set and drawn dimmed thereafter). Enemies call the identical function for sensing, so a pillar blocks their sight exactly as it blocks yours.

### A* and BFS pathfinding

`astar` is a 4-directional A* with a Manhattan heuristic and uniform step cost — admissible and consistent on this grid, so returned paths are shortest. It returns the path excluding the start tile, or `[]` when the goal is a wall or unreachable; the open list is a plain array with a linear min-scan, which is fine at these map sizes (≤ 76 × 52). One implementation serves enemy pursuit, the stairs fallback, and player tap-to-path. A separate breadth-first search, `bfsPath`, takes a goal *predicate* instead of a tile — the AI explorer uses it to path to the nearest known loot tile and to frontier tiles (explored floor adjacent to unexplored floor), optionally restricted to explored tiles only.

### Enemy hunting

Per turn, in `enemyTurn`:

1. **Sense** — shadowcasting from the enemy's tile. On sight, `lastKnown` is set to the player's tile and `searchTurns` refreshes to 3.
2. **Shoot (archer only)** — if the player is visible and Manhattan distance is 2–6, the archer fires and does not move. It fires only when its cooldown has expired, then sets `cooldown = 2`, which ticks down by one on each subsequent in-range turn — so sustained fire lands at most once every three turns.
3. **Melee** — if adjacent (distance 1), attack. Speed gates apply (below).
4. **Move** — A* toward the player if visible, else toward `lastKnown`. Stepping onto the player's tile converts to an attack; enemies never stack (a step onto another enemy is skipped). Arriving at `lastKnown` unseen clears it and sets `searchTurns = 2`.
5. **Search / wander** — with no target, the enemy decrements `searchTurns` while taking random wander steps; at zero it simply wanders: a randomly shuffled direction list, first walkable, unoccupied, non-player tile wins.

Speed is per type: a **rat takes 2 A\* steps per turn** (and can attack mid-sequence if it becomes adjacent); an **Orc Brute acts every other turn** — its phase counter makes it skip both its melee attack and its movement on alternate turns.

### AI explorer (attract / autoplay)

The game loads in demo mode (`G.demo = true`, banner shown); `aiStep()` runs every **0.34 s** of real time from the render loop. Any key press, tap, or D-pad press calls `takeControl()` and hands the run to the player instantly; the **Demo** button hands it back. The explorer is a strict priority list, re-evaluated every step:

1. **Heal** — HP ≤ 40% of max and a potion is carried ⇒ drink (+14 HP).
2. **Adjacent enemy** — if HP < 28% of max *and* no potions, **flee**: take the step (including staying put) that maximises the minimum Manhattan distance to any living enemy. Otherwise attack the first adjacent enemy.
3. **Descend** — standing on the stairs and either > 55% of floor tiles explored or no enemies remain ⇒ descend.
4. **Loot** — BFS to the nearest item on an *explored* tile (it only chases loot it has actually seen).
5. **Head for the exit** — stairs tile explored and > 70% of floor explored ⇒ A* to the stairs.
6. **Frontier exploration** — BFS, walking only on explored tiles, to a tile adjacent to unexplored floor — systematic mapping of the level.
7. **Fallback** — A* to the stairs regardless; if no path exists, wait a turn.

## Mechanics

### Controls

| Input | Action |
|---|---|
| WASD / Arrow keys | Move; step into an enemy to attack it |
| Tap / click a tile | A* pathfind there (tap-to-path); tap an adjacent enemy to attack it. Path steps execute one per 0.13 s and the queue clears if a step lands on an enemy |
| On-screen D-pad (touch, `pointer: coarse`) | Move; centre button waits |
| Q | Drink a potion (+14 HP) |
| `>` or Enter | Descend stairs (stepping onto the stairs tile also descends automatically) |
| `.` | Wait a turn |
| P / Esc | Pause |
| M | Mute (persisted) |
| Header buttons | Demo (hand control to the AI), Pause, Sound on/off, Fullscreen, New Run, Help |

### Combat and stats

You start at **30 HP, Attack 5, Defence 0, 1 potion**. Combat is bump-to-attack, strictly turn-based: you act, then every living enemy acts.

- Your hit: `max(1, Atk + weapon bonus + rand(0–3) − enemy Def)`.
- Enemy hit on you: `max(1, enemy Atk − your Def + rand(0–2) − 1)`.
- Kills pay an automatic **2–7 gold** bounty.
- Potions heal **+14 HP** (capped at max) and cost your turn.

Depths scale the opposition: enemy count is `min(22, 6 + 2·depth)`, each spawned enemy gets **+2 HP per depth** and **+⌊depth/2⌋ Attack** over its base stats, and the map itself grows (see the flowchart) up to 76 × 52.

### Pickups

Each level scatters 6–10 items (rolled per item):

| Pickup | Chance | Effect |
|---|---|---|
| Potion flask | 35% | +1 potion carried (drink with Q for +14 HP) |
| Gold pile | 30% | +5–24 gold |
| Sword | 17% | **+2 Attack** (accumulates in your weapon bonus) |
| Shield (armour) | 11% | **+1 Defence** |
| Vitality heart | 7% | **+4 max HP**, and +4 HP immediately |

### Enemy roster

Base stats (before per-depth scaling). The type pool also unlocks with depth: Depth 1 — rat/goblin; Depth 2 — + skeleton; Depths 3–4 — goblin/skeleton/orc/rat; Depth 5+ — goblin/skeleton/orc/wraith.

| Enemy | HP | Atk | Def | Speed | Behaviour |
|---|---|---|---|---|---|
| Sewer Rat | 6 | 2 | 0 | 2 steps/turn | Weak but fast — takes two A* steps (or attacks) per turn |
| Goblin | 12 | 4 | 0 | 1 | The balanced baseline hunter |
| Skeleton Archer | 10 | 3 | 0 | 1 | Ranged 2–6 with a cooldown; stands and shoots while you are in range and sight, otherwise hunts like the others (and will melee if you stand next to it) |
| Orc Brute | 26 | 7 | 2 | every other turn | Armoured tank; phase-gated so it moves and attacks only on alternate turns |
| Wraith | 16 | 6 | 1 | 1 | Hard-hitting hunter, Depth 5+ only |

### Scoring, records, permadeath

Death is permanent: HP ≤ 0 ends the run with a summary (depth, kills, gold, turns) and the dungeon regenerates from a fresh seed on the next run. Two records persist in `localStorage` under `deepDelveRecords`: **deepest depth** reached, and the **best run by gold** (depth/kills/gold/turns of that run, replaced only by a richer run). Records update on descending and on death. Mute preference persists separately under `deepDelveMute`.

## Rendering and tech notes

- **Single file, zero dependencies, zero external requests** — no CDN, fonts, images, or fetches; system font stack only. Everything is client-side.
- **Sprites are code.** Every actor and pickup — knight hero, rat, goblin, skeleton archer, orc brute, wraith, potion flask, coin pile, sword, shield, heart, stairs — plus two wall and four floor textures is drawn once with Canvas vector calls onto a 96 × 96 offscreen canvas (`SPR = 96`). Each sprite also gets a **dimmed twin** (the sprite darkened with a `source-atop` fill) used for fog-of-war memory rendering, so explored-but-unseen tiles cost one `drawImage` and no per-frame compositing.
- **Renderer:** `requestAnimationFrame` with delta timing; tile size clamps to 18–34 px based on viewport, camera centres on the player. Lit tiles get a distance falloff (`max(0.35, 1 − d/11)`) multiplied by a two-sine **torch flicker**; items and enemies are drawn only while visible, stairs whenever explored. Particles (hit bursts, potion sparkles) and a red glow pulse on the hero at ≤ 30% HP are layered on top. Enemy HP bars render above visible enemies.
- **Sound:** short WebAudio oscillator beeps (hits, pickups, potions, descent, death) synthesized live — no audio files.
- **Turn pacing:** player path-following steps every 0.13 s; the AI explorer steps every 0.34 s; enemy turns resolve synchronously inside the player's turn, so the simulation is fully deterministic per input apart from the noted `Math.random()` rolls.

## Tests

```
node tests/smoke.mjs
```

The smoke test extracts the `CORE` block straight out of the HTML file and asserts: over 50 seeds × 3 depths, every generated dungeon is fully connected (flood fill reaches all floor tiles) with a valid start, stairs on floor distinct from the start, ≥ 4 rooms, and identical layouts for identical seeds; shadowcasting sees open ground, sees a wall face, and is blocked behind a solid wall; A* returns contiguous, obstacle-avoiding, shortest paths, reports no-path for sealed goals, and connects start → stairs on generated dungeons. Current result: **1070 passed, 0 failed**.

## License

MIT — see `LICENSE`. Copyright (c) 2026 Linh Truong.
