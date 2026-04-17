import * as THREE from 'three';
import { chatData } from './chatData.js';

export function createChatSystem(scene, rand) {
  const messages = [];
  const MAX_MESSAGES = 6;
  function spawnMessage() {
    if (messages.length > MAX_MESSAGES) {
      const old = messages.shift();
      scene.remove(old);
    }
    const text =
      rand() > 1.0 - window.corruption * 0.3
        ? chatData.corrupted[Math.floor(rand() * chatData.corrupted.length)]
        : chatData.messages[Math.floor(rand() * chatData.messages.length)];

    const user =
      chatData.usernames[Math.floor(rand() * chatData.usernames.length)];

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    canvas.width = 512;
    canvas.height = 128;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'white';
    ctx.font = '20px monospace';
    ctx.shadowColor = 'white';
    ctx.shadowBlur = 10;

    ctx.fillText(`${user}: ${text}`, 10, 64);

    const texture = new THREE.CanvasTexture(canvas);

    const material = new THREE.SpriteMaterial({ map: texture });
    const sprite = new THREE.Sprite(material);

    sprite.position.set((rand() - 0.5) * 6, 1 + rand() * 2, (rand() - 0.5) * 6);

    sprite.scale.set(2.5, 0.6, 1);

    scene.add(sprite);
    messages.push(sprite);
    if (messages.length > MAX_MESSAGES) {
      const old = messages.shift();
      scene.remove(old);
    }

    // remove after time
    setTimeout(() => {
      scene.remove(sprite);
    }, 4000 + rand() * 3000);
  }

  function update() {
    if (rand() > 0.98) {
      spawnMessage();
    }
  }
  function clear() {
    messages.forEach((m) => scene.remove(m));
    messages.length = 0;
  }

  return {
    update,
    clear,
  };
}
