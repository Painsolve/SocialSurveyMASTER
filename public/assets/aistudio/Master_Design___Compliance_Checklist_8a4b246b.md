# Master Design & Compliance Checklist (Locked Baseline)

## 1. Identity & Core UK Legal Boundaries (Gambling Act 2005)
* **Core Product Framing:** Primary identity is a **survey and rewards platform with an optional social skill-competition arena**—never framed as a gambling or wagering site.
* **Virtual Currency ("P") = "Money's Worth":** Even though the platform uses its own internal currency ("P"), because "P" can be exchanged for tangible outputs (cash via PayPal, gift cards via Tremendous, or physical goods), UK law treats "P" as having **"money's worth"** (Schedule 2, Gambling Act 2005). Spending "P" to enter a competition is legally identical to spending GBP, and all prize-competition rules apply in full.
* **No Direct P2P Transfers (Platform-Mediated Only):** Users cannot send, tip, or trade "P" directly to one another. Value only moves between users indirectly via the Arena's structured tournament ledger (entry fees collected by the platform $\rightarrow$ fixed guaranteed prizes issued by the platform), preventing peer-to-peer betting, money-laundering risks, and e-money transfer issues.
* **Genuine Skill Test (Section 14):** Outcomes must depend on genuine skill, knowledge, or judgment—meaningful enough that it would deter or prevent a significant proportion of entrants from winning purely by chance.
* **No Pool Betting or Gambling Language:** Never tie prizes to a live percentage of pooled stakes, and avoid *wager, bet, stake, pot, rake, odds,* or *jackpot* in UI and terms. Use *entry fee, skill challenge, guaranteed prize,* and *platform fee* (e.g., **100 P entry** for a **190 P guaranteed prize**).
* **Itemized Entry Fees:** Splitting an entry fee (such as **95 P entry + 5 P platform fee = 100 P total**) is fine as long as prizes remain fixed and guaranteed upfront.

## 2. Game Design, AI & Anti-Cheat Rules
* **Zero RNG:** No random number generators, random spawns, card shuffles/draws, loot rolls, or luck-based mechanics in outcome-critical states.
* **Deterministic AI:** Any computer opponent or bot must run on **100% deterministic logic** (fixed state machines or rule-based responses) rather than randomized move selection.
* **Meaningful Skill & Tie-Breakers:** Avoid mechanics relying purely on split-second reflex luck; settle ties with deterministic skill metrics (fastest time, accuracy, or a skill tie-breaker round), never random draws.
* **Fair Conditions & Anti-Cheat:** In asynchronous play, every entrant must face identical deterministic conditions, with server-side validation/replay logs to stop tampering, macros, or multi-accounting.

## 3. Tournament Formats & Scaling Rules
* **Separate Entry Rooms:** Run the same game across different entry tiers (e.g., **50 P**, **100 P**, **500 P**), each with its own independent, fixed payout table—never mix different entry fees into one shared pool.
* **Supported Formats:** 1v1 duels, fixed-capacity lobbies (e.g., 10/10), flexible lobbies (e.g., min 10 / max 20 starting within a set timer after hitting minimum), and asynchronous brackets ("play now, settle later" when cap/timer closes).
* **Compliant Scaling:** Scale prizes using **pre-published fixed milestone tiers** (e.g., 10–19 vs. 20+ entrants), **separate fixed-size brackets**, or **fixed platform-funded bonus bounties**—never a floating percentage of a pot, and never scale guaranteed prizes downward after opening.

