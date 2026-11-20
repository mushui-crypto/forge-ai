import Phaser from 'phaser';
import { advance, lastColumn, newGame, parts, togglePause } from './game-state.js';
import './style.css';

const width = 768;
const height = 432;
const laneY = height / 2;
const columnX = (column) => 96 + 144 * column;
const board = document.querySelector('#board');
const mission = document.querySelector('#mission');
const partsCounter = document.querySelector('#parts');
const turnsCounter = document.querySelector('#turns');
const pause = document.querySelector('#pause');
const reset = document.querySelector('#reset');
const moveButtons = [...document.querySelectorAll('[data-move]')];

class FloodedBayScene extends Phaser.Scene {
  create() {
    this.state = newGame();
    const deck = this.add.graphics();
    deck.fillStyle(0x141b22).fillRect(24, 24, width - 48, height - 48);
    deck.fillStyle(0x1c252e).fillRect(24, laneY - 64, width - 48, 128);
    deck.lineStyle(2, 0x465563).strokeRect(24, laneY - 64, width - 48, 128);
    for (let column = 0; column <= lastColumn; column += 1) {
      deck.strokeRect(columnX(column) - 44, laneY - 44, 88, 88);
    }

    this.partViews = parts.map((part) => this.add.rectangle(columnX(part.column), laneY, 38, 38, 0xf08a3c)
      .setStrokeStyle(2, 0xffcb9f).setAngle(45));
    this.player = this.add.triangle(columnX(0), laneY, 0, 0, 0, 30, 38, 15, 0x39c6d6)
      .setOrigin(0.5).setStrokeStyle(2, 0xaff0f6);

    pause.disabled = false;
    reset.disabled = false;
    this.renderState();
  }

  move(direction) {
    if (!this.state) return;
    const next = advance(this.state, direction);
    if (next === this.state) return;
    this.state = next;
    this.renderState();
  }

  togglePause() {
    this.state = togglePause(this.state);
    this.renderState();
  }

  renderState() {
    const { column, score, turns, paused, collectedIds } = this.state;
    this.player.setX(columnX(column));
    for (const [index, part] of parts.entries()) {
      this.partViews[index].setVisible(!collectedIds.includes(part.id));
    }
    board.dataset.column = String(column);
    partsCounter.textContent = `${score} 分`;
    turnsCounter.textContent = `${turns} 步`;
    const status = collectedIds.length === parts.length ? '两个零件已收集。' : '拾取舱内的两个零件。';
    const message = paused ? '已暂停' : status;
    if (mission.textContent !== message) mission.textContent = message;
    pause.textContent = paused ? '继续' : '暂停';
    for (const button of moveButtons) button.disabled = paused;
  }
}

const scene = new FloodedBayScene();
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

for (const button of moveButtons) {
  button.addEventListener('click', () => scene.move(button.dataset.move));
}
pause.addEventListener('click', () => scene.togglePause());
reset.addEventListener('click', () => {
  scene.scene.restart();
  board.focus();
});

const keyboardMoves = new Map([['ArrowLeft', 'left'], ['Space', 'wait'], ['ArrowRight', 'right']]);
board.addEventListener('pointerdown', () => board.focus({ preventScroll: true }));
board.addEventListener('keydown', (event) => {
  const move = keyboardMoves.get(event.code);
  if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (!event.repeat) scene.move(move);
});
