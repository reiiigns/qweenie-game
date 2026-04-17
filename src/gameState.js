// gameState.js

export function createGameState(rand, chatData) {
  const state = {
    room: 1,
    awareness: 0,
    startTime: performance.now(),

    seedUser: null,

    // player behavior tracking
    idleTime: 0,
    lastMoveTime: performance.now(),
    lookingAtScreen: true,

    // progression helpers
    roomStartTime: performance.now(),
    roomProgress: 0,
  };

  // 🎯 pick the "chosen one"
  const users = chatData.usernames || [];
  if (users.length > 0) {
    state.seedUser = users[Math.floor(rand() * users.length)];
  }

  // 🧠 UPDATE LOOP
  function update(time, player, camera) {
    const elapsed = (time - state.startTime) / 1000;

    // --- ROOM PROGRESSION (TIME-BASED FOR NOW) ---
    let newRoom = state.room;

    if (elapsed > 60) newRoom = 2;
    if (elapsed > 120) newRoom = 3;
    if (elapsed > 180) newRoom = 4;
    if (elapsed > 240) newRoom = 5;

    if (newRoom !== state.room) {
      state.room = newRoom;
      state.roomStartTime = time;
    }

    // --- ROOM PROGRESS (0 → 1 SMOOTH TRANSITION) ---
    const roomElapsed = (time - state.roomStartTime) / 1000;
    state.roomProgress = Math.min(1, roomElapsed / 10);

    // --- PLAYER AWARENESS TRACKING ---
    const now = performance.now();

    // idle tracking
    if (player?.isMoving) {
      state.lastMoveTime = now;
      state.idleTime = 0;
    } else {
      state.idleTime = (now - state.lastMoveTime) / 1000;
    }

    // looking at screen (very simple check)
    if (camera) {
      const forward = camera.getWorldDirection({ x: 0, y: 0, z: 0 });
      state.lookingAtScreen = forward.z < -0.5;
    }

    // awareness increases slowly
    state.awareness += 0.001;

    if (state.idleTime > 5) {
      state.awareness += 0.002;
    }

    if (!state.lookingAtScreen) {
      state.awareness += 0.0015;
    }

    // clamp
    state.awareness = Math.min(1, state.awareness);
  }

  return {
    state,
    update,
  };
}