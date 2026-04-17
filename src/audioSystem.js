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

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 1.0;
  masterGain.connect(audioCtx.destination);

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

  // ---------------- CADENCE VOICE (ROOM 1-2) ----------------
  function playVoiceCadence(text) {
    const now = audioCtx.currentTime;

    const words = text.split(' ');
    const chunks = [];
    const step = 0.07;

    for (let i = 0; i < words.length; i += 2) {
      chunks.push(words.slice(i, i + 2).join(' '));
    }

    chunks.forEach((chunk, i) => {
      const t = now + i * step;

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const filter = audioCtx.createBiquadFilter();

      const scale = [90, 110, 130, 160, 200]; // more Speak & Spell-ish

      osc.type = 'square';
      osc.frequency.setValueAtTime(
        scale[Math.floor(rand() * scale.length)],
        t
      );

      filter.type = 'bandpass';
      filter.frequency.value = 900;
      filter.Q.value = 10;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.08 * intensity, t + 0.02);
      gain.gain.linearRampToValueAtTime(0.0001, t + 0.06);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);

      osc.start(t);
      osc.stop(t + step);
    });
  }

  // ---------------- SPEECH (ROOM 3+) ----------------
  let speechQueue = [];
  let isSpeaking = false;

  function enqueueSpeech(text) {
    if (currentRoom < 3) return; // HARD GATE

    speechQueue.push(text);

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

    const text = speechQueue.shift();
    const voice = pickVoice();

    if (!voice) {
      setTimeout(speakNext, 400);
      return;
    }

    isSpeaking = true;

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.voice = voice;

    // 🎛️ KEY: “Speak & Spell” tuning
    utter.rate = 0.72 + Math.random() * 0.15;
    utter.pitch = 0.25 + Math.random() * 0.2;
    utter.volume = 0.9;

    utter.onend = () => {
      setTimeout(speakNext, 200 + Math.random() * 600);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------- MESSAGE ENTRY ----------------
  function playMessage(msg) {
    if (!msg?.user) return;

    // room 1–2 synthetic chatter
    if (currentRoom >= 1 && currentRoom < 3) {
      playVoiceCadence(msg.text);
    }

    // room 3+ speech synthesis
    if (currentRoom >= 3) {
      enqueueSpeech(msg.text);
    }

    const voice = getVoice(msg.user);
    const now = audioCtx.currentTime;

    voice.activity = Math.min(1, voice.activity + 0.3);

    voice.gain.gain.cancelScheduledValues(now);

    const volume = 0.1 + intensity * 0.25;
    const decay = 1.5 - intensity * 0.6;

    voice.gain.gain.setValueAtTime(voice.activity * volume, now);
    voice.gain.gain.exponentialRampToValueAtTime(0.001, now + decay);
  }

  // ---------------- UPDATE ----------------
  function update(delta, camera) {
    updateRoomSmoothing();

    if (camera) {
      listener.positionX.value = camera.position.x;
      listener.positionY.value = camera.position.y;
      listener.positionZ.value = camera.position.z;
    }

    userVoices.forEach((voice) => {
      voice.activity *= 0.98;

      voice.position.x += Math.sin(Date.now() * 0.0005) * 0.002;
      voice.position.z += Math.cos(Date.now() * 0.0005) * 0.002;

      voice.panner.positionX.value = voice.position.x;
      voice.panner.positionZ.value = voice.position.z;
    });
  }

  return {
    resume,
    playMessage,
    update,
    setRoom,
  };
}