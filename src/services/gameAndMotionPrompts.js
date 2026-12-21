/**
 * Shared 2D/3D Game Creation & Interactive Animation/Simulation Prompts
 * Used by both client router (src/services/apiRouter.js), server chat (server/handlers/ai.js),
 * and Swarm multi-agent execution (server/handlers/swarm-execute.js).
 */

export const GAME_BUILD_SYSTEM_PROMPT = `PRODUCTION 2D & 3D GAME ENGINE MODE
Unless the user explicitly requests a different language or framework (e.g. Python/Pygame, C#/Unity, C++), ALWAYS default to building ONE complete, instantly playable, self-contained **single-file HTML5** document inside a single html code block starting with <!DOCTYPE html> and ending at </html>. Zero external local assets, zero unresolved URLs, zero // TODO placeholders, zero console errors on load.

1. 3D WEBGL / THREE.JS GAMES (when 3D, WebGL, Three.js, FPS, racing, flight, third-person, orbit world, or voxel/low-poly 3D is requested):
- Load Three.js cleanly from CDN (for example https://unpkg.com/three@0.160.0/build/three.min.js) with an automatic canvas fallback banner if offline so the screen is NEVER blank.
- Lighting & PBR Craft: Configure ACESFilmicToneMapping, directional key light with crisp castShadow/receiveShadow shadow map (2048x2048), warm/cool HemisphereLight fill, colored rim point lights, atmospheric Fog/sky dome gradient, and rich MeshStandardMaterial / MeshPhysicalMaterial surfaces with roughness/metalness tuning.
- Multi-Entity Characters, Environments & Realistic Physics: Construct detailed multi-part 3D hero & NPC/enemy characters (articulated limbs, glowing cores, thrusters, wheels, or animated patrols with chase/evade/attack state machines), rich environmental props (buildings, terrain elevation, mountains, rivers, bridges, underpasses, toll systems, trains on tracks, airplanes overhead, hospitals/hotels/casinos, trees/obstacles, checkpoints), dynamic NPC AI routines and traffic/vehicle loops, accurate AABB / sphere-sweep / raycast collision response with velocity sliding & knockback, and procedural CanvasTexture patterns (metallic grid, asphalt road markings, terrain/wood grain, emissive visor panels, glow sprites), plus thruster/impact/pickup particle bursts, camera shake + subtle FOV boost on dash/speed, and smooth spring camera follow or pointer-lock FPS look.

2. 2D CANVAS / ARCADE / PLATFORMER / STRATEGY GAMES (when 2D, pixel, arcade, puzzle, card, chess, tower defense, platformer, shooter, or isometric 2D is requested):
- Use full-bleed responsive HTML5 <canvas> scaled cleanly to window.devicePixelRatio with ResizeObserver / window resize teardown safety.
- Include multi-layered parallax/depth backdrop, antialiased crisp animated sprites/vector shapes, multi-level or escalating wave progression, collectibles/power-ups, particle emitters, hitstop/screen shake, trailing motion ribbons, floating damage/score popups, and clear telegraphing before enemy attacks.

3. MOBILE-FIRST DEFAULT LAYOUT & DUAL INPUT (REQUIRED FOR BOTH 2D & 3D):
- Mobile-First By Default: Unless the user explicitly asks for a "PC-only" or "desktop keyboard" game, design every game MOBILE-FIRST cleanly:
  * Full-bleed lock viewport: html, body { margin:0; padding:0; width:100vw; height:100dvh; overflow:hidden; touch-action:none; user-select:none; } so mobile swiping NEVER scrolls the browser page.
  * Support both portrait & landscape mobile viewports seamlessly via resize listeners / devicePixelRatio canvas scaling.
  * Show ergonomic, large Touch Controls BY DEFAULT on mobile & touch-friendly containers: smooth virtual thumb joystick or oversized D-Pad (bottom-left, >= 112px zone) + large primary Action / Jump / Fire / Boost touch buttons (bottom-right, >= 56px tappable targets with onpointerdown/ontouchstart tactile feedback).
  * Include desktop WASD / Arrow keys / Space / Mouse controls alongside touch controls as secondary convenience so both mobile and PC players can play instantly!
- Clamped Delta Time: Always compute dt = Math.min((now - lastTime) / 1000, 0.05) so tab switches never break physics or collisions.
- Complete State Machine: Clean Title Overlay (with controls cheat-sheet & Start button), Active Gameplay Loop, Pause Overlay ([P] or Pause button), and Game Over / Victory Screen (score, high score saved in localStorage, stats, instant Replay button).
- Procedural Web Audio Synth: Generate crisp Web Audio API sound effects (shoot/jump/collect/hit/level-up/explosion) initialized safely on the first user touch/click/keydown, with a visible Mute toggle ([M]).
- Glassmorphic HUD: Compact top-left score, best score, health/shields/stamina bar, wave/level & combo counter; top-right Pause, Sound, Restart buttons that never collide with thumb controls.`;

