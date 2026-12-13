import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'Deep Delve.html'), 'utf8');
const m = html.match(/\/\*CORE_BEGIN\*\/([\s\S]*?)\/\*CORE_END\*\//);
if (!m) { console.error('FAIL: CORE block not found'); process.exit(1); }
const core = new Function(m[1] + '; return {mulberry32, generateDungeon, computeFOV, astar, floodFillCount, countFloor, isFloor};')();
const { generateDungeon, computeFOV, astar, floodFillCount, countFloor, isFloor } = core;
let passed = 0, failed = 0;
function check(name, cond) { if (cond) { passed++; } else { failed++; console.error('FAIL:', name); } }

// 1) Generator: 50 seeds x 3 depths — fully connected, valid start + stairs
for (let seed = 1; seed <= 50; seed++) {
  for (const depth of [1, 3, 6]) {
    const d = generateDungeon(seed * 1000 + depth, depth);
    check(`seed${seed} d${depth} connected flag`, d.connected === true);
    check(`seed${seed} d${depth} flood==floor`, floodFillCount(d.tiles, d.playerStart) === countFloor(d.tiles));
    check(`seed${seed} d${depth} start on floor`, isFloor(d.tiles, d.width, d.height, d.playerStart.x, d.playerStart.y));
    check(`seed${seed} d${depth} stairs on floor`, isFloor(d.tiles, d.width, d.height, d.stairs.x, d.stairs.y));
    check(`seed${seed} d${depth} stairs != start`, !(d.stairs.x === d.playerStart.x && d.stairs.y === d.playerStart.y));
    check(`seed${seed} d${depth} rooms>=4`, d.rooms.length >= 4);
    check(`seed${seed} d${depth} has floors`, countFloor(d.tiles) > 100);
  }
}
// Determinism: same seed -> identical layout
{
  const a = generateDungeon(4242, 2), b = generateDungeon(4242, 2);
  check('deterministic generation', JSON.stringify(a.tiles) === JSON.stringify(b.tiles));
  const c = generateDungeon(4243, 2);
  check('different seed differs', JSON.stringify(a.tiles) !== JSON.stringify(c.tiles));
}
// 2) FOV / shadowcasting
{
  // Open room: centre sees many tiles
  const open = Array.from({ length: 15 }, () => Array(15).fill(1));
  const vis = computeFOV(open, 7, 7, 6);
  check('FOV open room sees >80 tiles', vis.size > 80);
  check('FOV includes origin', vis.has('7,7'));
  // Wall directly east: tiles behind it are blocked, tiles before it visible
  const walled = Array.from({ length: 15 }, () => Array(15).fill(1));
  for (let y = 0; y < 15; y++) walled[y][9] = 0; // solid wall column x=9
  const vis2 = computeFOV(walled, 7, 7, 8);
  check('FOV sees the wall itself', vis2.has('9,7'));
  check('FOV blocked behind wall (10,7)', !vis2.has('10,7'));
  check('FOV blocked behind wall (12,7)', !vis2.has('12,7'));
  check('FOV blocked behind wall (11,5)', !vis2.has('11,5'));
  check('FOV still sees west side', vis2.has('3,7'));
  // Generated dungeon: FOV never includes tiles beyond a sealed wall ring
  const d = generateDungeon(777, 1);
  const v = computeFOV(d.tiles, d.playerStart.x, d.playerStart.y, 9);
  check('FOV on generated map non-empty', v.size > 10);
}
// 3) A*
{
  const open = Array.from({ length: 10 }, () => Array(10).fill(1));
  const path = astar(open, { x: 0, y: 0 }, { x: 9, y: 9 });
  check('A* open path length 18', path.length === 18);
  check('A* path ends at goal', path[path.length - 1].x === 9 && path[path.length - 1].y === 9);
  let contiguous = true;
  let prev = { x: 0, y: 0 };
  for (const s of path) { if (Math.abs(s.x - prev.x) + Math.abs(s.y - prev.y) !== 1) contiguous = false; prev = s; }
  check('A* path contiguous', contiguous);
  // Around an obstacle
  const blocked = Array.from({ length: 10 }, () => Array(10).fill(1));
  for (let y = 0; y < 9; y++) blocked[y][5] = 0;
  const p2 = astar(blocked, { x: 2, y: 5 }, { x: 8, y: 5 });
  check('A* routes around wall', p2.length > 6 && p2[p2.length - 1].x === 8);
  check('A* path avoids wall tiles', p2.every(s => blocked[s.y][s.x] === 1));
  // No path when sealed
  const sealed = Array.from({ length: 5 }, () => Array(5).fill(1));
  sealed[1][2] = 0; sealed[3][2] = 0; sealed[2][1] = 0; sealed[2][3] = 0;
  check('A* sealed goal returns []', astar(sealed, { x: 0, y: 0 }, { x: 2, y: 2 }).length === 0);
  check('A* wall goal returns []', astar(sealed, { x: 0, y: 0 }, { x: 2, y: 1 }).length === 0);
  // A* on generated dungeon: start -> stairs is a valid full path
  for (const seed of [11, 22, 33]) {
    const d = generateDungeon(seed, 2);
    const p = astar(d.tiles, d.playerStart, d.stairs);
    check(`A* dungeon seed${seed} reaches stairs`, p.length > 0 && p[p.length - 1].x === d.stairs.x && p[p.length - 1].y === d.stairs.y);
  }
}
console.log(`Smoke tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
