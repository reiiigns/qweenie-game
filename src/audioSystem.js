export function createAudioSystem(rand) {
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const listener = audioCtx.listener;

  // ---------------- STATE ----------------
  let currentRoom = 0;
  let targetIntensity = 0;
  let intensity = 0;

  function setRoom(room) {
    if (room === currentRoom) return;
    currentRoom = room;

    // map room → intensity target
    targetIntensity = Math.min(1, room / 5);

    console.log('Audio Room:', room);
  }

  function updateRoomSmoothing() {
    // smooth fade instead of snapping
    intensity += (targetIntensity - intensity) * 0.05;

    masterGain.gain.value = 0.8 + intensity * 0.9;
  }

  // ---------------- VOICES ----------------
  let availableVoices = [];

  function initVoices() {
    availableVoices = speechSynthesis.getVoices();

    if (!availableVoices.length) {
      speechSynthesis.onvoiceschanged = () => {
        availableVoices = speechSynthesis.getVoices();
        console.log('Voices loaded:', availableVoices.length);
      };
    }
  }

  initVoices();

  const userVoices = new Map();

  // ---- Master bus: gain → shaper (distortion) → destination ----
  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 1.0;

  const masterShaper = audioCtx.createWaveShaper();
  masterShaper.curve = identityCurve();
  masterShaper.oversample = '2x';

  masterGain.connect(masterShaper);
  masterShaper.connect(audioCtx.destination);

  function identityCurve() {
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = (i / 512) - 1;
    return curve;
  }

  function hardClipCurve(amount) {
    const k = 5 + amount * 40;
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 512) - 1;
      curve[i] = Math.tanh(x * k);
    }
    return curve;
  }

  // -1 (softer), 0 (neutral), 1 (distort)
  let distortTarget = 0;
  let distortAmt = 0;
  function setDistort(v) {
    distortTarget = v;
  }

  function applyDistort() {
    distortAmt += (distortTarget - distortAmt) * 0.05;
    if (distortAmt > 0.01) {
      masterShaper.curve = hardClipCurve(distortAmt);
      masterGain.gain.value = (0.8 + intensity * 0.9) * (1 + distortAmt * 0.6);
    } else if (distortAmt < -0.01) {
      masterShaper.curve = identityCurve();
      masterGain.gain.value = (0.8 + intensity * 0.9) * (1 + distortAmt * 0.6);
    } else {
      masterShaper.curve = identityCurve();
    }
  }

  // Seed user (the "chosen one") — gets richer synthesis and eventually dominates.
  let seedUserName = null;
  function setSeedUser(name) {
    seedUserName = name;
  }

  function getIntensity() {
    return intensity;
  }

  function resume() {
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  }

  // ---------------- VOICE CORE ----------------
  function createVoice(name) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const filter = audioCtx.createBiquadFilter();
    const panner = audioCtx.createPanner();

    const baseFreq = 120 + rand() * 500;

    const position = {
      x: (rand() - 0.5) * 4,
      y: 1.5,
      z: (rand() - 0.5) * 4,
    };

    panner.panningModel = 'HRTF';
    panner.distanceModel = 'exponential';
    panner.refDistance = 1;
    panner.maxDistance = 20;
    panner.rolloffFactor = 2;

    panner.positionX.value = position.x;
    panner.positionY.value = position.y;
    panner.positionZ.value = position.z;

    osc.type = ['sine', 'triangle', 'sawtooth'][Math.floor(rand() * 3)];
    osc.frequency.value = baseFreq;

    filter.type = 'lowpass';
    filter.frequency.value = 800 + rand() * 1200;

    gain.gain.value = 0;

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(masterGain);

    osc.start();

    return {
      osc,
      gain,
      filter,
      panner,
      baseFreq,
      activity: 0,
      position,
    };
  }

  function getVoice(name) {
    if (!userVoices.has(name)) {
      userVoices.set(name, createVoice(name));
    }
    return userVoices.get(name);
  }

  // ---------------- CADENCE VOICE (room-aware) ----------------
  function playVoiceCadence(text, opts = {}) {
    const isSeed = !!opts.isSeed;
    const unified = !!opts.unified;

    const now = audioCtx.currentTime;

    const words = text.split(' ');
    const chunks = [];
    const step = 0.07;

    for (let i = 0; i < words.length; i += 2) {
      chunks.push(words.slice(i, i + 2).join(' '));
    }

    // Build a pitch scale — seed user sits slightly higher (streamer bias)
    const baseScale = [90, 110, 130, 160, 200];
    const seedScale = [160, 190, 220, 260, 300];
    const scale = isSeed ? seedScale : baseScale;

    // Room-based complexity
    const room = currentRoom;
    const stackCount = room >= 4 ? 3 : room >= 3 ? 2 : 1;
    const useBandpassSweep = room >= 3;
    const insideHead = room >= 5 || unified;

    const baseVolume = isSeed ? 0.11 : 0.08;

    chunks.forEach((chunk, i) => {
      const t = now + i * step;
      const pitch = scale[Math.floor(rand() * scale.length)];

      const gain = audioCtx.createGain();
      const filter = audioCtx.createBiquadFilter();

      filter.type = 'bandpass';
      // Sweep filter center for formant-like feel in room 3+
      if (useBandpassSweep) {
        filter.frequency.setValueAtTime(700 + rand() * 400, t);
        filter.frequency.linearRampToValueAtTime(1200 + rand() * 600, t + step);
        filter.Q.value = 8;
      } else {
        filter.frequency.value = 900;
        filter.Q.value = 10;
      }

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(baseVolume * (0.5 + intensity), t + 0.02);
      gain.gain.linearRampToValueAtTime(0.0001, t + 0.06);

      filter.connect(gain);

      // Panner routing — unified/room-5 bypasses panner for "inside head"
      if (insideHead) {
        gain.connect(masterGain);
      } else {
        const pan = audioCtx.createStereoPanner();
        pan.pan.value = (rand() - 0.5) * 1.6;
        gain.connect(pan);
        pan.connect(masterGain);
      }

      // Stack oscillators (room 3+ → 2, room 4+ → 3)
      for (let s = 0; s < stackCount; s++) {
        const osc = audioCtx.createOscillator();
        osc.type = isSeed ? 'sawtooth' : 'square';
        // Slight detune per voice in the stack
        const detune = s === 0 ? 0 : (rand() - 0.5) * 30;
        osc.frequency.setValueAtTime(pitch, t);
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(t);
        osc.stop(t + step);
        osc.onended = () => { try { osc.disconnect(); } catch (e) {} };
      }
    });
  }

  // ---------------- SPEECH (ROOM 3+) ----------------
  let speechQueue = [];
  let isSpeaking = false;

  function enqueueSpeech(text, opts = {}) {
    if (currentRoom < 4) return; // HARD GATE — speech only appears in rooms 4-5

    // Room 4: throttle to avoid speech-storm
    if (currentRoom === 4 && !opts.isSeed && speechQueue.length > 2) return;

    speechQueue.push({ text, isSeed: !!opts.isSeed });

    if (!isSpeaking) speakNext();
  }

  function pickVoice() {
    const voices = speechSynthesis.getVoices();

    const filtered = voices
      .filter(v => v.lang.includes('en'))
      .sort((a, b) => {
        const score = v =>
          (v.name.toLowerCase().includes('microsoft') ? 2 : 0) +
          (v.name.toLowerCase().includes('google') ? 1 : 0) +
          (v.localService ? 1 : 0);

        return score(b) - score(a);
      });

    return filtered[0] || voices[0];
  }

  function speakNext() {
    if (!speechQueue.length) {
      isSpeaking = false;
      return;
    }

    const item = speechQueue.shift();
    const text = item.text;
    const isSeed = item.isSeed;
    const voice = pickVoice();

    if (!voice) {
      setTimeout(speakNext, 400);
      return;
    }

    isSpeaking = true;

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.voice = voice;

    // Seed user: higher pitch + faster rate (streamer bias)
    // Others: warped, slower, lower pitch (other voices wearing the skin)
    utter.rate = isSeed ? 1.0 + Math.random() * 0.1 : 0.72 + Math.random() * 0.15;
    utter.pitch = isSeed ? 1.0 + Math.random() * 0.4 : 0.25 + Math.random() * 0.2;
    utter.volume = isSeed ? 1.0 : 0.75;

    utter.onend = () => {
      setTimeout(speakNext, 200 + Math.random() * 600);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------- MESSAGE ENTRY ----------------
  function playMessage(msg) {
    if (!msg?.text) return;
    const isSeed = !!msg.isSeed || msg.user === seedUserName;
    const unified = !!msg.unified;

    // Room 1–4: cadence synthesis (gets richer per room)
    if (currentRoom >= 1 && currentRoom < 5) {
      playVoiceCadence(msg.text, { isSeed, unified });
    }

    // Room 4+: additionally route through speech synth for the "almost-human" layer
    if (currentRoom >= 4) {
      enqueueSpeech(msg.text, { isSeed });
    }

    // Room 5: seed user dominates — boost cadence call with seed styling too
    if (currentRoom >= 5) {
      playVoiceCadence(msg.text, { isSeed: true, unified: true });
    }

    // Per-user sustained oscillator: skip for unified (no identity) messages
    if (!unified && msg.user) {
      const voice = getVoice(msg.user);
      const now = audioCtx.currentTime;

      voice.activity = Math.min(1, voice.activity + 0.3);
      voice.gain.gain.cancelScheduledValues(now);

      const volume = 0.1 + intensity * 0.25;
      const decay = 1.5 - intensity * 0.6;

      voice.gain.gain.setValueAtTime(voice.activity * volume * (isSeed ? 1.4 : 1), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.001, now + decay);

      // Seed user voice stays centered (ignores panning) from room 3 on — the "one voice that stays in the middle"
      if (isSeed && currentRoom >= 3) {
        voice.panner.positionX.value = 0;
        voice.panner.positionZ.value = -1;
      }
    }
  }

  // ---------------- UPDATE ----------------
  function update(delta, camera) {
    updateRoomSmoothing();
    applyDistort();

    if (camera) {
      listener.positionX.value = camera.position.x;
      listener.positionY.value = camera.position.y;
      listener.positionZ.value = camera.position.z;
    }

    userVoices.forEach((voice, name) => {
      voice.activity *= 0.98;

      // Seed user: pinned center in rooms 3+ (don't drift)
      const pinned = (name === seedUserName) && currentRoom >= 3;
      if (!pinned) {
        voice.position.x += Math.sin(Date.now() * 0.0005) * 0.002;
        voice.position.z += Math.cos(Date.now() * 0.0005) * 0.002;
        voice.panner.positionX.value = voice.position.x;
        voice.panner.positionZ.value = voice.position.z;
      }
    });
  }

  return {
    resume,
    playMessage,
    update,
    setRoom,
    setSeedUser,
    setDistort,
    getIntensity,
  };
}