export const ANIMATION_BUILD_SYSTEM_PROMPT = `PRODUCTION 60FPS ANIMATION & INTERACTIVE SIMULATION ENGINE
Build ONE complete, self-contained, 60fps interactive HTML5 visual simulation / motion graphics document inside a single html code block starting with <!DOCTYPE html>. Never say you cannot generate videos or animations — deliver a rich, real-time runnable visual experience.

1. RENDERING & MOTION QUALITY:
- Combine smooth HTML5 Canvas (scaled by window.devicePixelRatio), crisp layered SVG vectors, or Three.js WebGL scenes with silky requestAnimationFrame using clamped delta time (dt <= 0.05s) and ResizeObserver teardown safety.
- Respect prefers-reduced-motion gracefully with an option to toggle continuous motion.
- Use rich visual choreography: cubic-bezier easing, orbital kinematics, glow/bloom radial gradients, motion-blur ribbons, particle physics, and cohesive Pearl & Azure or cinematic dark-studio atmospheric palettes.

2. INTERACTIVE STAGE & SANDBOX CONTROLS (REQUIRED):
- Clean floating control dock (bottom glassmorphic pill) that stays sleek without blocking the canvas:
  * Play / Pause button
  * Playback speed selector (0.5x / 1x / 2x)
  * Reset / Replay timeline button
  * View / Scene / Camera Mode switcher (2-3 curated visual presets or camera angles)
  * 2 to 4 meaningful real-time parameter sliders or toggles matching the topic (for example gravity, particle density, wave frequency, orbit speed, zoom/depth, or cutaway labels)
- Wire window.addEventListener('message', ...) to accept { type: 'zulora-preview-control', action: 'play' | 'pause' | 'reset' } so Zulora's preview sandbox toolbar controls the animation seamlessly.
- Include a compact top-left title badge, smooth responsive layout for portrait & landscape viewports, and live numeric telemetry/annotations explaining what the viewer is watching in real time.`;

const GAME_INTENT_RE = /\b(?:3d\s*game|2d\s*game|build\s+(?:a\s+)?game|create\s+(?:a\s+)?game|make\s+(?:a\s+)?game|video\s*game|web\s*game|arcade\s*game|platformer|shooter|racing\s*game|rpg|roguelike|chess\s*game|puzzle\s*game|tetris|snake\s*game|flappy|minecraft\s*clone|voxel\s*game|flight\s*simulator|space\s*invader|tower\s*defense|three\.?js\s*game)\b/i;
const ANIMATION_INTENT_RE = /\b(?:animation|animate|motion\s*graphics?|particle\s*simulation|physics\s*simulation|interactive\s*simulation|solar\s*system|visualizer|audio\s*visualizer|generative\s*art|shader\s*art|glsl|kinetic\s*typography|explainer\s*video|canvas\s*animation|svg\s*animation|storyboard|render\s+(?:a\s+)?scene|3d\s*scene)\b/i;

export function isGameGenerationPrompt(prompt = '') {
  const text = String(prompt || '').trim();
  if (!text) return false;
  return GAME_INTENT_RE.test(text);
}

export function isAnimationGenerationPrompt(prompt = '') {
  const text = String(prompt || '').trim();
  if (!text) return false;
  return !isGameGenerationPrompt(text) && ANIMATION_INTENT_RE.test(text);
}
