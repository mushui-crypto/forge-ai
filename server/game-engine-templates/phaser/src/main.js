import Phaser from 'phaser';
import './style.css';

const width = 768;
const height = 432;
const speed = 220;
const spawn = { x: 76, y: 240 };
const exit = { x: 688, y: 240 };
const partPositions = [
  { x: 220, y: 110 },
  { x: 380, y: 322 },
  { x: 548, y: 110 },
];
const moveKeys = new Map([
  ['ArrowUp', 'up'], ['KeyW', 'up'],
  ['ArrowLeft', 'left'], ['KeyA', 'left'],
  ['ArrowDown', 'down'], ['KeyS', 'down'],
  ['ArrowRight', 'right'], ['KeyD', 'right'],
]);

const board = document.querySelector('#board');
const mission = document.querySelector('#mission');
const partsCounter = document.querySelector('#parts');
const reset = document.querySelector('#reset');
const keys = new Set();
const buttonKeys = new Set();
const activePointers = new Map();

window.addEventListener('keydown', (event) => {
  if (!moveKeys.has(event.code) || event.altKey || event.ctrlKey || event.metaKey) return;
  // Keep the buttons' native keyboard behavior and allow scrolling through the page.
  if (document.activeElement !== board && document.activeElement !== document.body) return;

  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => {
  keys.clear();
  buttonKeys.clear();
  activePointers.clear();
});
board.addEventListener('blur', () => keys.clear());
board.addEventListener('pointerdown', () => board.focus({ preventScroll: true }));

for (const button of document.querySelectorAll('[data-direction]')) {
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    button.setPointerCapture(event.pointerId);
    activePointers.set(event.pointerId, button.dataset.direction);
  });

  for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(eventName, (event) => activePointers.delete(event.pointerId));
  }

  button.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    buttonKeys.add(button.dataset.direction);
  });
  button.addEventListener('keyup', (event) => {
    if (event.code === 'Space' || event.code === 'Enter') buttonKeys.delete(button.dataset.direction);
  });
  button.addEventListener('blur', () => buttonKeys.delete(button.dataset.direction));
}

function movementDirections() {
  return new Set([...Array.from(keys, (key) => moveKeys.get(key)), ...buttonKeys, ...activePointers.values()]);
}

function drawMap(scene) {
  const map = scene.add.graphics();
  map.fillStyle(0x141b22).fillRect(26, 26, width - 52, height - 52);
  map.lineStyle(1, 0x25303a);
  for (let x = 48; x < width - 26; x += 24) map.lineBetween(x, 26, x, height - 26);
  for (let y = 48; y < height - 26; y += 24) map.lineBetween(26, y, width - 26, y);
  map.fillStyle(0x1c252e).fillRect(26, 211, width - 52, 58);
  map.lineStyle(1, 0x465563).strokeRect(26, 26, width - 52, height - 52);
  map.lineBetween(26, 211, width - 26, 211).lineBetween(26, 269, width - 26, 269);

  map.lineStyle(2, 0x556777).strokeCircle(spawn.x, spawn.y, 26);
  for (const { x, y } of partPositions) map.strokeRect(x - 32, y - 32, 64, 64);
}

class SalvageScene extends Phaser.Scene {
  create() {
    drawMap(this);
    this.door = this.add.rectangle(exit.x, exit.y, 66, 76, 0x25303a).setStrokeStyle(2, 0x929ca6);
    this.add.text(exit.x, exit.y + 48, '出口', {
      fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: '#e8eaed',
    }).setOrigin(0.5, 0);
    this.parts = partPositions.map(({ x, y }) => this.add.rectangle(x, y, 26, 26, 0xf08a3c)
      .setStrokeStyle(2, 0xffcb9f).setAngle(45));
    this.player = this.add.triangle(spawn.x, spawn.y, 0, 0, 0, 24, 36, 12, 0x39c6d6)
      .setOrigin(0.5).setStrokeStyle(2, 0xaff0f6);
    this.movement = new Phaser.Math.Vector2();
    this.collected = 0;
    this.won = false;
    partsCounter.textContent = `0 / ${this.parts.length}`;
    mission.textContent = `拾取 ${this.parts.length} 个橙色零件，开启出口。`;
    reset.disabled = false;
  }

  update(_time, delta) {
    if (this.won) return;

    const active = movementDirections();
    const x = Number(active.has('right')) - Number(active.has('left'));
    const y = Number(active.has('down')) - Number(active.has('up'));
    const { player } = this;

    if (x || y) {
      this.movement.set(x, y).normalize().scale(speed * Math.min(delta, 50) / 1000);
      player.setPosition(
        Phaser.Math.Clamp(player.x + this.movement.x, 47, width - 47),
        Phaser.Math.Clamp(player.y + this.movement.y, 47, height - 47),
      ).setRotation(Math.atan2(y, x));
    }

    for (const part of this.parts) {
      if (!part.visible || Phaser.Math.Distance.Between(player.x, player.y, part.x, part.y) >= 25) continue;

      part.setVisible(false);
      this.collected += 1;
      partsCounter.textContent = `${this.collected} / ${this.parts.length}`;
      if (this.collected === this.parts.length) {
        this.door.setFillStyle(0x1b4a50).setStrokeStyle(3, 0x39c6d6);
        mission.textContent = '出口已开启。前往右侧出口。';
      }
    }

    if (this.collected === this.parts.length && this.door.getBounds().contains(player.x, player.y)) {
      this.won = true;
      this.door.setFillStyle(0x20573e).setStrokeStyle(3, 0x55c98a);
      mission.textContent = '回收完成！';
    }
  }
}

const scene = new SalvageScene();
new Phaser.Game({
  type: Phaser.CANVAS,
  parent: board,
  width,
  height,
  backgroundColor: '#101820',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  audio: { noAudio: true },
  banner: false,
  scene,
});

reset.addEventListener('click', () => {
  keys.clear();
  buttonKeys.clear();
  activePointers.clear();
  scene.scene.restart();
  board.focus();
});
