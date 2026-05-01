import blackoutMusicUrl from './blackout.mp3';

export function createAudioSystem(rand) {
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const listener = audioCtx.listener;

  // ═══════════════════════════════════════════════════════════════════
  // TWEAK — AUDIO MIX (safe to adjust live for aesthetic tuning)
  // ═══════════════════════════════════════════════════════════════════

// Global output multiplier. The limiter below catches peaks; room curves keep
// perceived loudness close across the whole run.
const GLOBAL_VOLUME = 0.999398;

  // Master gain is `BASE_GAIN + intensity * INTENSITY_GAIN`, then * GLOBAL_VOLUME.
  // intensity ramps 0→1 across rooms 1→5. Lower INTENSITY_GAIN to tame late rooms.
  const BASE_GAIN = 0.08;
  const INTENSITY_GAIN = 0.06; // keep Room 5 from becoming a volume spike

  // Per-room mix curves — single source of truth for audio evolution.
  //   hum: continuous low drone volume (0 = off, 1 = dominant)
  //   tone: cadence-synth chat volume scalar (1 = full, 0 = silent)
  //   chatter: digital-click density (0 = off, 1 = constant)
  //   ttsChance: per-message probability TTS fires (0 = never, 1 = always)
  // Tweak these numbers freely to re-balance the arc.
  const ROOM_MIX = {
    0: { hum: 0.09, tone: 0.00, chatter: 0.00, ttsChance: 0.00 },
    1: { hum: 0.07, tone: 0.50, chatter: 0.121, ttsChance: 0.00 },
    2: { hum: 0.08, tone: 0.48, chatter: 0.143, ttsChance: 0.07 },
    3: { hum: 0.09, tone: 0.44, chatter: 0.176, ttsChance: 0.30 },
    4: { hum: 0.10, tone: 0.40, chatter: 0.209, ttsChance: 0.18 },
    5: { hum: 0.10, tone: 0.38, chatter: 0.231, ttsChance: 0.32 },
  };

  // Hum bus frequencies (Hz) — sine stack, summed then lowpass-filtered.
  // 58 = mains-hum root, 116 = 2nd harmonic, 87 = detuned shimmer for beat-freq motion.
  const HUM_FREQS = [58, 116, 87];
  const HUM_LOWPASS_HZ = 260;

  // Digital chatter burst range (Hz). Bursts are 40-60ms bandpassed noise-ish clicks.
  const CHATTER_FREQ_MIN = 1500;
  const CHATTER_FREQ_MAX = 4000;
  const CHATTER_BURSTS_PER_SEC_MAX = 12; // at chatter=1.0

  // TTS voice tuning — browser speechSynthesis (can't bitcrush; only rate/pitch).
  // Matches ~200Hz target pitch and ~105 WPM target rate
  // SEED is the "Deep Monster"
  const TTS_RATE_SEED   = [0.40, 0.60];  
  const TTS_PITCH_SEED  = [0.1, 0.5];    

  // OTHER is the "High-Pitched Glitch"
  const TTS_RATE_OTHER  = [0.35, 0.65];  // Even slower for 'other' voices
  const TTS_PITCH_OTHER = [1.6, 2.8];    // Slightly deeper variance 
  
  // Speaking Style.
  const CHICAGO_PHONETIC_MAP = {
  "chicago": "shuh-caw-go",
  "pop": "paap",
  "mom": "mahm",
  "hot": "haat",
  "dog": "dawg",
  "shop": "shahp",
  "cat": "ky-at",
  "that": "thet",
  "happened": "hy-append",
  "garage": "guh-rahzh",
  "pizza": "peet-suh"
};

function applyChicagoAccent(text) {
  let processedText = text.toLowerCase();
  for (const [word, phonetic] of Object.entries(CHICAGO_PHONETIC_MAP)) {
    // Use a regex with word boundaries to avoid replacing parts of larger words
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    processedText = processedText.replace(regex, phonetic);
  }
  return processedText;
}


  // ═══════════════════════════════════════════════════════════════════

// ---------------- STATE ----------------
let currentRoom = 0;
let targetIntensity = 0;
let intensity = 0;
// Mix values (set directly to room values, no smoothing)
const mix = { hum: 0, tone: 0, chatter: 0, ttsChance: 0 };
const levels = { master: 1, ambience: 1, sfx: 1, music: 1, tts: 1 };

function clampLevel(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 1;
    return Math.max(0, Math.min(1.5, n));
}

function getAudioLevels() {
    return { ...levels };
}

function setAudioLevels(next = {}) {
    for (const key of Object.keys(levels)) {
        if (Object.prototype.hasOwnProperty.call(next, key)) {
            levels[key] = clampLevel(next[key]);
        }
    }
    if (outputGain) outputGain.gain.value = levels.master;
    if (musicGain) musicGain.gain.value = levels.music;
    updateRoomSmoothing();
}

function setRoom(room) {
    if (room === currentRoom) return;
    currentRoom = room;
    targetIntensity = Math.min(1, room / 5);
}

function updateRoomSmoothing() {
    // Set intensity directly (no smoothing)
    intensity = targetIntensity;
    
    // Set mix values directly to current room's values (no smoothing)
    const target = ROOM_MIX[currentRoom] || ROOM_MIX[1];
    mix.hum = target.hum;
    mix.tone = target.tone;
    mix.chatter = target.chatter;
    mix.ttsChance = target.ttsChance;

    // Calculate and apply master gain
    masterGain.gain.value = (BASE_GAIN + intensity * INTENSITY_GAIN) * GLOBAL_VOLUME;

    if (humGain) humGain.gain.value = mix.hum * levels.ambience;
}

  // ---------------- VOICES ----------------
  let availableVoices = [];

  function initVoices() {
    availableVoices = speechSynthesis.getVoices();

    if (!availableVoices.length) {
      speechSynthesis.onvoiceschanged = () => {
        availableVoices = speechSynthesis.getVoices();
      };
    }
  }

  initVoices();

  const userVoices = new Map();

  // ---- Master bus: gain -> limiter -> destination ----
  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 1.0;

  const mixLimiter = audioCtx.createDynamicsCompressor();
  mixLimiter.threshold.value = -18;
  mixLimiter.knee.value = 8;
  mixLimiter.ratio.value = 12;
  mixLimiter.attack.value = 0.004;
  mixLimiter.release.value = 0.18;

  const outputGain = audioCtx.createGain();
  outputGain.gain.value = levels.master;

  masterGain.connect(mixLimiter);
  mixLimiter.connect(outputGain);
  outputGain.connect(audioCtx.destination);

  // ---------------- BLACKOUT MUSIC ----------------
  const BLACKOUT_MUSIC_VOLUME = 0.43;
  const BLACKOUT_MUSIC_FADE_IN = 4;
  const BLACKOUT_MUSIC_FADE_OUT = 7;
  const musicGain = audioCtx.createGain();
  musicGain.gain.value = levels.music;
  musicGain.connect(masterGain);
  let blackoutMusicBufferPromise = null;
  let blackoutMusicSource = null;
  let blackoutMusicEnvelope = null;

  function loadBlackoutMusic() {
    if (!blackoutMusicBufferPromise) {
      blackoutMusicBufferPromise = fetch(blackoutMusicUrl)
        .then((response) => {
          if (!response.ok) throw new Error(`blackout music failed to load: ${response.status}`);
          return response.arrayBuffer();
        })
        .then((buffer) => audioCtx.decodeAudioData(buffer));
    }
    return blackoutMusicBufferPromise;
  }

  function stopBlackoutMusic(fadeSeconds = 1.2) {
    if (!blackoutMusicSource || !blackoutMusicEnvelope) return;
    const now = audioCtx.currentTime;
    blackoutMusicEnvelope.gain.cancelScheduledValues(now);
    blackoutMusicEnvelope.gain.setValueAtTime(Math.max(0.0001, blackoutMusicEnvelope.gain.value), now);
    blackoutMusicEnvelope.gain.linearRampToValueAtTime(0.0001, now + fadeSeconds);
    try { blackoutMusicSource.stop(now + fadeSeconds + 0.05); } catch (_e) {}
  }

  async function playBlackoutMusic() {
    const buffer = await loadBlackoutMusic();
    await resume();

    stopBlackoutMusic(0.18);

    const now = audioCtx.currentTime;
    const source = audioCtx.createBufferSource();
    const envelope = audioCtx.createGain();
    const fadeOut = Math.min(BLACKOUT_MUSIC_FADE_OUT, Math.max(0.5, buffer.duration * 0.35));
    const fadeOutStart = now + Math.max(BLACKOUT_MUSIC_FADE_IN, buffer.duration - fadeOut);

    source.buffer = buffer;
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.linearRampToValueAtTime(BLACKOUT_MUSIC_VOLUME, now + BLACKOUT_MUSIC_FADE_IN);
    envelope.gain.setValueAtTime(BLACKOUT_MUSIC_VOLUME, fadeOutStart);
    envelope.gain.linearRampToValueAtTime(0.0001, now + buffer.duration);

    source.connect(envelope);
    envelope.connect(musicGain);
    source.start(now);
    source.stop(now + buffer.duration + 0.05);
    source.onended = () => {
      try { source.disconnect(); envelope.disconnect(); } catch (_e) {}
      if (blackoutMusicSource === source) {
        blackoutMusicSource = null;
        blackoutMusicEnvelope = null;
      }
    };

    blackoutMusicSource = source;
    blackoutMusicEnvelope = envelope;
  }

  // ---------------- HUM BUS ----------------
  // Continuous drone (3 sines + softened through lowpass), gain scaled by ROOM_MIX.hum.
  const humGain = audioCtx.createGain();
  humGain.gain.value = 0;
  const humLP = audioCtx.createBiquadFilter();
  humLP.type = 'lowpass';
  humLP.frequency.value = HUM_LOWPASS_HZ;
  humGain.connect(humLP);
  humLP.connect(masterGain);
  for (const freq of HUM_FREQS) {
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = audioCtx.createGain();
    // TWEAK — per-sine hum balance. Lower the fundamental to avoid a dominant bass note.
    g.gain.value = freq === HUM_FREQS[0] ? 0.1 : 0.5;
    osc.connect(g);
    g.connect(humGain);
    osc.start();
  }

  // ---------------- DIGITAL CHATTER ----------------
  // Short bandpassed bursts triggered on update(), density driven by ROOM_MIX.chatter.
  function fireChatterBurst() {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    osc.type = Math.random() < 0.5 ? 'square' : 'sawtooth';
    osc.frequency.value = CHATTER_FREQ_MIN + Math.random() * (CHATTER_FREQ_MAX - CHATTER_FREQ_MIN);
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = osc.frequency.value;
    bp.Q.value = 12;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.045 * mix.chatter * levels.ambience, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    const pan = audioCtx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 1.6;
    osc.connect(bp); bp.connect(g); g.connect(pan); pan.connect(masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
    osc.onended = () => { try { osc.disconnect(); bp.disconnect(); g.disconnect(); pan.disconnect(); } catch (e) {} };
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
      return audioCtx.resume();
    }
    return Promise.resolve();
  }

  // ---------------- UI / EVENT CUES ----------------
  function cueGain(volume = 1, bus = 'master') {
    const gain = audioCtx.createGain();
    gain.gain.value = volume * levels.sfx;
    gain.connect(bus === 'direct' ? mixLimiter : masterGain);
    return gain;
  }

  function playTone({ freq, toFreq = freq, type = 'sine', start = 0, duration = 0.08, volume = 0.08, attack = 0.006, release = 0.04, bus = 'master' }) {
    const now = audioCtx.currentTime + start;
    const osc = audioCtx.createOscillator();
    const gain = cueGain(1, bus);

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (toFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, toFreq), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration + release);

    osc.connect(gain);
    osc.start(now);
    osc.stop(now + duration + release + 0.02);
    osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (e) {} };
  }

  function playNoise({ start = 0, duration = 0.06, volume = 0.06, filterType = 'bandpass', frequency = 1400, q = 7, bus = 'master' }) {
    const now = audioCtx.currentTime + start;
    const bufferSize = Math.max(1, Math.floor(audioCtx.sampleRate * duration));
    const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }

    const source = audioCtx.createBufferSource();
    const filter = audioCtx.createBiquadFilter();
    const gain = cueGain(1, bus);

    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.buffer = buffer;
    source.connect(filter);
    filter.connect(gain);
    source.start(now);
    source.stop(now + duration + 0.02);
    source.onended = () => { try { source.disconnect(); filter.disconnect(); gain.disconnect(); } catch (e) {} };
  }

  function playCue(name, opts = {}) {
    const level = opts.volume ?? 1;

    switch (name) {
      case 'button':
        playTone({ freq: 740, toFreq: 980, type: 'triangle', duration: 0.045, volume: 0.035 * level });
        playNoise({ start: 0.01, duration: 0.025, volume: 0.018 * level, frequency: 2400, q: 12 });
        break;

      case 'start':
        playTone({ freq: 120, toFreq: 72, type: 'sine', duration: 0.22, volume: 0.06 * level, release: 0.12 });
        playTone({ freq: 360, toFreq: 240, type: 'triangle', start: 0.04, duration: 0.18, volume: 0.028 * level, release: 0.08 });
        break;

      case 'cameraPress':
        playNoise({ duration: 0.035, volume: 0.045 * level, frequency: 900, q: 9 });
        playTone({ freq: 190, toFreq: 130, type: 'square', duration: 0.045, volume: 0.022 * level });
        break;

      case 'cameraSuccess':
        playNoise({ duration: 0.08, volume: 0.161 * level, frequency: 2800, q: 4, bus: 'direct' });
        playTone({ freq: 1200, toFreq: 1850, type: 'triangle', start: 0.055, duration: 0.06, volume: 0.073 * level, bus: 'direct' });
        playNoise({ start: 0.095, duration: 0.035, volume: 0.053 * level, frequency: 4200, q: 11, bus: 'direct' });
        break;

      case 'cameraError':
        playTone({ freq: 120, toFreq: 86, type: 'sawtooth', duration: 0.16, volume: 0.05 * level, release: 0.08 });
        playNoise({ duration: 0.12, volume: 0.025 * level, filterType: 'lowpass', frequency: 380, q: 2 });
        break;

      case 'photoDelete':
        playTone({ freq: 980, toFreq: 360, type: 'square', duration: 0.055, volume: 0.032 * level });
        playNoise({ start: 0.025, duration: 0.035, volume: 0.025 * level, frequency: 3200, q: 10 });
        break;

      case 'doorOpen':
        playNoise({ duration: 0.12, volume: 0.055 * level, filterType: 'lowpass', frequency: 520, q: 2 });
        playTone({ freq: 94, toFreq: 180, type: 'sawtooth', start: 0.02, duration: 0.28, volume: 0.06 * level, release: 0.12 });
        playTone({ freq: 420, toFreq: 660, type: 'triangle', start: 0.18, duration: 0.12, volume: 0.028 * level, release: 0.08 });
        break;

      case 'blackout':
        playNoise({ duration: 0.28, volume: 0.09 * level, filterType: 'lowpass', frequency: 240, q: 1.5 });
        playTone({ freq: 82, toFreq: 24, type: 'sawtooth', duration: 0.95, volume: 0.14 * level, release: 0.28 });
        playTone({ freq: 930, toFreq: 86, type: 'square', start: 0.02, duration: 0.2, volume: 0.052 * level, release: 0.08 });
        playNoise({ start: 0.18, duration: 0.16, volume: 0.055 * level, frequency: 1800, q: 5 });
        break;

      case 'credits':
        playTone({ freq: 196, toFreq: 196, type: 'sine', duration: 0.22, volume: 0.035 * level, release: 0.18 });
        playTone({ freq: 294, toFreq: 294, type: 'sine', start: 0.09, duration: 0.28, volume: 0.03 * level, release: 0.2 });
        playTone({ freq: 392, toFreq: 392, type: 'sine', start: 0.18, duration: 0.36, volume: 0.026 * level, release: 0.26 });
        break;

      default:
        break;
    }
  }

  // ---------------- VOICE CORE ----------------
  function createVoice(name) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const filter = audioCtx.createBiquadFilter();
    const panner = audioCtx.createPanner();

    const baseFreq = 220 + rand() * 300;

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

    const baseVolume = isSeed ? 0.035 : 0.028;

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
      // Cadence tone volume scales with per-room tone curve (full in Room 1, ~0.1x in Room 5).
      gain.gain.linearRampToValueAtTime(baseVolume * (0.5 + intensity) * mix.tone * levels.ambience, t + 0.02);
      gain.gain.linearRampToValueAtTime(0.0001, t + 0.03);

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
        const detune = s === 0 ? 0 : (rand() - 0.8) * 60;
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
    // Probabilistic gate: chance of being TTS'd per room.
    // Room 1-2: 0%; later rooms stay restrained so Room 5 does not spike.
    if (!opts.force && Math.random() > mix.ttsChance) return;

    // Throttle speech queue so we never stack more than 3 pending utterances.
    if (opts.force && speechQueue.length > 2) return;
    if (!opts.force && speechQueue.length > 1) return;
    if (!opts.force && !opts.isSeed && speechQueue.length > 0) return;

    speechQueue.push({ text, isSeed: !!opts.isSeed });
    if (!isSpeaking) speakNext();
  }

