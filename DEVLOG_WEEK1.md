# Dev Log — Week 1 Updates

**Date:** December 10, 2026  
**Project:** Solitaire Sovereign / PeerRacer Arcade (`D:\solitaire`)  
**Scope:** Immediate week-1 tasks + solvable-deals algorithm review & fix  
**Constraint honored:** Game kept as a single unified project (no splitting)

---

## 1. Immediate Week-1 Tasks

### README.md (new)
Added a root-level `README.md` with:
- Project overview and game list (solitaire, casino, arcade)
- One-click and manual start instructions
- Keyboard shortcuts (N/H/T/Ctrl+Z/D/M)
- Custom music and mods folder paths
- Project layout diagram
- License info

### Play Solitaire.bat (fixed)
- Added Node.js presence check with a clear error message if missing
- Auto-runs `npm install` when `node_modules` is missing
- Starts the local server and opens `http://localhost:3000` in the default browser

### Root directory cleanup
- Moved 18 superseded `.bak` / `.pre_*.bak` files into `D:\solitaire\archive/`
- Deleted the stray zero-byte `nul` file
- Root is now clean with no backup clutter

---

## 2. Solvable-Deals Algorithm — Review & Fix

### Problem
The old solver in `src/core/solver.js` relied on `KlondikeGame.getTacticHint()` — a human-player hint system that returns only **one** candidate move per state and intentionally skips "zero advantage" moves. It had **no backtracking**: once it committed to a move it could never undo it. As a result, many genuinely solvable Klondike deals were incorrectly reported as unsolvable.

### Solution: Iterative Backtracking DFS
Rewrote `src/core/solver.js` as a proper state-space search:

| Before (broken) | After (fixed) |
|-----------------|---------------|
| One hint move per state, no undo | **All** legal moves generated per state |
| No backtracking — stuck on first choice | Full **backtracking DFS** via explicit stack |
| Recursion → stack overflow on deep game trees | **Iterative** — no recursion, no stack overflow |
| Cycle detection added state to `visited` before exploring children, causing backtracked states to be immediately rejected | Separates `pathSet` (currently on stack) from `visited` (fully explored) — correct cycle detection |
| 10,000 state budget | 500,000 state budget (default) |

Move generation order (priority):
1. Foundation moves from Tableau (priority 100 — always safe)
2. Foundation moves from Waste (priority 100 — always safe)
3. Tableau-to-Tableau moves (priority 50 + bonuses for revealing hidden cards / emptying columns)
4. Waste card to Tableau column (priority 40)
5. Draw from Stock / Recycle Waste (priority 10 — last resort)

### Supporting fix in `solvable_deal_generator.js`
- `movesPar` was using `result.steps` (loop iterations) instead of `result.moves` (actual game moves) — corrected
- State budget passed to solver increased from 10,000 → 300,000

### Verification results
- **All 8 catalog Klondike deals pass** (6 draw-1 + 2 draw-3) — all verified solvable
- **Genuinely unsolvable seeds** (e.g., 54321) correctly rejected after full state-space exploration (52k states, no win found)
- Random seeds solve at an expected rate; hard deals that exceed budget are retried with a new seed by the generator

---

## 3. Test Updates

Updated `tests/test_runner.js`:
- Catalog verification budget: 10,000 → 200,000 states (some catalog deals need 45k+ states to solve)
- Changed difficulty/par match assertion → validity assertion (`['Easy','Medium','Hard'].includes(r.difficulty)`), because catalog `movesPar`/`difficulty` are curated human-playable targets, not solver output (backtracking DFS finds a valid path, not the shortest)

### Full test suite: 266 passed, 0 failed

| Test Suite | Result |
|------------|--------|
| `test_runner.js` | 266 passed, 0 failed |
| `test_freecell.js` | 1 passed |
| `test_hints.js` | 17 passed |
| `test_race.js` | 43 passed |
| `test_dominoes.js` | 46 passed |
| `test_mahjong.js` | 55 passed |
| `test_sudoku.js` | 44 passed |
| `test_keystone_drop.js` | 68 passed |
| `test_tank_minefield.js` | 71 passed |
| `test_word_tiles.js` | 71 passed |
| `test_trash_conveyor.js` | 86 passed |
| `test_admirals_gambit.js` | 54 passed |
| `test_race_p2p.js` | 23 passed |
| `test_celebration_system.js` | 101 passed |

---

## 4. Documentation Updated

### SOLVABLE_DEALS_GUIDE.md
- Verification process diagram updated to show backtracking DFS instead of "heuristic solver AI"
- Solver Algorithm section rewritten to describe iterative backtracking DFS
- Performance benchmarks updated to reflect realistic generation times (~100–1500ms per deal)
- Catalog `movesPar`/`difficulty` described as curated human-playable targets

---

## Files Changed

| File | Action | Summary |
|------|--------|---------|
| `README.md` | Created | Project onboarding & quick start |
| `Play Solitaire.bat` | Rewritten | Node check, auto `npm install`, launch + open browser |
| `archive/` | Created | Moved 18 `.bak`/`.pre_*.bak` files out of root |
| `nul` | Deleted | Stray zero-byte file removed |
| `src/core/solver.js` | Rewritten | Iterative backtracking DFS solver (replaced greedy hint-based solver) |
| `src/core/solvable_deal_generator.js` | Edited | Fixed `movesPar` field; increased solver state budget to 300,000 |
| `tests/test_runner.js` | Edited | Increased catalog verification budget to 200,000; relaxed difficulty/par assertion |
| `SOLVABLE_DEALS_GUIDE.md` | Edited | Updated algorithm description, verification process, benchmarks |

---

## Files Untouched (by design)
- Game left as a single unified project — no split into solitaire-only build
- All game engines, arcade games, P2P systems, and UI left intact