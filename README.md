# qweenie-game

Qweenie Game - Project Summary
Based on my examination of the codebase, Qweenie is a first-person psychological horror game built with Three.js that features:

Core Concept
A surreal, narrative-driven experience where the player navigates through 5 interconnected rooms arranged in a ring layout. Each room represents a progressively more disturbing psychological state, with the environment, audio, and chat systems reacting to the player's behavior and progression.

Key Systems
1. Environment & Navigation
Room Layout: 5 rooms arranged in a circle, each rotated to face inward toward a central point
Curved Corridors: Bezier curve-based corridors connect rooms with smooth transitions
Collision System: Complex collision detection using transformed AABBs and tube colliders for corridors
Player Movement: WASD controls with mouse look, featuring movement-based progression tracking
2. Psychological Progression
As the player moves through rooms (1-5), the experience becomes increasingly unsettling:

Room 1: Baseline - normal chat, silent seed user
Room 2: Awareness - chat reacts to idle player, seed user appears more
Room 3: Identity bleed - others copy seed user's phrases, glitches appear
Room 4: Collapse - unified voice, fading individuality, inward pull toward center
Room 5: Identity collapse - direct address, "don't move" challenges, identity reveal
3. Audio System
Procedurally generated audio that evolves with each room
Hum, tone, chatter, and TTS elements that increase in intensity
Distortion effects tied to the "don't move" challenge mechanic
Spatialized voices with special handling for the "seed user" (chosen streamer)
Chicago accent processing for TTS
4. Chat System
Procedural chat generation based on room progression
Emote parsing and unified message rendering
Screen-based chat display with fade effects
Awareness meter that affects chat frequency based on player stillness and screen-facing
5. Visual Effects
PSX-style post-processing for retro aesthetic
Screen glow effects that pulse with audio intensity
Wall images that increase in frequency and dread as progression continues
Hotdog silhouette GLB model in Room 5 as the final reveal
6. Technical Implementation
Uses Three.js for rendering
Custom collision system avoiding complex OBB math
Procedural audio generation with Web Audio API
Deterministic seeded random generation for reproducibility
Modular architecture with clear separation of concerns
Notable Features
"Seed user" system where one username becomes the focal point
"Don't move" challenge mechanic in Room 5 that tests player discipline
Audio-visual feedback loops that respond to player behavior
Psychological horror elements that build gradually through environmental storytelling
Deterministic progression based on initial seed time
The game creates an unsettling atmosphere through the gradual corruption of familiar chat room dynamics, using procedural generation to create a unique experience that follows a structured psychological arc.
