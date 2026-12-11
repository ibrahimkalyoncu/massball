# Massquishy (Alpha 01)

A mobile-first 2D arena game. Its core is gravity: every body pulls on every other body, players are liquid droplets, and mass compresses like a collapsing star. Play solo against AI opponents, or online with other people in one shared arena (see [Multiplayer](#multiplayer)).

Stack: TypeScript (strict), PixiJS 8, Vite, Vitest, PWA (manifest and service worker).

**Play:** https://ibrahimkalyoncu.github.io/massquishy/ (phone in landscape, or desktop). Each push to `main` builds, tests and deploys to GitHub Pages.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN, see the terminal)
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload, open on the LAN. |
| `npm run build` | Type check (app and Node config), then a production build in `dist/` with `dist/sw.js`. |
| `npm run preview` | Serves `dist/` (use it to test the service worker on localhost). |
| `npm test` | Physics and gameplay unit tests. |
| `npm run typecheck` | Type check only. |
| `npm run bench` | Headless simulation benchmark (default arena and 100 bots with 10,000 neutral objects). |
| `npm run tune` | Prints the gravity tuning table (trap distances, pull strengths, boost escape speeds, radii). |
| `npm run escape` | Prints whether a boosting player gets away from a chasing predator, for typical masses. |
| `npm run balance` | Bot matches: life times, deaths, leader changes, fires, flame rings, for the current rules and variants. `BALANCE_VARIANTS=current,no-ring` runs only those variants, `BALANCE_SEEDS=8` runs 8 seeds. |
| `npm run ring` | Prints how many stick motions close a flame ring, per rule variant and mass. |
| `npm run styles` | Bot matches per bot style: life time, peak mass, kills, fires, flame rings, time as the leader. `STYLE_MIX=classic` runs only the bots from before the styles. `STYLE_RING=instant` uses the flame ring before the fireball. |
| `npm run score` | Bot matches: life scores (median, kings, best life) and the share of each score part. `SCORE_WEIGHTS='{...}'` compares other weights. |
| `npm run icons` | Generates the PNG app icons in `public/icons/`, and the icons and launch images of the native apps in `ios/` and `android/`. |
| `npm run server:dev` | Runs the multiplayer server locally on port 8787 (no Cloudflare account needed). |
| `npm run server:deploy` | Deploys the multiplayer server to Cloudflare (run `npx wrangler login` first). |
| `npm run native:sync` | Builds the web part and copies it into the native apps (`ios/`, `android/`). |

URL options for testing on a device: `?debug` (performance line, and `window.massquishy` with the world for the browser console), `?tutorial` (start the tutorial at every load), `?bots=99&world=10000&neutrals=3` (stress test), `?seed=42`, `?dpr=2` (limit the render resolution), `?server=http://localhost:8787` (use another multiplayer server, for example the local one; `?server=off` hides online play). Press the backquote key (`) to show or hide the debug line on desktop.

## Controls

| Action | Touch (landscape) | Desktop |
| --- | --- | --- |
| Move | Left thumb: floating 360° joystick, or swipe anywhere (see below) | Mouse (move toward the pointer), WASD or arrow keys |
| Boost (hold) | Large right button | Space, Shift or left mouse button |
| Repulsion | Push | E or right mouse button |
| Sound on or off | **Sound** on the start screen or in the menu | M, or **Sound** on the start screen or in the menu |
| Music (next song, or off) | **Music** on the start screen or in the menu | **Music** on the start screen or in the menu |
| Menu (pause) | Menu button at the top left; Android: back button | Esc, or the menu button at the top left |
| Touch steering | **Controls: Joystick / Swipe** on the start screen or in the menu | (none) |

There is no shooting. Multi-touch works: you can steer, hold boost and tap Push at the same time. Portrait mode on a phone shows a "rotate your device" message and pauses the simulation.

**Swipe steering** (touch screens only; the default is the joystick): put a finger anywhere on the arena, but not on Boost or Push, and move it. The slime goes in the direction that the finger moves; where the finger touches is not important. An invisible anchor trails the finger on a 32 px leash (`input/SwipeSteer.ts`): the direction is from the anchor to the finger, always at full thrust. A new direction starts only when the finger is 10 px from the anchor, so a tap changes nothing. When the finger stops or lifts, the slime keeps its direction, as in a snake game. A faint dot shows the anchor while the finger is down. The first finger on the arena steers; other fingers can use Boost and Push at the same time. The choice is saved on the device (`massball.controls`).

The **menu** has Resume, the Sound, Music, Vibrate and Controls switches and **Leave game** (back to the start screen). In solo play the arena stops while the menu is open. Online the arena cannot stop for one player: the menu says so, and your slime stops steering until you close it. When the app goes to the background, the menu opens, so you decide when the game goes on.

**Languages**: English, Turkish and Spanish (`src/ui/i18n.ts`). The game starts in the language of the device when it has that language, else in English. The language list on the start screen changes it: the choice is saved on the device (`massball.lang`) and the page reloads. All game text comes from `t(key, params)`; a test checks that each language has every text with the same `{placeholders}` as English. Player names, song names and the server messages stay as they are.

## Tutorial

The first time the game opens, it starts a playable tutorial instead of the start screen. After that, the **How to play** button on the start screen starts it again. It has nine short lessons, each with a card at the top, a ring on the target and an arrow at the screen edge when the target is outside the view.

From the second lesson on, the game first **shows** the lesson: it plays it with your own slime while the card says **Watch** and names what you see (your controls do nothing then). Then the card says **Your turn** and you do the same. The eat and boost lessons show your mass and its change on the card; the boost lesson also shows your speed (about ×1.6 with boost).

**Every scene starts fresh**: each lesson, its demo, your turn, a new try of a demo, and a new try after Big or Giant caught you. A short flash marks the cut. Your slime starts at rest in the middle of the world (`start` in `TutorialScript`, with room on all sides), with the same color, no flame, no boost strain and no cooldowns, and the camera jumps to it. All of the scene before goes: Snack, Big, Giant, droplets, pieces, embers, rocks, fireballs, and the food within 1,000 of the middle (`SCENE_CLEAR`; the calm food farther out stays). That mass does not come back as droplets. Each lesson starts its random numbers from the same seed, so the demo and your turn start from the same scene.

Your slime keeps its mass from the lesson before (the eat and absorb lessons show the growth), but each lesson needs a minimum (`lessonMinMass`). A lighter slime eats the rest when the scene starts: food flies in, with the eat effect and sound.

| Lesson | Start mass | Why |
| --- | --- | --- |
| Move, eat, push, compress | no minimum (100) | The compress demo gets from 100 to 400 in about 2.7 s. |
| Absorb | at least 150 | Snack has 100, and you need 1.3× its mass; the rest lets Snack eat some food and stay food. |
| Boost, run, catch fire, fire bomb | at least 250 (`PRACTICE_MASS`) | About 5.7 s of boost; the longest demo (fire bomb) uses about 2.5 s. |
| Catch fire, fire bomb | at most 1,000 (`FIRE_MAX_MASS`) | Giant has at most 1,550 mass: a heavier slime could absorb Giant, and its pull moves Snack too much. |

If your slime has no mass left to boost during a lesson with boost, food comes again, in a demo too. A demo that does not get to its goal (no goal in 14 s, the slime was caught, or it hit Snack in the fire bomb lesson) starts again once from a fresh scene; after a second miss your turn starts, so a demo never stops the tutorial. In the fire bomb demo the slime moves away from Snack without boost when the loop closes, so the blast breaks Snack in view. Demo times in the tests (goal / until your turn): eat 2.2 / 3.6 s, absorb 2.7 / 4.1 s, boost 3.2 / 4.6 s, run 2.0 / 3.4 s, catch fire 2.3 / 3.7 s, fire bomb 3.8 / 9.0 s, push 1.2 / 2.6 s, compress 2.3 / 3.7 s. Each demo also gets to its goal when the tutorial jumps to it with a 100-mass slime.

1. **Move** to a ring (no demo).
2. **Eat** food until you are 50 mass heavier. Your gravity pulls the food in.
3. **Absorb** Snack, a lighter slime that runs away slowly. (With the shatter rule on, the card then explains it while your pieces come back.)
4. **Boost burns mass**: hold boost for 2 s. You are faster, but you shrink and leave droplets. It comes after the absorb lesson, so you have mass to burn.
5. **Run** from Big, a heavier slime with a red ring. Its gravity pulls you in. It waits 2 s, then chases you; boost out of its ring. If it catches you, the lesson starts again.
6. **Catch fire**: boost straight at Giant, a heavy slime that does not move. You catch fire on the way, and your hit sets Giant on fire. If you touch it without fire, it absorbs you and the lesson starts again.
7. **Fire bomb**: catch fire and fly a full circle around Snack, along the marked ring. The closed flame loop becomes a bomb with Snack trapped inside; the card explains the trap during the countdown, then the blast breaks Snack and its pieces fly to you. If you hit or absorb Snack first, a new Snack comes to the same place. In a bot test, circles from 90 to 330 units trap Snack on the first loop, 2 to 4 s after the start.
8. **Push** away the heavy rocks around you.
9. **Compress**: grow to 400 mass.

The tutorial runs in its own calm world (no bots, no decay) with the same rules and size as the arena; the arena waits meanwhile. Two things differ: it shows the gravity rings of all players (the run lesson points at Big's red ring), and neutral objects need the absorption ratio (the rocks of the push lesson must not be food). Each scene starts in the middle of the world and the lessons lead toward the open side, so you do not end up at a wall. **Skip** ends it at any time. The game remembers that you saw it (`massball.tutorial` in local storage).

## How the game works

- **Mass.** Players start at 100 mass, which is also the minimum. There is no maximum. Mass sets gravity strength, speed and what you can absorb. Neutral objects have mass 1, 10, 50 and 200.
- **Gravity.** `F = G × (m1 × m2)^1.2 / (d² + softening²)`, with smooth fade-out at the edge of the source's range. Forces are summed as vectors for all pairs first, then everything moves together.
- **Escape gets easier with distance.** The pull of a player that can absorb you is limited to 90% of your boost thrust when you touch it, and the limit falls to zero at the edge of its range. Close to it you need boost; past about half of its range your normal thrust is enough.
- **Shallow wells.** A predator only a little heavier than you has a shallow well: at 1.3× your mass its pull limit is 40% of the full limit, and it grows to the full limit at 4× your mass. Only giants trap you; a slightly bigger hunter must catch you with speed.
- **Gravity ring.** The thin ring around your player is its real interaction range (the same function the physics uses). The rings of the other players are hidden, so the screen stays clear. The specks on the floor are pulled toward heavy bodies and glow there, so you can still see every gravity well.
- **Movement.** Full speed (670 units/s) up to 400 mass, then `speed = 670 × (400 / mass)^0.12`, so large players slow down only a little. Movement is a thrust force against drag, so you keep momentum.
- **Boost.** ×1.6 speed while held, burns your mass as droplets behind you, stops at 100 mass, no cooldown. A short boost burns 5% per second; the share rises to 20% per second after 3 s of boost and goes back down in 2 s without boost. So a long boost costs more than the food you collect on the way: mid-size and big players shrink. While you boost, gravity holds you with only 35% of its force, so boost gets you out of a well at once; if a heavier player holds you tight, boost also sets you on fire (see below).
- **Absorption.** You absorb a player when your mass is at least 1.3× its mass and you overlap it. Mass, not radius, decides. Neutral objects (food, rocks, droplets) are food at any size; only the shatter pieces of another player need the 1.3× rule, because they are a part of that player. The prey stretches into the absorber and the mass transfers exactly.
- **Bites.** A player that catches you does not end your game: it bites off 40% of your mass (`absorption.biteShare`) and you fly away from it at 1,100 units/s (`biteThrow`). For 2 s (`biteProtection`) nobody can absorb you; a bubble shows it. Only a player that would drop below the minimum mass (100) is absorbed whole and dies, so a small player loses nothing that it had not just eaten. In bot matches (`npm run balance`, 6 seeds × 5 min) against whole absorption (`no-bite`): deaths 135 → 62, average life of the dead 84 → 112 s, leader changes 79 → 108, longest reign 292 → 232 s. A share of 0.3 or 0.5 gave about the same. The tutorial keeps whole absorption: a caught player starts the lesson again. `biteShare` 0 turns bites off.
- **Shatter and regroup (off for now).** Absorbing a player does not break you: `shatter.enabled` is false in `src/core/GameConfig.ts` (also for the server); the code and tests stay, and only a code change turns it on. In a bot benchmark (3 seeds × 5 min, with levels on) the rule off gave fewer deaths (56 → 42), more leader changes (44 → 52) and a shorter longest reign (270 → 184 s): fire mode already stops a runaway leader. With the rule on: every player you absorb hits you. The impact energy decides how much of you breaks off, as in planetary collisions: `Q = ½ × μ × v² / (m1 + m2)` with the reduced mass `μ = m1 × m2 / (m1 + m2)` and the closing speed `v`, then `broken share = 0.5 × Q / Q*` (at most 60%). A slow bite of a small player breaks little or nothing; a fast collision with a heavy prey breaks a lot. The pieces fly out, then steer back to you, and after 3 s all survivors rejoin. Meanwhile:
  - anyone heavy enough can absorb your pieces, and that mass is lost for you,
  - your core is smaller, so players that were too small before can absorb it,
  - you cannot absorb players, and your pull no longer traps anyone.

  A small player that cannot get away can turn and ram the predator at full boost: it is absorbed, but the predator breaks much more.
- **Compression (off for now).** The levels stay in the code but are off by default (`compression.enabled` false in `src/core/GameConfig.ts`, also for the server). No URL option or switch turns them on: only a code change. With levels on: at 400, 1,600, 6,400, … (×4 each time, no limit) you collapse: mass stays, radius drops, outgoing gravity becomes `1.25^level`. The level shows on the body: a numbered badge and, from level 1, a glow in the level color (silver → cyan → green → gold → orange → red → violet, then all colors). A shattered player keeps its level until its pieces are back.
  Without levels (the default) you grow as you eat (radius ∝ mass^0.3), and the gravity range and strength grow smoothly with the mass (equal to the level values at each threshold). The level badge, the level bar, the death screen level and the compress lesson are hidden.
- **Fire mode.** Move faster than 850 units/s and you heat up; after 0.2 s you catch fire (longer when you are only just faster). The speed is absolute: in open space a light player at full speed catches fire after about 0.6 s of boost (1 s from rest), a 1,600-mass player after about 1.7 s, and above about 2,800 mass boost alone is not enough (a fall into a giant's gravity well still is). When you are trapped (players that can absorb you pull you harder than your own thrust), boost heats you up at any speed and you catch fire after 0.4 s: boost lights the escape. Nobody can trap the biggest player, so it never gets this. While you blaze:
  - nobody can absorb you, and no gravity pulls you: you fly straight,
  - you crash the players you hit instead of absorbing them. A player that you could absorb breaks into pieces and dies (its death screen says "Crashed by"). A heavier player loses 12% of its mass as pieces at once, then it burns for 3.5 s and loses 7% of its mass per second as embers that fly out of its gravity well. Anyone can eat pieces and embers at once; the hit player can take them back only after 15 s. After a burn it cannot catch fire again for 3 s.
  - pieces and embers lighter than 20 burn away in sparks; their mass goes back to the arena. So a small crashed player leaves nothing, and only big burning players (from about 1,400 mass) drop embers.
  - **Flame ring (trial).** You leave a flame trail that lasts 4 s. When your path crosses your trail, or passes within your body radius + 30 of it, the loop closes and becomes a **fireball**: a ball of flame at the center of the loop, as big as a circle with the area of the loop (at least radius 55). A big countdown 3, 2, 1 shows over it (`fuse` 3 s), then it explodes:
    - **Trap.** A player whose center is inside the fireball when it forms is trapped: a wall at the edge keeps its body inside until the blast. You (the owner) are never trapped. The players outside cannot come in: the wall keeps them out too (they bounce off the fireball). Each trapped player gives you 200 points when the fireball forms. You see "You trapped …! +200", and the trapped player sees "… trapped you!". At the blast you see "BOOM! You blew up … and hit … +points" (the points of the blast, without the burns), a victim sees "… boomed you!", and the players near the blast see "… boomed …!" when it killed somebody.
    - **Blast.** It reaches 2.5 fireball radii (`blastReach`; a dashed ring shows it). A player inside the fireball loses 25% of its mass as pieces when the fireball has radius 55, more for a bigger one, up to 45% from radius 300 (`smallShare`, `bigShare`, `bigRadius`). Outside the fireball the share falls with the square of the distance left to the blast edge: halfway to the edge it is a quarter, at the edge nothing. A player inside that you could absorb breaks into pieces and dies instead ("Crashed by"). A body that touches the fireball catches fire. Food inside flies out from the center, and objects heavier than 30 break into food pieces.
    - **Pieces.** The pieces of the players pop out a little, then fly to you (for at most 6 s, faster than other food: they catch you at full boost), so you collect them; other players can still eat them on the way. They never burn away as sparks: the pieces of a small player are fewer and bigger. If you died before the blast, the pieces are plain food and nobody dies.
    - **No protection.** Nothing protects a player in the reach of the blast: not a flame, not the shield after a push, not spawn protection. Only you (the owner) are safe from your own fireball. A trapped player always gets the full share, and dies when you could absorb it. A player that is not trapped and that you could not absorb now (for example blazing, shielded or just bitten) loses its share instead of dying. Spawn protection only keeps a player out of the trap. A trapped player sees "Trapped!" under the number. Burn immunity only stops a new burn: the player still loses its pieces.

    The loop must hold at least the area of a circle with radius 55, and after a ring your trail starts again only after 4 s. To close a ring, keep boost held and turn the stick around once in about 1.3 to 4 s. A light player that lets go of boost slows down in the turn, and its flame can go out before the loop closes. A hard turn at a fixed angle makes a spiral that does not come back to the trail. In `npm run ring` (20 stick motions: smooth and shaky circles and fixed angles, 300 to 3,000 mass) the 3 s trail and the near miss raised the closed rings from 2-5 to 8-14 of 20 without boost, and from 7-12 to 16-17 of 20 with boost held, compared with the first trial (2 s, crossing only). Bots close about 40 rings per match, most of them by chance and small (radius 100 on average). In bot matches (`npm run balance`, 6 seeds × 5 min) against the ring before the fireball (`ring-instant`: the loop explodes at once, 35% for each player inside, nothing outside): deaths 94 → 130, leader changes 117 → 134, longest reign 191 → 160 s, leader/second mass 1.78× → 1.79×. The fireballs trapped 28 players and their blasts hurt 36 (the instant rings 41); no blast killed a player. Bots keep out of the blast. Since no protection saves a trapped player (with the bot styles, 6 seeds × 5 min): 268 rings, 44 players trapped, 60 hit by a blast, 4 killed by a blast, 102 deaths, 137 leader changes, longest reign 160 s. With fire at the own top speed and boost that keeps the flame: 579 rings, 123 players trapped, 138 hit by a blast, 4 killed by a blast, 104 deaths (38% within 30 s of the spawn, before 26%), 145 leader changes, longest reign 202 s, bites 420 → 271. The run-to-run spread is large: the same instant rule before this change gave 118 deaths and 140 leader changes. A shorter fuse (`fuse-2`) gave 108 deaths and 105 leader changes, a smaller or bigger blast (`reach-2`, `reach-3`) 117 and 129 deaths, 129 and 148 leader changes. The 4 s trail (before 3 s) lets a slow player close a bigger loop around a big target (3 seeds × 5 min against `trail-3`): 368 rings against 330, average radius 113 against 96, 78 players trapped against 54, 104 hit by a blast against 72, deaths 68 against 69, 6 killed by a blast in both. In `npm run ring` with boost held it closes 19 of 20 loops at every mass (before 17-18). Values: `fire.ring` (`enabled`, `trailTime`, `pointStep`, `minRadius`, `closeReach`, `fuse`, `blastReach`, `smallShare`, `bigShare`, `bigRadius`, `blastSpeed`, `piecePop`, `seekDelay`, `seekRamp`, `seekTime`, `seekSpeed`, `seekSteer`, `cooldown`). Pyro bots fly rings on purpose (see **Bots** below).

  **Boost lights the flame, the same for everybody.** Hold boost for 0.5 s (`fire.boostIgniteTime`) and you catch fire, whatever your mass and speed: a big, slow player as fast as a small one (it still speeds up slowly). While you boost, the speed does not count. A blazing player that holds boost keeps its flame (`fire.boostKeepsFlame`): it can turn a flame ring as slowly as it needs. Without boost, the speed rule below still lights a fast player (for example in a giant's gravity well).

  When you slow down, the flame burns on and goes out after 2.5 s (it gets smaller; speed fills it again). Heat that did not ignite yet goes in 0.6 s. Bots catch fire when they flee or chase, run up at bigger players to burn them, and push blazing players away.
- **Stone mode** (off for now: `stone.enabled`). Stone items lie in the arena; a taken one appears again at another place after 12 s. Touch one and you turn to stone for 8 s (another item adds time, up to 14 s):
  - you are 30% faster, nobody can absorb you, and you do not shatter when you absorb a player,
  - a hit on a body you cannot absorb breaks pieces off it. The broken share is `Q / Q*` with `Q = ½ × v² × m_stone / (m_stone + m_target)` (the closing speed `v` along the contact, `Q*` = `stone.criticalEnergy`), at most 60% for a player. So speed counts most, and a heavier target breaks less: with full boost into a player at rest, an equal player loses 60%, a player 4× heavier about a third, a player 10× heavier about 15%. Hits slower than 160 units/s break nothing.
  - A player you break shatters as usual: its pieces fly out and come back after 3 s, and anyone heavy enough (you too) can take them. For 0.6 s nobody can absorb it, and it cannot break again until its pieces are back.
  - Heavy neutral objects (50 mass and more) that you cannot absorb break into small food.

  Bots take the stones near them, and as stone they do not flee: they ram.
- **Repulsion** (7 s cooldown): pushes nearby bodies away (light bodies far, heavy bodies little, with recoil for you). Heavier players push harder and farther: the power is (mass / 100)^0.2, from 1 to 3 (about 1.6 at 1,000 mass, 2.5 at 10,000). The impulse grows with the power and the reach (260) with its square root. A pushed player may fly faster than the normal top speed for 0.8 s (up to 1,600 × the pusher's power), and that speed does not heat it, so a push does not set it on fire. A giant at 10,000 mass throws a small player about 1,700 units in 1 s, out of its gravity range.
- **Shield** after a push (2.5 s): nobody can absorb, burn or crash you, and no other player can come into the ring around you (body radius + 60 × √power). A player that runs into the ring stops there and bounces off a little. When two shields meet, they share the push by mass. The ring shows an arc for the time left. `repulsion.shield` false turns the ring off (the protection then only stops absorption, as before).
- **Bots.** Each bot plays like one kind of player (`src/ai/BotStyles.ts`). The style sets its level (reaction time and aim) and its habits, and the bot takes a name that fits it. `bots.styles` gives the share of each style; of 16 bots now 4 are newbies, 3 grazers, 3 hunters, 2 pyros, 2 scavengers and 2 pros:
  - **Newbie**: slow, with a loose aim. It sees danger late, seldom uses boost and push, wanders about and sometimes drifts for a second. Easy prey.
  - **Grazer**: eats food and runs early from every bigger player. It almost never attacks, so it grows big.
  - **Hunter**: sees far, chases smaller players, keeps to one target and boosts at it.
  - **Pyro**: goes after the big players. It runs up to catch fire, then flies a flame ring around a target that moves slower than 330 units/s. The circle goes around the place where the target will be when the lap ends, so a slow target that moves is trapped too. A faster target it rams.
  - **Scavenger**: takes the leftovers of other players (boost drops, embers, pieces) and waits at the edge of a big player's range.
  - **Pro**: fast and exact, and careful. It does not spend mass on fire runs. With the fireball rule, pros that flew rings did worse (10 seeds × 5 min of `npm run styles`: peak mass 4,644 on average, 511 s as the leader); without rings: 8,145 and 845 s.

  Every bot keeps out of the blast of another player's fireball while it counts down (nothing protects it there) (a newbie sees it late) and does not go for food there. A trapped bot cannot do anything about the blast.

  In `npm run styles` with `BALANCE_SEEDS=6` (6 seeds × 5 min) the scavengers lived longest (166 s on average), then the hunters (137 s) and the pros (122 s, 25 lives); the newbies lived shortest (73 lives, 51 s). With `STYLE_RING=instant` (the flame ring before the fireball) the pros lived 157 s (14 lives, peak mass 9,110). These numbers change much from seed to seed. A pyro traps a big player that stands still in a fireball in 10 of 10 tests, and one that moves at half speed in 11 of 20. Compared with the bots before the styles (`classic-bots` in `npm run balance`, 6 seeds × 5 min): deaths 56 → 118 (most of them newbies), leader changes 137 → 140, longest reign 203 → 230 s. `bots.styles = { classic: 1 }` gives the old bots back.
- **Balance.** Large players decay slowly (0.3% per second of the mass above 500); the mass returns to the arena as droplets. New players spawn away from dangerous gravity fields with 3 s of protection.

## Score and points

Each life gives a score. At the death, the game turns the stats of the life into points (`scoreLife` in `src/core/Score.ts`) with the weights of `score` in `src/core/GameConfig.ts`. Each part is rounded to whole points:

| Stat of the life | Points |
| --- | --- |
| Peak mass | 1 per 50 mass |
| Seconds as the king (the player with the most points, with the crown) | 2 per second |
| Fireball kills (players killed by the blast of your fireball) | 900 each, + 100 for the kill: 1,000 |
| Traps (players inside your fireball when it formed) | 200 each |
| Fireball hits (players hurt by the blast that lived on) | 150 each, + the crash and the burn: about 190 |
| Fireball damage (mass the blast broke off other players, the killed ones too) | 1 per 20 mass |
| Kills (players absorbed whole or crashed) | 100 each |
| Bites out of other players | 20 each |
| Burns (players you set on fire) | 10 each |
| Crashes (fire hits that broke pieces off a player that lived on) | 30 each (with the burn: 40) |
| Seconds alive | 1 per 5 s |

The harder the move, the more it gives: a fireball kill, then a trap, a fireball hit, a kill, a fire hit on a heavier player, a bite. Mass gives little: food is easy to collect, a fireball is hard to fly. A trapped player that dies at the blast gives 200 + 1,000 = 1,200, + its mass as damage. The damage makes a blast on big players worth more than one on small players, and a mass knocked off by a blast gives 2.5 times the points of the same mass eaten. In the score bench (`npm run score`) the fireball parts give about 40% of all points (the damage 5%; the best pyro lives get 500-1,000 from it) and the peak mass about 11%. The rank bonus is off (`rankBonus: []`); the king gets its points per second.

A fire hit on a heavier player gives a burn and a crash (30 points). A crash that kills counts once, as a kill. **Matches of 15 minutes** (`match.seconds`, `src/systems/MatchSystem.ts`). In a match the points of all your lives add up: a death does not take them away, and a new life starts with them (`Player.banked`). The king is the player with the most match points; the leaderboard shows the match points of each live player (the king first, with the crown) and the time left. When the time is up, all lives end ("Time is up", scored as a death), the arena is empty, and the next match starts with 0 points for everybody. Solo games and the online room run the same matches. A player that never grew past the start mass is not king. Online, the server sends the points, the king and the end of the match every 0.5 s (the `scores` message).

**Leaderboards** (week, month, year, all time; `src/networking/Leaderboard.ts`). The points of each online life go to the server, which adds them per player key (a random key per device, `massball.playerKey`, sent with `join`) for the ISO week, the month, the year and all time (UTC), in the SQLite storage of the `GameRoom` Durable Object. `GET /leaderboard?period=week|month|year|all&key=…` gives the top 20 and the rank of the key; the start screen shows it (Leaderboard). Solo points count only in the points total on the device: the server cannot check them.

- **Counting.** `src/systems/StatsSystem.ts` runs at the end of each tick, before the flush, so a player that died in the tick gets the counts of the tick. It counts kills, bites, burns, crashes, traps, fireball hits and fireball damage from the events of the tick, computes the points of each live player (`Player.score`, `liveScore`), gives the king time to the player with the most points in each tick (`World.kingId`) and sets the best rank by points once per second. The rules do not know about it.
- **Death screen.** The score of the life, its parts (only the parts that gave points, the biggest first), the new points total and a "New best" mark when the life beat the best score of one life. The start screen shows the points total and the best life, from the first points on.
- **Saved** in local storage: `massball.points` (the total, for the shop later) and `massball.bestScore`.
- **No points** for the tutorial (it runs in its own world; only a death in the arena counts) and for a life that ends with **Leave game**.
- **Online.** The arena of the server decides. The death message has the stats of the life (`stats` in `DeathInfo`), and the client computes the score with the same function and config. The stats are plain numbers (whole units, times in steps of 0.1 s), so a server can compute and keep the same score later (leaderboards). The field is optional, so the protocol version did not change: an old client ignores it, and a new client with an older server gets a score from the older fields (peak mass, kills, time).
- **Weights.** In bot matches (`npm run score`, 6 seeds × 5 min, 213 lives; the lives still on at the end are scored then): median life 504 points (320 for the 118 lives that ended), median of the lives that were king 1,647, best life 4,442 (3,334 of it from a peak mass of 33,337). Share of all points: peak mass 52%, rank 11%, fire hits (burns and crashes) 21%, kills 7%, bites 3%, time alive 3%, king time 2%. With the first weights (burn 20, crash 40) fire hits were 36% of all points: bots hit heavier players very often (a scavenger got 3,000 points from 50 hits in one life, more than from its mass). Now a fire hit gives 30 points: two bites, less than a third of a kill. `SCORE_WEIGHTS='{"perBurn":20,"perCrash":40}'` compares other weights.

## Design decisions to know

These are deliberate and configurable in `src/core/GameConfig.ts`:

- **Boost can always escape, and distance helps.** With the formula above, gravity grows much faster than thrust at high mass, so large players could trap others with no way out, and the pull stayed at its limit over almost the whole range. Now one predator pulls at most `predatorPullAtContact × (1 − u)^predatorPullExponent` of your boost thrust, where `u` goes from 0 at contact to 1 at the edge of its range (`gravity.predatorPullAtContact` 0.9, `gravity.predatorPullExponent` 0.75). The sum of all pulls stays below 90% of the boost thrust (`gravity.boostEscapeFraction`). That alone was not enough: at contact boost kept only 10% of its thrust, so you crawled away slower than the predator moved (it even dragged you in), and 86% of the small players that died were boosting. Two rules fix it:
  - A boosting player feels only 35% of the gravity (`gravity.boostGravityScale`): at contact it moves away at about 70% of its boost speed, faster than the predator's normal speed.
  - A trapped player that boosts catches fire after 0.4 s at any speed (`fire.wellHeatTime`), so a predator that boosts after it cannot absorb it.

  With both, the prey gets away in every case of `npm run escape` (before: it died in almost every case). In bot matches (`npm run balance`, 3 seeds × 5 min) deaths went from 284 to 65, the average life of the dead from 39 s to 99 s, and the leader changed 52 times instead of 20 (leader/second mass 4.6× → 2.1×). Fire is much more common (918 fires instead of 159). The `boost-held`, `no-well-heat` and `boost-0.5` variants compare the rules. More kills: raise `gravity.boostGravityScale` (0.5 gave 132 deaths without the fire rule) or `fire.wellHeatTime`.
- **Push grows with mass, and shields.** A trial: the push of a big player throws everything far out of its range, and the shield keeps every player and fireball out for 2.5 s. In bot matches (`npm run balance`, 3 seeds × 5 min) against the old push (`push-old`): deaths 65 → 56, leader changes 52 → 44, burns on the leader 122 → 104, leader/second mass 2.10× → 2.17×. The run-to-run spread is large (`no-shield` and `push-flat` gave 33 and 35 leader changes), so the leader is at most a little safer. If the leader gets too comfortable, shorten `repulsion.protectionTime` or lower `repulsion.massScaleMax`.
- **Fast movement.** The normal speed is the old boost speed, and boost is ×1.6 on top of it. Gravity (`gravity.G`, the acceleration limits) and the shatter energy (`shatter.criticalSpecificEnergy`) were scaled with it, so escape and shatter feel as before: past about half of a predator's range your normal thrust escapes, a bite at normal speed breaks about a third, a boosted hit breaks the most.
- **Shatter values.** All in `shatter`: `criticalSpecificEnergy` (Q*, lower = breaks more easily), `maxFraction`, `regroupTime`, the piece sizes and the return flight. The rule is off now (`shatter.enabled` false). `npm run tune` prints the broken share for typical meals and speeds; `npx vitest run --config bench/vitest.config.ts bench/shatter-stats.test.ts --silent=false` prints shatter statistics of a 3-minute bot match.
- **Only a predator can trap you.** Bodies that cannot absorb you (similar players, neutral objects) can together pull you with at most 55% of your normal thrust (`gravity.nonPredatorPullFactor`). Without this, two 100-mass players stuck together forever.
- **Radius after compression.** The reference model used density ×4 per level, which puts every player back at the base radius at each level, so a 1.6M player looks like a new one. The default is ×2.5 (`compression.densityFactorPerLevel`): the radius still drops visibly at each collapse but grows slowly over the levels. Set it to 4 for the reference behavior.
- **Light neutral objects.** Objects under 50 mass pull players but not other neutral objects; that pull is below about 2 units/s² and cost most of the CPU in dense clusters (`gravity.neutralSourceMinMassForNeutrals`, 0 = all pairs). Heavy neutral objects collide with other neutral objects so food does not pile up inside them.
- **Own droplets.** For 6 s a boost droplet and the player that released it do not attract or absorb each other, so you cannot re-absorb your own trail. Shatter pieces do not attract their owner either: they fly out, then steer back by themselves, so other players have a fair chance to take them.
- **Fire mode values.** All in `fire`: `enabled`, `igniteSpeed`, `heatUpTime` and `heatSpread` (how fast you heat up above the speed), `coolDownTime` (heat before the flame), `wellHeatTime` (fire when you boost out of a trap), `burnOutTime` (how long the flame burns on after you slow down), `burnTime`, `burnRate`, `burnImmuneTime`, the embers (`emberMass`, `maxEmbersPerSecond`, `emberSpeed` + `emberRangeSpeed` × gravity range, `emberImmune`), `ignoreGravity`, the crash (`crashShare`, `crashPieceMass`, `crashMinPieces`, `crashMaxPieces`, `crashPieceSpeed`) and `dustMass`. The boost cost: `boost.massConsumptionPerSecond`, `maxConsumptionPerSecond`, `strainTime`, `recoverTime`.
- **Small players.** Objects of any size are food (`absorption.neutralRatio` 0) and wells are shallow for small mass ratios (`gravity.predatorPullMinShare`, `gravity.predatorPullFullRatio`; set the ratio to 0 for the old deep wells). `npm run balance` prints life times, how many players reach 400 mass, who kills the small ones and how safe the leader is, for the current rules and the rules before fire mode. In the last run (3 seeds × 5 min of bots), compared with the rules before fire mode: small players that died before 400 mass 142 → 91, players that reached 400 mass 54% → 69% (in 12 s instead of 20 s), leader/second mass 10× → 5×, leader changes 25 → 23; the leader was set on fire 47 times in 15 minutes. Without levels (`no-levels`): 108 small deaths, 66% reached 400, 26 leader changes, leader/second mass 4.9×.
- **Stone mode values.** Off for now (`stone.enabled` false); the code and tests stay, with the last tested values. All in `stone`: `itemCount`, `respawnDelay`, `duration`, `maxTime`, `speedMultiplier`, `criticalEnergy` (lower = breaks more), `minMassShare` (a lower limit of the stone's mass share, so a small stone still breaks a giant), `freePieces` and `freePieceImmune` (broken pieces are free food that does not return), `minHitSpeed`, `hitProtection`, and the food pieces of broken neutral objects.
- **No shooting.** The earlier Mass Cutter and Magnet abilities were removed: fire mode gives small players their chance against big ones without a ranged attack.

## Project structure

```
src/
  core/        GameConfig (all balance values), World (simulation + tick order), GameLoop (fixed 30 Hz + interpolation),
               Game (client wiring, points total), Events, Score (the score of a life), Random (seeded), UrlOptions,
               Platform, AppUpdate (forced App Store update), LiveUpdate (live updates of the web part in the iOS app)
  physics/     GravitySystem, SpatialHash, CollisionSystem, Integrator, MassModel (shared formulas), Vector2
  entities/    Entity, Player, Particle (neutral objects, droplets, shatter pieces)
  systems/     Movement, Boost, Combat (repulsion), Absorption, Shatter (impact and regroup), Fire (heat, flame, burning),
               FlameRing (flame trails, fireballs: trap, countdown and blast, ring pieces that fly to the owner),
               Stone (items, stone mode, hits; off),
               Compression, Decay, Spawn, Stats (the life stats for the score)
  ai/          BotController (bot decisions, flame ring flights, respawn), BotStyles (the kinds of player a bot plays like)
  rendering/   Renderer, JellyRenderer (liquid bodies), SlimeRenderer (body and face), Goo (liquid necks), GravityFieldRenderer (rings),
               BackgroundRenderer (backdrop, gravity specks, wall), NeutralRenderer (particles), Fire (flames), FlameTrails (flame trails), Fireballs (fireballs, countdowns, blasts), StoneItems, Textures, Effects,
               Camera, Colors
  input/       PlayerCommand, TouchJoystick, TouchSwipe + SwipeSteer (swipe steering), Steering (the saved choice), MobileControls, KeyboardInput, InputManager
  networking/  Protocol (messages, binary snapshots), Room (server arena, shared with the tests), OnlineSession (WebSocket client),
               RemoteWorld (client copy of the server arena, interpolation), LocalTransport (solo), ServerAddress, Bytes
  tutorial/    TutorialScript (lessons, Snack, Big and Giant, progress; no DOM)
  audio/       Sound (Web Audio sounds made in code, vibration), FeedbackPlanner (events to sounds; no DOM),
               Music (plays a song), MusicScore (the four songs as data; no DOM)
  ui/          Hud, Screens, TutorialOverlay (lesson card, target ring, edge arrow)
  pwa/         registerSW, sw.template.js
tests/         unit tests
bench/         benchmark and tuning scripts
scripts/       generate-icons (`npm run icons`), live-update-bundle (the zip and manifest of the iOS live update)
server/        Cloudflare Worker and Durable Object of the multiplayer server (wrangler.jsonc)
```

The simulation (`core/World.ts`, `physics/`, `systems/`, `entities/`, `ai/`) has no DOM, PixiJS or timing code. Rendering only reads it.

### Tick order (`World.step`)

1. Capture the state (previous positions for interpolation), count down timers.
2. Build the spatial hash.
3. Compute and sum gravity for all pairs in range (force accumulators only).
4. Boost state, movement thrust, abilities, return flight of shatter pieces (and rejoin when the regroup time ends), flight of flame ring pieces to the owner of the ring.
5. Integrate acceleration, velocity and position for all bodies at once.
6. Rebuild the hash; heat and flame from the new speed; stone hits and fire contacts (crash and burn; before the collision response removes the closing speed), the fireball countdowns and blasts, the flame trails and new fireballs, soft collisions, the shield rings after a push, the fireball walls (after everything that moves a player), then absorption (detected first, applied together, heaviest first), then the shatter of every player that absorbed a player (not a stone); then the stone item pickups.
7. Decay, burning (embers), compression, spawns, the life stats (StatsSystem, from the events of the tick); apply all additions and removals.

### Liquid bodies

Each player is drawn from 48 perimeter points (configurable, 32–64) with damped springs. The target shape comes from velocity (stretch, two thin tails behind and a bulge in front), slow lumps that drift around the outline, acceleration (inertia lag), net gravity (tidal stretch toward the pull), contacts (flattening against touching bodies with area kept about constant), boost, absorption (stretch into the absorber) and compression (radius collapse with overshoot and a flash). In stone mode the soft parts mostly stop and the outline gets facets, with cracks and flat chips on a matte gray body; it flickers in the last 1.5 s. In fire mode an orange glow grows with the heat; a blazing body sits in a large flickering comet of flame (dark red at the edge, white-yellow at the core) with many sparks behind it, the body itself glows orange with flame tongues at the rim, and the glow around it is large, and a burning body has flame tongues all around and glows orange while its embers fly out. It is visual only: the physics uses circles.

### Look

The players are slimes on a dark, colorful arena:

- **Own color.** Each player gets one of 12 body colors when it spawns (`SLIME_COLORS`; the color that the fewest players in the arena have). Its boost droplets and shatter pieces have the same color.
- **Level on the body.** A numbered badge at the top right and a glow in the level color. The heaviest player wears a crown.
- **Face.** The eyes look where the body goes and blink. They grow and watch the threat when a player that can absorb you is close (with a sweat drop), close happily after a meal, and spin while the body is shattered (with stars over the head). Shatter pieces have small eyes that look at their owner.
- **Bite animation.** A player that bites or eats another player chews for about 1 s (the mouth opens and closes, the cheeks puff, the body pulses with each chew), then burps: a round mouth, a big pulse and two bubbles. The bitten player shows a round piece cut out of the side that faces the biter, with tooth marks on the cut edge. The cut holds for 0.4 s, then the body grows back in 0.9 s (constants `BITE_*` in `JellyRenderer.ts`). Its face squeezes the eyes shut for 0.7 s.
- **Body.** Glossy goo, seen from above (there is no "down"): a saturated rim, a bright crescent on the far side where the light comes through, a brighter middle, a wet surface that flows slowly (a sheen texture made in code), a thin bright edge and highlights, and a glow in the body color around it. The outline is never round. New players sit in a bubble while they are protected.
- **Liquid merge.** The goo reaches out to food it can absorb, to its own droplets and to its own returning pieces with a liquid neck that gets thinner and lets go. Droplets come off the tails of a fast body. An absorbed player flows into the absorber through a neck.
- **Arena.** A tiled backdrop that moves slower than the world (parallax), glowing food in candy colors, a neon wall, short screen shakes for your own hits.

Everything is drawn with PixiJS Graphics, sprites and particles; there are no image files. Small bodies on screen get fewer details.

### Sound and vibration

Every sound is made in code with the Web Audio API (oscillators and filtered noise) (`audio/Sound.ts`). The only audio file is the burp, `audio/burp.mp3` ("burp" by oceaneyes91 on Pixabay, Pixabay Content License): until it has loaded, an oscillator burps. `audio/FeedbackPlanner.ts` turns the events of a frame into sounds and a vibration:

- **Your own events** play at full volume: a blip for food that goes up one semitone for each bite of a quick series, a gulp with a chime when you absorb a player, a chomp, three chews and a recorded burp when you bite one, chews and the burp after a gulp, a rip when you are bitten, a whoosh when you boost or catch fire, crackle for burns, a crunch for crashes, a roar when a flame ring closes, a tick for each number of a fireball countdown (louder, with a vibration, when you are trapped) and a deep boom when it explodes, glass for shatter, a rising chord for a new level, and a fall when you die.
- **What other players do** plays at 30% volume, and only on the screen. Their food makes no sound. The arena behind the start screen is silent.
- **Vibration** (Android phones and the native apps; iPhone browsers cannot vibrate) comes only for your own events. A hit you take vibrates longer than a hit you give.
- **Your flame** has its own sound: a roar that moves and random crackle while you blaze, softer crackle while you burn. It fades out when the flame goes out or the menu opens.
- Low sounds also have a higher layer, because phone speakers do not play deep tones.

The start screen has a **Sound** switch and, on phones that can vibrate, a **Vibrate** switch. Both are saved.

### Music

Four original songs play in a loop (`audio/MusicScore.ts` holds them as notes; `audio/Music.ts` plays them with oscillators and filtered noise, also without audio files). Each tap on the **Music** switch goes to the next one: **Arcade** (the default, fast and tense), **Bouncy** (happy), **Space** (calm), **Lo-fi** (relaxed and swung), then **Off**. The choice is saved.

- A song has 8 bars and plays 4 times as one loop of about a minute: a calm intro, then drums, then the melody, then a fuller beat.
- The music is a little quieter behind the start and death screens, and quieter and muffled in the pause menu.
- It plays only when Sound is on. Browsers start audio only after the first tap or key press. On an iPhone, the silent switch also mutes the game.

## Performance

Measured with `npm run bench` (Node 26 on the development PC, simulation only, no rendering):

| Scene | Average | p95 |
| --- | --- | --- |
| Default arena: 16 bots, about 1,500–3,400 bodies | 0.4 ms per tick | 0.9 ms |
| Stress: 100 bots, about 11,000 bodies | 7.5 ms per tick | 9.9 ms |

These numbers are from the version before the shatter rule. On the same PC under the same load, the stress scene of the shatter version ran at 26.7 ms per tick against 26.3 ms for the earlier version, so the rule costs about 1–2%. The absolute numbers depend a lot on the load of the PC (that comparison ran with a busy virus scanner).

The budget at 30 Hz is 33 ms. In a desktop browser the default arena renders with about 2–4 ms per frame (development server). A phone is slower: measure on the device with `?debug` and the stress options above. The phone numbers are not measured yet.

**Flame trails are meshes.** Before, each trail segment of each of the 4 flame layers was its own stroke with round caps: a round cap of a wide stroke has hundreds of triangles, and with many blazing bots and the 4 s trail the renderer built about 12,600 strokes per second. In a desktop browser that cost 40-60 ms per frame and about 800 MB of garbage per second (the main cause of hot phones). Now each layer of all trails is one ribbon mesh (`FlameTrails.ts`, `TrailMesh`): two vertices per trail point, reused buffers, the fade from a small alpha texture. Same scene: about 3-9 ms per frame and about 75 MB of garbage per second (most of it from the Graphics shapes of the bodies).

To keep phones cool, the game draws at most 60 frames per second while playing (a 120 Hz screen would draw twice as many) and 30 behind the start and death screens (`GameLoop.maxFps`), and a touch device draws at 2x its CSS pixels at most (`?dpr=` overrides it).

What keeps it fast: uniform-grid spatial hash rebuilt with a counting sort, gravity found per source range, light sources gathered per player, ParticleContainers for the neutral objects and the floor specks with view culling, one Graphics object for all bodies, rings and effects, body outlines as plain polygons (not adaptive curves), fewer details for small bodies, reused buffers. With the goo look, a desktop browser still renders the default arena at 120 fps (about 2–6 ms per frame on the development server).

## PWA, HTTPS and iPhone

The build is a static site with relative paths: any HTTPS static host works (Cloudflare Pages, Netlify, Vercel, GitHub Pages, or your own server).

This repository deploys itself: `.github/workflows/deploy.yml` runs the tests and the build on every push and pull request, and publishes `dist/` to GitHub Pages from `main` (repository settings: Pages source = GitHub Actions), with the live update of the iOS app in `dist/app/` (see "Native apps"). For another host:

1. `npm run build`
2. Upload the contents of `dist/` to the host, or connect the repository with build command `npm run build` and output folder `dist`.
3. Open the HTTPS address. Service workers only run on HTTPS (or `localhost`), so the offline mode and installation need HTTPS.

On iPhone (Safari): open the HTTPS address, tap **Share → Add to Home Screen**, then start Massquishy from the home screen. It opens without browser bars, and it plays offline after the first visit. iOS does not lock the orientation for web apps, so the game shows a rotate message in portrait.

For a quick test on a phone on the same Wi-Fi, `npm run dev` prints a LAN address. Over plain HTTP the game works, but the service worker and installation do not.

## Native apps (App Store and Google Play)

[Capacitor](https://capacitorjs.com/) 9 puts the web build (`dist/`) into an iOS app (`ios/`) and an Android app (`android/`). The game code is the same; `src/core/Platform.ts` tells the native apps apart. App ID (bundle ID): `com.ibrahimkalyoncu.massquishy`, set in `capacitor.config.ts`.

In the native apps:

- The screen stays in landscape and full screen (no status bar; on Android the system bars come back with a swipe from the edge; on iPhone an edge swipe needs a second swipe).
- Vibration uses the haptic engine (`audio/Haptics.ts`), so it works on iPhone too.
- There is no service worker and no "Add to Home Screen" tip. Online play uses the same server.
- iOS is iPhone only for now (`TARGETED_DEVICE_FAMILY` 1): iPad support can come later, but Apple does not allow removing it after a release. iOS 16 or later.

After a change to the web part, run `npm run native:sync` before a local native build. Codemagic runs it itself. `npm run icons` writes the native icons and launch images.

**Live updates (iOS).** The app carries its own copy of the web part (it plays offline and is what App Review sees), and a push to main also updates the app players, without a new App Store build:

- Each deploy (`.github/workflows/deploy.yml`) builds the web part, copies it into the iOS project exactly as the app carries it (`npx cap copy ios`), and `scripts/live-update-bundle.mjs` zips it. GitHub Pages then serves the zip and a manifest next to it: https://ibrahimkalyoncu.github.io/massquishy/app/manifest.json, for example `{ "version": "20261211153012-abc1234", "url": "bundle-20261211153012-abc1234.zip", "minNative": 1, "sha256": "…" }`. The version is the UTC time of the commit and its short hash (`vite.config.ts`, also in `version.json` of each build), so a newer commit has a higher version. `minNative` is the native level that the bundle needs. `sha256` lets the app check the download.
- The app (`core/LiveUpdate.ts`, with the open-source plugin `@capgo/capacitor-updater` in manual mode) reads the manifest with a plain GET: no personal data, no device ID. Nothing goes to Capgo's cloud: in `capacitor.config.ts` the update, channel and statistics addresses are empty and the automatic updates are off. It downloads a bundle only when the version is newer than its own and `minNative` is not above its native level.
- **When it checks:** at a cold start, before the start screen (the manifest gets 5 s); at the natural breaks (the death screen, the end of a match), at most every 5 minutes; when the app comes back after 30 minutes or more in the background; and when the server closes the connection for an old `PROTOCOL_VERSION`.
- **When it switches:** at a cold start the app shows "Updating…" and switches when the download takes 10 s or less; else the game starts with the current bundle and the download goes on. A bundle downloaded while the app runs loads at the next safe moment: the player taps Play, Play again or Menu, leaves a game from the pause menu, or ends the tutorial ("Updating…", then the start screen of the new bundle), or the app goes to the background on the start or death screen. Never during a life, the tutorial, or while the player types. For a server with a newer protocol the app switches at once if a compatible bundle exists; only when none exists it says "update the app" and plays solo.
- **Rollback:** a new bundle must start the game within 10 s (`notifyAppReady` in `main.ts`), else the plugin goes back to the bundle before it. The app then never downloads that version again (`massball.liveUpdate.failed`); the next newer version comes through. After an App Store update the app starts on the bundle inside the new build and goes on from there.
- Only the iOS app uses it. The web version and the PWA update through their service worker. The Android app can use the same code later (the code checks for iOS today).

**What still needs a new App Store build.** Every change of native code: a new or updated Capacitor plugin, `Info.plist` or other settings in `ios/`, icons and launch images, the Capacitor version. Then:

1. Raise `NATIVE_LEVEL` in `capacitor.config.ts` by 1 (for example 1 → 2) in the same commit as the native change. From this commit on, the manifest says `"minNative": 2`: older apps do not get these bundles (they could not run them) and keep their last compatible bundle.
2. Increase `MARKETING_VERSION` in `ios/App/App.xcodeproj` (for example 1.0 → 1.1) and push.
3. Start the Codemagic build (see below). The build goes to TestFlight.
4. App Store Connect > the app > + (next to "iOS App") > the new version: add the build, write "What's New", then Add for Review and Submit. App Review usually takes 1-2 days.
5. When Apple releases the version, older apps show the update screen (below).

Raise `NATIVE_LEVEL` only for native changes: each raise stops the live updates of all older apps until they update from the App Store. Changes in `src/`, `public/`, `index.html` and the CSS need no raise. A new `PROTOCOL_VERSION` reaches the iOS app through a live update too.

**Forced update (iOS).** When the app starts and each time it comes back to the front, `core/AppUpdate.ts` asks the App Store (iTunes lookup, no key) for the version of the live release. When that version is newer than the installed one, a screen covers the game and its button opens the App Store page (`ui/UpdateScreen.ts`). Builds in App Review and TestFlight are never older than the live release, so they are not stopped. Without network or an answer from Apple, the game runs. `?updatescreen` shows the screen in a browser (look test).

Server changes (`npm run server:deploy`) reach all players at once.

### iOS builds (Codemagic, no Mac needed)

`codemagic.yaml` builds the app on a Codemagic Mac, signs it and sends it to TestFlight. A push to main does not start it (the Mac minutes are limited): start it in Codemagic (Start new build > "iOS to TestFlight") or push a tag such as `v1.0.1`. The build number is the last TestFlight build + 1; the version (1.0) is `MARKETING_VERSION` in `ios/App/App.xcodeproj`.

One-time setup (done on 2026-12-09; the App Store Connect API key and the distribution certificate already existed for another app of the account and are shared: Codemagic key `petim_app_store_connect`, profile `massquishy_appstore_profile`):

1. **Apple Developer** > Certificates, IDs & Profiles > Identifiers > + > App IDs > App: explicit bundle ID `com.ibrahimkalyoncu.massquishy`, description "Massquishy". No capabilities are needed.
2. **App Store Connect** > Apps > + > New App: iOS, name "Massquishy", bundle ID from step 1, SKU `massquishy`. Then App Information > copy the **Apple ID** (a number) into `APP_STORE_APPLE_ID` in `codemagic.yaml`.
3. **App Store Connect** > Users and Access > Integrations > App Store Connect API > Team Keys > +: name "Codemagic", access "App Manager". Download the `.p8` file (only once possible) and note the Issuer ID and the Key ID.
4. **Codemagic** > Team settings > Team integrations > Developer Portal > Manage keys: add the key with the name in `codemagic.yaml` (`integrations.app_store_connect`), the Issuer ID, the Key ID and the `.p8` file.
5. **Codemagic** > Team settings > codemagic.yaml settings > Code signing identities > iOS certificates: generate an Apple Distribution certificate with the key from step 4 (keep the password it shows).
6. **Apple Developer** > Profiles > +: App Store Connect (distribution) profile for the bundle ID and the certificate from step 5. Then in Codemagic > Code signing identities > iOS provisioning profiles: fetch it.
7. **Codemagic** > Add application > GitHub > `ibrahimkalyoncu/massquishy`, configured with `codemagic.yaml`.
8. **Codemagic** > the app > Webhooks > Update webhook. Without the repository webhook, a `v*` tag does not start a build.

On the free plan a build can wait some time for a Mac (status "waiting") before it starts.

The store page needs a privacy policy URL: https://ibrahimkalyoncu.github.io/massquishy/privacy.html (`public/privacy.html`). For the leaderboards the server saves the points of online lives with the player name and a random key of the device (`massball.playerKey`); no account, no personal data. App Store "App Privacy": check "Identifiers > User ID" (the player name, a screen name shown on the leaderboards, and the random key) and "User Content > Gameplay Content" (the points); purpose App Functionality only, not linked to the user's identity, no tracking.

The App Store page texts (English, Turkish, Spanish for Mexico and for Spain) and the screenshots are in App Store Connect. The screenshots are 2622 x 1206 px (iPhone 6.3", landscape), taken from the live game in a 956 x 440 px touch browser window at device pixel ratio 3 with `?debug&dpr=3` (2868 x 1320 px) and then scaled down. App Store Connect uses them for all iPhone sizes and languages.

### Android

The Android project is ready (landscape, full screen, icons, launch images) but not built or tested yet. A local build needs Android Studio (Capacitor 9: Android Studio 2026.1.4 or later, minSdk 26). A Codemagic Android workflow and the Google Play upload come with a Play Console account. New personal Play Console accounts must run a closed test with at least 12 testers for 14 days before the first release.

## Multiplayer

The start screen has an **Online / Solo** switch (saved; online is the default when a server is set). Online, everybody plays in one arena on the server, with bots: 16 bots minus one per human, so from 16 humans on there are no bots. When a human joins, one bot leaves at once: a dead bot that waits for its respawn, else the live bot at the bottom of the ranking (the fewest points; on equal points the lighter one). A human on the death screen still counts, so a death and a new game do not add or remove bots. When a human leaves, a new bot comes (`RoomOptions.minBots`, default 0, sets a lower limit). If the server does not answer, Play starts solo and says so. Online, the room decides the compression levels (its server config). "Menu" on the death screen leaves the room.

How it works:

- **Server.** A Cloudflare Worker (`server/index.ts`) sends `/room/main` WebSockets to one Durable Object, `GameRoom`. It runs `networking/Room`: the same `World` and bots as solo play, at 30 Hz with `setInterval`, only while at least one client is connected. `/status` returns the number of humans for the start screen. A new arena starts when Cloudflare evicts the idle object.
- **Client.** `OnlineSession` sends a hello (protocol version, screen aspect), a join with the name, and the input: when it changes (at most every 60 ms) and at least every 250 ms. The server stops a player after 0.6 s without input (hidden tab, lost connection).
- **Snapshots.** 15 per second, binary. Every player (34 bytes) and stone item each time; neutral objects only near the client (its view at the zoom-out of spectating, plus a margin) and only as a delta: new or changed objects (28 bytes), moves of 0.2 units or more (8 bytes, positions in steps of arena size / 65535), removals, and absorbed objects (9 bytes; the client builds the absorb event from its copy). Other events go as JSON with their tick, only to the clients near them; the events of a fireball go to every client whose view its blast can reach. A new event type needs no new protocol version: old clients skip the types they do not know. Six clients in the default arena: about 0.6 ms of server CPU per tick and 26 KB/s per client.
- **Drawing.** `RemoteWorld` keeps a `World` copy that the renderer and the HUD read as in solo play. It draws 4 ticks (133 ms) behind the newest snapshot and interpolates between the last two, so a late packet does not stop the motion. Events, new droplets, removals and the death wait for their tick, so an absorption shows when the bodies meet on screen.
- **Tests.** `tests/network.test.ts` runs a `Room` with fake connections and checks that the client copy stays equal to the server arena (players, neutral objects in the interest area, positions), the death message (with the life stats for the score), input, the input timeout and the bot count.

Local test: `npm run server:dev`, then `npm run dev` and open `http://localhost:5173/?server=http://localhost:8787` (two tabs or two devices; on a phone use the LAN address of the PC).

The server runs at https://massquishy.halil-i-kalyoncu.workers.dev (`DEFAULT_SERVER` in `src/networking/ServerAddress.ts`). It is not deployed by the GitHub workflow: after a change in `server/` or in the simulation, run `npx wrangler login` (once) and `npm run server:deploy`. A change to the messages needs a new `PROTOCOL_VERSION`: old clients then get "A new version is out: reload the page", and the iOS app switches to the new bundle (live update). Push first and deploy the server after the GitHub Pages deploy is done: else the iOS app finds no new bundle yet and says "update the app".

Next steps: prediction for the local player (it moves about 130 ms plus the network delay after the input today), more rooms when one gets full, and a smaller encoding if the data use is too high on mobile.

## Known limitations

- Not tested on a physical iPhone. Touch controls, safe areas and frame rate on iOS still need a device test.
- Online play has no prediction yet: your own body reacts after about 130 ms plus the network delay.
- All balance values are first guesses. `npm run tune` and the bots help, but play testing decides.
- High compression levels (6–7) are possible but rare in an offline arena with 16 bots, because decay and the food supply limit growth.
- The jelly shape is cosmetic; collisions use circles.