function pickVoice(isSeed) {
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return null;

  if (isSeed) {
    // Force Microsoft Zira for the "Chicago" voice
    return voices.find(v => v.name.includes('Zira')) || voices.find(v => v.lang === 'en-US');
  } else {
    // For other voices, use Mark or David to provide contrast
    return voices.find(v => v.name.includes('Zira')) 
        || voices.find(v => v.name.includes('Zira')) 
        || voices[0];
  }
}

function speakNext() {
  if (!speechQueue.length) {
    isSpeaking = false;
    return;
  }

  const item = speechQueue.shift();
  const isSeed = item.isSeed;

  if (speechSynthesis.speaking || speechSynthesis.pending) {
    speechQueue.unshift(item);
    setTimeout(speakNext, 180);
    return;
  }
  
  // 1. Pass 'isSeed' to the voice picker
  const voice = pickVoice(isSeed);

  if (!voice) {
    speechQueue.unshift(item); // Put it back and wait
    setTimeout(speakNext, 200);
    return;
  }

  isSpeaking = true;

  // 2. Apply Chicago accent to the text
  const text = isSeed ? applyChicagoAccent(item.text) : item.text;
  const utter = new SpeechSynthesisUtterance(text);
  utter.voice = voice;

  // 3. Apply your analyzed seeds
  const rRange = isSeed ? TTS_RATE_SEED : TTS_RATE_OTHER;
  const pRange = isSeed ? TTS_PITCH_SEED : TTS_PITCH_OTHER;
  
  // Randomize within your specific [min, max] arrays
  utter.rate  = Math.random() * (rRange[1] - rRange[0]) + rRange[0];
  utter.pitch = Math.random() * (pRange[1] - pRange[0]) + pRange[0];
  utter.volume = Math.max(0, Math.min(1, 0.4 * levels.master * levels.tts));
  
  utter.onend = () => {
    setTimeout(speakNext, 300 + Math.random() * 700);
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

    // TTS layer — probabilistic gate is inside enqueueSpeech (mix.ttsChance).
    // Means Room 3 gets sparse slip-through, Room 5 always speaks.
    if (!msg.skipTts) {
      const fillRoomFiveGap = currentRoom >= 5 && Math.random() < 0.65;
      enqueueSpeech(msg.text, { isSeed: currentRoom >= 5 ? true : isSeed, force: fillRoomFiveGap });
      if (currentRoom >= 5 && Math.random() < 0.07) {
        enqueueSpeech('happy anniversary', { isSeed: true, force: true });
      }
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

      const volume = 0.035 + intensity * 0.045;
      const decay = 1.5 - intensity * 0.6;

      voice.gain.gain.setValueAtTime(voice.activity * volume * (isSeed ? 1.4 : 1) * levels.ambience, now);
      voice.gain.gain.exponentialRampToValueAtTime(0.001, now + decay);

      // Seed user voice stays centered (ignores panning) from room 3 on — the "one voice that stays in the middle"
      if (isSeed && currentRoom >= 3) {
        voice.panner.positionX.value = 0;
        voice.panner.positionZ.value = -1;
      }
    }
  }

  // ---------------- UPDATE ----------------
  let chatterAccumulator = 0;
  function update(delta, camera) {
    updateRoomSmoothing();

    // Digital chatter — Poisson-style firing, density driven by mix.chatter.
    if (mix.chatter > 0.01) {
      chatterAccumulator += delta * mix.chatter * CHATTER_BURSTS_PER_SEC_MAX;
      while (chatterAccumulator >= 1) {
        fireChatterBurst();
        chatterAccumulator -= 1;
      }
    } else {
      chatterAccumulator = 0;
    }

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
    playCue,
    update,
    setRoom,
    setSeedUser,
    getIntensity,
    getAudioLevels,
    setAudioLevels,
    playBlackoutMusic,
  };
}
