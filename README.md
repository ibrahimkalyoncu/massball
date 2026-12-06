# Massball (Alpha 01)

A mobile-first 2D arena game. Its core is gravity: every body pulls on every other body, players are liquid droplets, and mass compresses like a collapsing star. This version is fully playable offline against AI opponents. Real multiplayer is not built yet (see [Multiplayer plan](#multiplayer-plan)).

Stack: TypeScript (strict), PixiJS 8, Vite, Vitest, PWA (manifest and service worker).

**Play:** https://ibrahimkalyoncu.github.io/massball/ (phone in landscape, or desktop). Each push to `main` builds, tests and deploys to GitHub Pages.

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
| `npm run tune` | Prints the gravity tuning table (trap distances, pull strengths, radii). |
| `npm run icons` | Generates the PNG app icons in `public/icons/`. |

URL options for testing on a device: `?debug` (performance line), `?bots=99&world=10000&neutrals=3` (stress test), `?seed=42`, `?dpr=2` (limit the render resolution). Press the backquote key (`) to show or hide the debug line on desktop.

## Controls

| Action | Touch (landscape) | Desktop |
| --- | --- | --- |
| Move | Left thumb: floating 360° joystick | Mouse (move toward the pointer), WASD or arrow keys |
| Boost (hold) | Large right button | Space, Shift or left mouse button |
| Mass Cutter | Cut | Q |
| Repulsion | Push | E or right mouse button |
| Magnet | Magnet (number = stored magnets) | F |

Multi-touch works: you can steer, hold boost and tap an ability at the same time. Portrait mode on a phone shows a "rotate your device" message and pauses the simulation.

## How the game works

- **Mass.** Players start at 100 mass, which is also the minimum. There is no maximum. Mass sets gravity strength, speed and what you can absorb. Neutral objects have mass 1, 10, 50 and 200.
- **Gravity.** `F = G × (m1 × m2)^1.2 / (d² + softening²)`, with smooth fade-out at the edge of the source's range. Forces are summed as vectors for all pairs first, then everything moves together.
- **Gravity ring.** The thin ring around each player is its real interaction range (the same function the physics uses). It is purple while a magnet is active, red for players that can absorb you, and fades when it is far away or small.
- **Movement.** `speed = 240 × (100 / mass)^0.15`. Movement is a thrust force against drag, so you keep momentum.
- **Boost.** ×2.8 speed while held, burns 5% of your mass per second as droplets behind you, stops at 100 mass, no cooldown.
- **Absorption.** You absorb a body when your mass is at least 1.3× its mass and you overlap it. Mass, not radius, decides. The prey stretches into the absorber and the mass transfers exactly.
- **Compression.** At 400, 1,600, 6,400, … (×4 each time, no limit) you collapse: mass stays, radius drops, outgoing gravity becomes `1.25^level`, the color moves along the progression light blue → blue → green → yellow → orange → red → purple → dark.
- **Mass Cutter** (5 s cooldown): removes 9% of a larger player in range; the cut mass sprays toward you as droplets. The target is protected from further cuts for 2.5 s.
- **Repulsion** (7 s cooldown): pushes nearby bodies away (light bodies far, heavy bodies little, with recoil for you) and makes you unabsorbable for 1.5 s.
- **Magnet**: collect purple power-ups (up to 3), activate to double your outgoing gravity for 8 s.
- **Balance.** Large players decay slowly (0.3% per second of the mass above 500); the mass returns to the arena as droplets. New players spawn away from dangerous gravity fields with 3 s of protection.

## Design decisions to know

These are deliberate and configurable in `src/core/GameConfig.ts`:

- **Boost can always escape.** With the formula above, gravity grows much faster than thrust at high mass, so large players could trap others with no way out. The summed gravity on a player is limited to 70% of its boost thrust (`gravity.boostEscapeFraction`). Without boost you can still be trapped by a larger player.
- **Only a predator can trap you.** Bodies that cannot absorb you (similar players, neutral objects) can together pull you with at most 55% of your normal thrust (`gravity.nonPredatorPullFactor`). Without this, two 100-mass players stuck together forever.
- **Radius after compression.** The reference model used density ×4 per level, which puts every player back at the base radius at each level, so a 1.6M player looks like a new one. The default is ×2.5 (`compression.densityFactorPerLevel`): the radius still drops visibly at each collapse but grows slowly over the levels. Set it to 4 for the reference behavior.
- **Light neutral objects.** Objects under 50 mass pull players but not other neutral objects; that pull is below about 2 units/s² and cost most of the CPU in dense clusters (`gravity.neutralSourceMinMassForNeutrals`, 0 = all pairs). Heavy neutral objects collide with other neutral objects so food does not pile up inside them.
- **Own droplets.** For 6 s a boost droplet and the player that released it do not attract or absorb each other, so you cannot re-absorb your own trail. Mass Cutter droplets use 1.2 s, so the victim can race to take its mass back.

## Project structure

```
src/
  core/        GameConfig (all balance values), World (simulation + tick order), GameLoop (fixed 30 Hz + interpolation),
               Game (client wiring), Events, Random (seeded), UrlOptions
  physics/     GravitySystem, SpatialHash, CollisionSystem, Integrator, MassModel (shared formulas), Vector2
  entities/    Entity, Player, Particle (neutral objects), PowerUp
  systems/     Movement, Boost, Combat (cutter, repulsion, magnet), Absorption, Compression, Decay, Spawn
  ai/          BotController (bots and respawn)
  rendering/   Renderer, JellyRenderer (liquid bodies), GravityFieldRenderer (rings), GridRenderer (warped grid),
               NeutralRenderer (particles), Effects, Camera, Colors
  input/       PlayerCommand, TouchJoystick, MobileControls, KeyboardInput, InputManager
  networking/  GameProtocol (message shapes), NetworkClient (LocalTransport + WebSocket client)
  ui/          Hud, Screens
  pwa/         registerSW, sw.template.js
tests/         unit tests
bench/         benchmark and tuning scripts
```

The simulation (`core/World.ts`, `physics/`, `systems/`, `entities/`, `ai/`) has no DOM, PixiJS or timing code. Rendering only reads it.

### Tick order (`World.step`)

1. Capture the state (previous positions for interpolation), count down timers.
2. Build the spatial hash.
3. Compute and sum gravity for all pairs in range (force accumulators only).
4. Boost state, movement thrust, abilities.
5. Integrate acceleration, velocity and position for all bodies at once.
6. Rebuild the hash; soft collisions, then absorption (detected first, applied together, heaviest first).
7. Decay, compression, spawns; apply all additions and removals.

### Liquid bodies

Each player is drawn from 48 perimeter points (configurable, 32–64) with damped springs. The target shape comes from velocity (stretch and tail), acceleration (inertia lag), net gravity (tidal stretch toward the pull), contacts (flattening against touching bodies with area kept about constant), boost, absorption (stretch into the absorber) and compression (radius collapse with overshoot and a flash). It is visual only: the physics uses circles.

## Performance

Measured with `npm run bench` (Node 26 on the development PC, simulation only, no rendering):

| Scene | Average | p95 |
| --- | --- | --- |
| Default arena: 16 bots, about 1,500–3,400 bodies | 0.4 ms per tick | 0.9 ms |
| Stress: 100 bots, about 11,000 bodies | 7.5 ms per tick | 9.9 ms |

The budget at 30 Hz is 33 ms. In a desktop browser the default arena rendered at 120 fps with about 2 ms per frame. A phone is slower: measure on the device with `?debug` and the stress options above. The phone numbers are not measured yet.

What keeps it fast: uniform-grid spatial hash rebuilt with a counting sort, gravity found per source range, light sources gathered per player, a ParticleContainer for the neutral objects with view culling, one Graphics object for all bodies, rings and effects, reused buffers.

## PWA, HTTPS and iPhone

The build is a static site with relative paths: any HTTPS static host works (Cloudflare Pages, Netlify, Vercel, GitHub Pages, or your own server).

This repository deploys itself: `.github/workflows/deploy.yml` runs the tests and the build on every push and pull request, and publishes `dist/` to GitHub Pages from `main` (repository settings: Pages source = GitHub Actions). For another host:

1. `npm run build`
2. Upload the contents of `dist/` to the host, or connect the repository with build command `npm run build` and output folder `dist`.
3. Open the HTTPS address. Service workers only run on HTTPS (or `localhost`), so the offline mode and installation need HTTPS.

On iPhone (Safari): open the HTTPS address, tap **Share → Add to Home Screen**, then start Massball from the home screen. It opens without browser bars, and it plays offline after the first visit. iOS does not lock the orientation for web apps, so the game shows a rotate message in portrait.

For a quick test on a phone on the same Wi-Fi, `npm run dev` prints a LAN address. Over plain HTTP the game works, but the service worker and installation do not.

## Multiplayer plan

The code is ready for an authoritative server, but no server exists yet:

- `World` is deterministic for a seed and inputs, and it does not depend on the browser, so its rules can be ported to a .NET server (fixed 30 Hz loop, same order of phases).
- All control goes through `PlayerCommand`. Bots and humans use the same rules.
- `networking/GameProtocol.ts` defines join, input (with sequence numbers and button flags), snapshot, event and ping messages. `NetworkClient` is a WebSocket client for them; `LocalTransport` is the offline stand-in used today.

Next steps: a .NET WebSocket server that runs the simulation, interest management for snapshots, client-side interpolation of snapshots (the renderer already interpolates between ticks), and prediction for the local player.

## Known limitations

- Not tested on a physical iPhone. Touch controls, safe areas and frame rate on iOS still need a device test.
- No real multiplayer; the network client is not connected to anything.
- All balance values are first guesses. `npm run tune` and the bots help, but play testing decides.
- High compression levels (6–7) are possible but rare in an offline arena with 16 bots, because decay and the food supply limit growth.
- The jelly shape is cosmetic; collisions use circles.