## 4. Ledger, Float & Payout Readiness
* **4-Step Entry & Payout Flow:** Debit entry fee in **"P" upfront** upon entry $\rightarrow$ hold in a `held` state during play (refunding if cancelled before start or due to a platform fault) $\rightarrow$ pay guaranteed "P" prizes from **platform prize liability** (never directly from opponents' held fees) $\rightarrow$ sweep held "P" fees into platform revenue once finished.
* **Clean Accounting Separation:** Keep **survey/perk "P" balances**, **held "P" entry fees**, **prize liabilities**, and **staff-adjusted business float** separated, with zero float-based "compensation logic" altering win chances or payouts.
* **Commercial & Legal Guardrails:** Maintain clear **T&Cs**, **EULA**, and **UK GDPR Privacy Policy** with upfront **ASA CAP Code** disclosures (including clear "P"-to-GBP redemption rates), **18+ eligibility**, awareness of the **£90,000** UK VAT registration threshold on taxable supplies, and a UK gambling solicitor's **Legal Opinion Letter** on the finished live app for PayPal/Tremendous underwriting and ad approvals.

## 5. Admin "Arena Studio" Controls & Configuration Specs
*Note for Implementation: All Arena parameters below must be configurable by staff via the Admin Arena Studio UI/API and locked into an immutable tournament snapshot the moment a tournament opens so live rules cannot change mid-match.*

### A. Hierarchical Architecture (One Game $\rightarrow$ Multiple Live Modes $\rightarrow$ Multiple Entry Tiers)
Admin Studio must treat **Game Engine**, **Mode Variant**, and **Entry Tier** as separate modular layers so a single game (e.g., *Tile-Clearing Blitz*) can run simultaneously across multiple live formats and price points:
* **Layer 1 — Base Game Definition:** Core deterministic engine + shared rule config (or mode-specific rule overrides).
* **Layer 2 — Concurrent Mode Variants (per Game):** Admin can toggle multiple active modes side-by-side for the same game—for example:
  * *Variant 1:* **1v1 Live / Instant Match** (2 players, immediate start).
  * *Variant 2:* **10-Player Fixed Bracket** (Min 10 / Max 10).
  * *Variant 3:* **Asynchronous Daily/Hourly Leaderboard** (Min 10 / Max 50, play immediately, settle at deadline).
* **Layer 3 — Multi-Tier Entry Matrix (per Mode Variant):** Attached to **each** Mode Variant, Admin can activate multiple discrete entry fee tiers (e.g., `0 P` Practice, `50 P`, `100 P`, `250 P`, `500 P`, `1000 P`), each maintaining its own isolated room queue, entrant pool, and fixed payout table.

### B. Itemized Fee Split & Platform Margin Config
* **Itemized Fee Split (Platform Margin %):** Configurable per Mode Variant or Entry Tier (e.g., `90% / 10%` or `95% / 5%`—so a `100 P` entry displays cleanly as `95 P entry + 5 P platform fee`).
* **Compliance Guardrail:** The admin margin percentage is used **only** to calculate the itemized fee display and validate prize-pool sustainability before publishing—it must **never** dynamically alter a live tournament's advertised payout.

### C. Prize Structure & Scaling Config (Per Entry Tier)
* **Base Guaranteed Payout Table:** Admin sets exact, fixed **"P" prize amounts** per finishing rank (e.g., `1v1: 190 P` or `Leaderboard: 1st: 500 P, 2nd: 300 P, 3rd: 150 P`) anchored to `min_entrants`.
* **Milestone Step-Scaling Tiers (Optional per Tier):** Pre-defined attendance thresholds that unlock higher fixed payouts (e.g., `10–19 entrants = Base Table`, `20–29 entrants = Silver Table`, `30+ entrants = Gold Table`).
* **Fixed Bonus Bounties (Optional):** Fixed platform-funded bonus awards triggered at registration milestones (e.g., `Unlock +200 P Fastest Clear Bounty at 25 entrants`).
* **Underwrite / Shortfall Check:** Studio automatically calculates and flags maximum prize liability against the staff-adjusted **Business Float** before allowing a mode/tier to go live.

### D. Scheduling, Deadlines & Async Closing Rules (Per Mode Variant)
* **Live / Lobby Modes:**
  * `matchmaking_timeout_sec`: Max wait time for a 1v1 opponent before offering cancellation/refund.
  * `post_min_start_window`: Countdown timer triggered once `min_entrants` is reached (e.g., starts in `60s` unless `max_entrants` fills first).
  * `lobby_expiry_ttl`: Max time an unstarted lobby stays open before auto-cancelling and refunding `held` entry fees.
* **Asynchronous Leaderboard Modes (Mandatory Deadlines & Cutoffs):**
  * `registration_closes_at` & `submission_deadline_at`: Hard UTC timestamps (or rolling window durations like `1h / 6h / 24h`) when new entries close and all active runs must finish submitting.
  * `early_cap_behavior`: Toggle whether hitting `max_entrants` closes the bracket immediately for settlement or waits until `submission_deadline_at`.
  * `under_minimum_policy`: Explicit rule if `min_entrants` is not reached by `registration_closes_at` (auto-cancel + 100% `held` fee refund in "P").
  * `settlement_buffer_sec`: Brief post-deadline window (e.g., `30s–60s`) for in-flight server replay verification before finalizing the leaderboard and disbursing prizes.
* **Recurrence & Entry Limits:** Auto-spawn toggle (e.g., "Always keep 2 open rooms per tier" or "Spawn new 6-hour async leaderboard on close"), plus max entries per user per bracket (`default: 1`) and daily user entry caps.

### E. Legal Docs, T&Cs & ASA Compliance Management (CMS Module)
Admin Studio includes a versioned Legal & Rules CMS so every tournament displays compliant terms upfront without code deployments:
* **Versioned Legal Documents:** Admin can create, edit, and publish versioned **Master Arena T&Cs**, **Game-Specific Rules**, **EULA**, and **Privacy Policy**, logging user acceptance timestamps + version IDs per user.
* **Auto-Generated "Significant Terms" Summary Card (ASA CAP Code):** Studio dynamically renders a mandatory pre-entry summary box on the UI using the locked config:
  * Exact Entry Fee + Itemized Platform Fee (in "P" + GBP redemption equivalent).
  * Exact Guaranteed Prize Table & Milestone Thresholds.
  * Exact Mode Type, Min/Max Entrants, & Hard Closing Deadline / Refund Policy.
  * Explicit Tie-Breaker Rule & Disconnect Policy.
* **Mandatory Consent Gate:** Configurable toggle requiring explicit checkbox/tap confirmation on first Arena entry (and whenever T&Cs version increments).

### F. Per-Game Deterministic Rule Parameters
Admin Studio exposes game-specific rule tuners (saved as deterministic config JSON per Game/Mode):
* **Concept A (Tile-Clearing Blitz):** Match duration (`60s / 90s / 120s`), grid dimensions (`8x8`), tile color count (`4 / 5 / 6`), deterministic board/queue seed ID, combo multiplier curve, board-clear bonus points.
* **Concept B (Pattern Memory Matrix):** Grid size (`4x4 / 5x5`), starting sequence length (`3` or `4`), max rounds (`10 / 12 / 15`), tile flash duration in ms (enforcing a hard minimum floor so it stays human-perceivable), strike limit (`1` sudden death vs. `3` lives).
* **Concept C (Logic Pathing / Circuit Rush):** Puzzles per run (`5 / 8 / 10`), total clock (`90s / 120s / 180s`), puzzle difficulty tier (`Easy / Medium / Hard`), Par (optimal move) bonus points, curated deterministic puzzle pack ID.
* **Concept D (1v1 Tactical Combo Duel):** Starting HP (`100`), starting Stamina (`100`), per-turn decision clock (`10s / 15s`), max rounds (`7 / 9`), move damage/stamina cost matrix, and (for Solo/PvE) selectable **Deterministic AI Profile** (e.g., *Aggressive Rusher*, *Counter-Heavy*, *Stamina Punisher*—all pure rule-based state machines).

### G. Governance, Safety & Audit Controls
* **Granular Kill-Switches:** One-click pause at the **Global Arena**, **Game**, **Mode Variant**, or **Single Entry Tier** level—halting new entries and cleanly refunding `held` fees for unstarted/cancelled lobbies.
* **Replay & Anti-Cheat Thresholds:** Configurable server-side validation rules (minimum human input interval in ms, server-side deterministic score re-simulation check, automatic hold/flagging of anomalous scores for manual staff review before prize settlement).
* **Immutable Audit Snapshot:** Every tournament instance stores a read-only copy of the exact Arena Studio config, fee split, prize table, deterministic seed, T&Cs version ID, and staff-approval ID active at creation time.

## 6. Game Concepts & Mechanics Log

### Concept A: Deterministic Tile-Clearing Blitz (Match-3 / Cascade Puzzle)
* **Play Mode & Player Counts:**
  * **Asynchronous Primary (2-player 1v1, 10–20 flexible brackets, or 50–100 milestone brackets):** Ideal for async "play immediately, settle when bracket closes" because players don't wait in a lobby.
  * **Optional 1v1 Live:** Simultaneous 90-second sprint with live score progress bars.
* **Core Rules & Scoring:**
  * 90-second timer on a fixed $8 \times 8$ board.
  * Players swap adjacent tiles to form lines of 3+ or L/T shapes.
  * **Scoring:** Base points per tile + exponential combo cascade multiplier + "Board Clear" efficiency bonus (rewarding fewer total swaps for higher scores).
  * **Tie-Breaker:** Highest single cascade chain $\rightarrow$ fastest timestamp to reach final score.
* **API vs. UI Architecture Fit:**
  * **API:** Generates and stores one deterministic initial grid + fixed drop-queue array per bracket ID. Serves that payload at match start; receives the player's ordered move array (`[{from, to, timestamp_ms}]`) at match end and deterministically replays the moves server-side to compute the official score.
  * **UI (Web & Mobile):** Purely renders the grid, animations, and touch/mouse swap events from the API payload—zero scoring authority on the client.

### Concept B: Pattern Memory & Sequence Matrix ("Grid Recall")
* **Play Mode & Player Counts:**
  * **Asynchronous Primary (1v1, 10/10 fixed rooms, or 10–20 flexible brackets):** Very fast 60–90 second sessions; great for mobile and desktop between surveys.
  * **Optional Live Elimination (4–10 players):** Everyone sees the same pattern simultaneously; first mistake eliminates you, last player standing (or highest score after 10 rounds) wins.
* **Core Rules & Scoring:**
  * Progressive rounds (e.g., Rounds 1 to 12) on a $4 \times 4$ or $5 \times 5$ grid.
  * Each round displays a pre-scripted sequence of highlighted tiles (increasing in length and display speed, while staying well within human visual/cognitive limits).
  * Players have 3 lives (or 1 strike in Sudden-Death rooms) to tap the exact sequence back.
  * **Scoring:** Round completion points + streak multiplier + precision speed bonus (points awarded based on clean, accurate input speed per round).
  * **Tie-Breaker:** Fastest cumulative input time (in milliseconds) across completed rounds.
* **API vs. UI Architecture Fit:**
  * **API:** Serves the bracket's deterministic sequence array (or per-round payloads to prevent pre-fetching) along with server-issued round timestamps; validates submitted tap sequences and round completion times.
  * **UI (Web & Mobile):** Plays the visual/audio tile flashes and captures click/tap order; identical UX on browser mouse and mobile touchscreen.

### Concept C: Logic Pathing / Circuit & Tile-Rotation Rush
* **Play Mode & Player Counts:**
  * **Asynchronous Primary (1v1, 10–20 flexible brackets, or large milestone brackets):** Works exceptionally well async because puzzle-solving is self-paced against a 2-minute clock.
  * **Optional 1v1 Live Race:** First player to solve all 5 puzzles wins immediately (or highest score at 120 seconds).
* **Core Rules & Scoring:**
  * Players solve a fixed sequence of 5–8 deterministic spatial puzzles (e.g., rotating pipe/circuit tiles to connect power from Node A to Node B, or sliding blocks on a grid to unlock an exit) within 120 seconds.
  * **Scoring:** Fixed points per solved puzzle + **Optimal Move ("Par") Bonus** (extra points for solving in the minimum mathematically possible moves) + remaining time bonus.
  * **Tie-Breaker:** Fewest total moves across all puzzles $\rightarrow$ fastest total completion time.
* **API vs. UI Architecture Fit:**
  * **API:** Stores the pre-validated puzzle definitions (guaranteed solvable with a known optimal move count) per bracket; verifies the player's submitted rotation/slide sequence against the puzzle rules server-side.
  * **UI (Web & Mobile):** Renders tile states and handles single-tap rotation or drag-sliding cleanly across desktop and mobile screens.

### Concept D: 1v1 Tactical Combo Duel (Deterministic Fighter / Stamina Chess)
* **Play Mode & Player Counts:**
  * **Live 1v1 (Player vs. Player):** Simultaneous turn-based rounds (e.g., 10 seconds per turn to lock in a move, best of 7 rounds or reduce opponent HP from 100 to 0). Great for your social "challenge a friend" or live lobby feature.
  * **Solo vs. Deterministic Bot (1v1 or Async High-Score Ladder):** Player faces a rule-based AI boss/opponent where every move follows a strict, learnable state machine (zero random weights).
* **Core Rules & Scoring:**
  * Both players start with **100 HP** and **100 Stamina** and choose from 4 deterministic actions each turn (e.g., *Strike*, *Heavy Combo*, *Guard/Counter*, *Recover*) with clear rock-paper-scissors-plus-stamina interactions (e.g., *Guard/Counter* beats *Heavy Combo*, *Strike* interrupts *Recover*, *Heavy Combo* breaks *Guard* if stamina $\ge 50$).
  * Zero critical-hit RNG or random dodge chances—damage and stamina math are 100% fixed.
  * **Scoring (for Solo/Async Ladders):** Remaining HP + remaining Stamina + turn-efficiency bonus (winning in fewer turns).
  * **Tie-Breaker:** Highest remaining HP $\rightarrow$ highest remaining Stamina $\rightarrow$ fastest average decision time.
* **API vs. UI Architecture Fit:**
  * **API:** Acts as the authoritative turn-resolution engine—accepts move selections from both players (or runs the deterministic state-machine bot logic on the server), calculates exact HP/Stamina updates, and broadcasts the turn outcome to any connected UI client.
  * **UI (Web & Mobile):** Displays character/health states, stamina bars, and 4 action buttons; works seamlessly over WebSockets or polling across browser and mobile apps.