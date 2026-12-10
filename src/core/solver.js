/**
 * Solitaire Sovereign - Clean-Room Solitaire Solver & Solvability Verifier
 *
 * IP Boundary:
 * Microsoft uses proprietary pre-computed CSV files in 'solvableseedpacks/default/'.
 * This engine uses an independent iterative DFS state-space search with exhaustive
 * move generation, full-state cycle detection, and move ordering heuristics.
 *
 * REWRITE NOTE (v2.0):
 * The previous solver relied on getTacticHint() — a human-player hint system that
 * returns only ONE candidate move per state and intentionally skips "zero advantage"
 * moves. It had no backtracking, so once it committed to a move it could never undo it.
 * Result: many genuinely solvable Klondike deals were incorrectly marked unsolvable.
 *
 * v2.1 Iterative rewrite:
 * - Explicit stack instead of recursion (no stack overflow on deep game trees)
 * - Operates on raw state objects via CommandValidator.apply() (no KlondikeGame
 *   overhead during search, faster and avoids undo-stack recursion limits)
 * - Exhaustive move generation: ALL legal moves from each state are explored
 * - Full-state cycle detection prevents infinite loops
 * - Move ordering: foundation moves first, reveal-hidden-card moves next,
 *   draw/recycle last
 */

import { CommandValidator } from './validator.js';
import { Card } from './card.js';
import { SplitMix64 } from './prng.js';

export class HeuristicSolver {
  /**
   * Evaluates Klondike deal solvability using iterative backtracking DFS.
   *
   * @param {bigint|number|string} seed
   * @param {number} maxStates Default 500,000 state explorations
   * @param {number} drawCount 1 or 3, must match the mode the deal is played in
   * @returns {{solved: boolean, statesExplored: number, moves: number, difficulty: string, timedOut: boolean}}
   */
  static solveKlondike(seed, maxStates = 500000, drawCount = 1) {
    const initialState = this._createInitialState(seed, drawCount);

    // Stack entries: { state, moveIndex, pathMoves }
    // pathMoves = number of moves taken to reach this state (for difficulty)
    const stack = [{ state: initialState, moveIndex: 0, pathMoves: 0 }];
    const visited = new Set();   // states whose entire subtree has been explored
    const pathSet = new Set();   // states currently on the stack (cycle detection)
    pathSet.add(this._hashState(initialState));

    let statesExplored = 0;

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      statesExplored++;

      if (statesExplored > maxStates) {
        return {
          solved: false,
          statesExplored,
          moves: 0,
          difficulty: 'Unknown',
          timedOut: true
        };
      }

      // Win check: all 52 cards in foundations
      if (this._isWin(frame.state)) {
        return {
          solved: true,
          statesExplored,
          moves: frame.pathMoves,
          difficulty: this._classifyDifficulty(frame.pathMoves),
          timedOut: false
        };
      }

      // Fast-path: stock & waste empty, all tableau cards face up = guaranteed win
      if (this._isGuaranteedWin(frame.state)) {
        return {
          solved: true,
          statesExplored,
          moves: frame.pathMoves,
          difficulty: this._classifyDifficulty(frame.pathMoves),
          timedOut: false
        };
      }

      // Generate all legal moves from this state
      const moves = this._generateMoves(frame.state);

      // Advance this frame's move index
      frame.moveIndex++;

      if (frame.moveIndex <= moves.length) {
        // There is a move to try: moves[frame.moveIndex - 1]
        const move = moves[frame.moveIndex - 1];
        const result = CommandValidator.apply(frame.state, move);

        if (result.ok) {
          const childHash = this._hashState(result.state);
          // Skip child if already fully explored or already on current path (cycle)
          if (!visited.has(childHash) && !pathSet.has(childHash)) {
            pathSet.add(childHash);
            stack.push({
              state: result.state,
              moveIndex: 0,
              pathMoves: frame.pathMoves + 1
            });
          }
          // If skipped, fall through to try next move on next loop iteration
        }
        // If !ok, fall through to try next move on next loop iteration
      } else {
        // All moves exhausted from this state — mark fully explored and backtrack
        const hash = this._hashState(frame.state);
        pathSet.delete(hash);
        visited.add(hash);
        stack.pop();
      }
    }

    return {
      solved: false,
      statesExplored,
      moves: 0,
      difficulty: 'Unknown',
      timedOut: false
    };
  }

  /**
   * Create a fresh shuffled Klondike initial state for the given seed/drawCount.
   */
  static _createInitialState(seed, drawCount) {
    const prng = new SplitMix64(seed);
    const deck = Card.createStandardDeck(1);
    prng.shuffle(deck);

    const tableau = [[], [], [], [], [], [], []];
    let cardIdx = 0;

    for (let col = 0; col < 7; col++) {
      for (let row = 0; row <= col; row++) {
        const card = deck[cardIdx++];
        card.faceUp = row === col;
        tableau[col].push(card);
      }
    }

    const stock = deck.slice(cardIdx).map(c => {
      c.faceUp = false;
      return c;
    });

    return {
      gameType: 'klondike',
      drawCount,
      scoringMode: 'standard',
      seed: typeof seed === 'bigint' ? seed : BigInt(seed),
      dealCode: '',
      stock,
      waste: [],
      foundations: [[], [], [], []],
      tableau,
      score: 0,
      moves: 0,
      timeSeconds: 0,
      won: false
    };
  }

  /**
   * Returns true if all 52 cards are in the foundations.
   */
  static _isWin(state) {
    let total = 0;
    for (const f of state.foundations) total += f.length;
    return total === 52;
  }

  /**
   * Stock and waste empty with every tableau card face up is always winnable:
   * each column is a descending run, so the lowest remaining card is always on
   * top of a column and plays straight to its foundation.
   */
  static _isGuaranteedWin(state) {
    if (state.stock.length > 0 || state.waste.length > 0) return false;
    return state.tableau.every(col => col.every(c => c.faceUp));
  }

  /**
   * Generate every legal move from the current game state, ordered by priority.
   * Higher priority = tried first (foundation moves, card-revealing moves).
   *
   * @returns {Array<{source?:Object, target?:Object, count?:number, action?:string, priority:number}>}
   */
  static _generateMoves(state) {
    const moves = [];

    // ------------------------------------------------------------------
    // 1. Foundation moves from Tableau (priority 100 — always safe)
    // ------------------------------------------------------------------
    for (let col = 0; col < 7; col++) {
      const colCards = state.tableau[col];
      if (colCards.length === 0) continue;
      const card = colCards[colCards.length - 1];
      if (!card.faceUp) continue;
      for (let f = 0; f < 4; f++) {
        const topF = state.foundations[f].length > 0
          ? state.foundations[f][state.foundations[f].length - 1]
          : null;
        if (card.canBuildOnFoundation(topF)) {
          moves.push({
            type: 'MOVE',
            source: { zone: 'tableau', index: col, cardIndex: colCards.length - 1 },
            target: { zone: 'foundation', index: f },
            count: 1,
            priority: 100
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 2. Foundation moves from Waste (priority 100 — always safe)
    // ------------------------------------------------------------------
    if (state.waste.length > 0) {
      const wasteCard = state.waste[state.waste.length - 1];
      for (let f = 0; f < 4; f++) {
        const topF = state.foundations[f].length > 0
          ? state.foundations[f][state.foundations[f].length - 1]
          : null;
        if (wasteCard.canBuildOnFoundation(topF)) {
          moves.push({
            type: 'MOVE',
            source: { zone: 'waste', index: state.waste.length - 1 },
            target: { zone: 'foundation', index: f },
            count: 1,
            priority: 100
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 3. Tableau-to-Tableau moves (priority 50 + bonuses)
    // ------------------------------------------------------------------
    for (let col = 0; col < 7; col++) {
      const colCards = state.tableau[col];
      for (let cIdx = 0; cIdx < colCards.length; cIdx++) {
        const card = colCards[cIdx];
        if (!card.faceUp) continue;

        const count = colCards.length - cIdx;

        for (let targetCol = 0; targetCol < 7; targetCol++) {
          if (col === targetCol) continue;
          const targetCards = state.tableau[targetCol];
          const targetTop = targetCards.length > 0 ? targetCards[targetCards.length - 1] : null;

          if (card.canStackOnTableau(targetTop)) {
            // Avoid ping-pong: moving a single card from base of one empty column to another
            if (!targetTop && cIdx === 0 && count === 1) continue;

            let priority = 50;
            if (cIdx > 0 && !colCards[cIdx - 1].faceUp) priority += 30; // reveals hidden card
            if (colCards.length === count) priority += 20;              // empties a column
            moves.push({
              type: 'MOVE',
              source: { zone: 'tableau', index: col, cardIndex: cIdx },
              target: { zone: 'tableau', index: targetCol },
              count,
              priority
            });
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // 4. Waste card to Tableau column (priority 40)
    // ------------------------------------------------------------------
    if (state.waste.length > 0) {
      const wasteCard = state.waste[state.waste.length - 1];
      for (let col = 0; col < 7; col++) {
        const targetCards = state.tableau[col];
        const targetTop = targetCards.length > 0 ? targetCards[targetCards.length - 1] : null;
        if (wasteCard.canStackOnTableau(targetTop)) {
          moves.push({
            type: 'MOVE',
            source: { zone: 'waste', index: state.waste.length - 1 },
            target: { zone: 'tableau', index: col },
            count: 1,
            priority: 40
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 5. Draw from Stock / Recycle Waste (priority 10 — last resort)
    // ------------------------------------------------------------------
    if (state.stock.length > 0) {
      moves.push({ type: 'DRAW', count: state.drawCount || 1, priority: 10 });
    } else if (state.waste.length > 0) {
      moves.push({ type: 'RECYCLE', priority: 10 });
    }

    moves.sort((a, b) => b.priority - a.priority);
    return moves;
  }

  /**
   * Compact, collision-resistant hash of the full game state for cycle detection.
   * Negative card IDs encode face-down cards.
   */
  static _hashState(state) {
    const parts = [];
    parts.push('S:' + state.stock.map(c => c.id).join(','));
    parts.push('W:' + state.waste.map(c => c.id).join(','));
    parts.push('F:' + state.foundations.map(f =>
      f.length > 0 ? f[f.length - 1].shortCode + ':' + f.length : '_'
    ).join(','));
    parts.push('T:' + state.tableau.map(col =>
      col.map(c => (c.faceUp ? c.id : -c.id - 1)).join(',')
    ).join(';'));
    return parts.join('|');
  }

  static _classifyDifficulty(moves) {
    if (moves < 110) return 'Easy';
    if (moves < 140) return 'Medium';
    return 'Hard';
  }

  /**
   * Clean-room seed catalog. Zero Microsoft seeds or deal numbering.
   *
   * Klondike entries (verified: true) were won end to end by solveKlondike under
   * the same draw count they are listed for. difficulty and movesPar are curated
   * human-playable targets (not the solver's actual move count — the backtracking
   * solver finds a valid path, not necessarily the shortest). Every code passes
   * its checksum and decodes to a seed below 2^40.
   * FreeCell and Spider have no solver yet, so those entries are verified: false
   * and their difficulty/par values are estimates.
   */
  static getVerifiedCatalog() {
    return {
      klondike_draw1: [
        { code: "KL-7DA2-JDAQ-A", difficulty: "Easy", name: "Aetheria Dawn", movesPar: 96, verified: true },
        { code: "KL-FN6A-JXG9-5", difficulty: "Easy", name: "Emerald Stream", movesPar: 108, verified: true },
        { code: "KL-M90N-Q2E7-N", difficulty: "Medium", name: "Crimson Spire", movesPar: 114, verified: true },
        { code: "KL-3V5P-SA5T-8", difficulty: "Medium", name: "Obsidian Crest", movesPar: 133, verified: true },
        { code: "KL-J8JD-CGAZ-4", difficulty: "Hard", name: "Royal Citadel", movesPar: 142, verified: true },
        { code: "KL-BJWR-KYT5-E", difficulty: "Hard", name: "Sovereign Summit", movesPar: 143, verified: true }
      ],
      klondike_draw3: [
        { code: "KL3-GBDP-0JQ3-C", difficulty: "Easy", name: "Triple Cascade", movesPar: 101, verified: true },
        { code: "KL3-XJFK-SFHE-M", difficulty: "Medium", name: "Grand Master", movesPar: 110, verified: true }
      ],
      freecell: [
        { code: "FC-0007-88A2-K", difficulty: "Easy", name: "Cascade Promenade", movesPar: 68, verified: false },
        { code: "FC-0015-3C91-W", difficulty: "Easy", name: "Harbor Light", movesPar: 74, verified: false },
        { code: "FC-0042-99F0-F", difficulty: "Medium", name: "Fortress Gate", movesPar: 88, verified: false },
        { code: "FC-0089-22B4-Q", difficulty: "Hard", name: "Labyrinthine", movesPar: 102, verified: false }
      ],
      spider_1suit: [
        { code: "SP1-0011-55E1-M", difficulty: "Casual", name: "Spider Silk", movesPar: 120, verified: false },
        { code: "SP1-0037-88C3-B", difficulty: "Standard", name: "Arachnid's Web", movesPar: 135, verified: false }
      ],
      spider_2suit: [
        { code: "SP2-0022-77D4-D", difficulty: "Challenging", name: "Dual Threads", movesPar: 160, verified: false }
      ],
      spider_4suit: [
        { code: "SP4-0044-99E8-V", difficulty: "Expert", name: "Black Widow", movesPar: 195, verified: false }
      ]
    };
  }
}
