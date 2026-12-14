// The game itself: you move along the bottom, catch goodies and dodge baddies.
import Phaser from "phaser";
import * as S from "../game-settings.js";
import { store, saveBest } from "../store.js";
import { play } from "../sounds.js";

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export class PlayScene extends Phaser.Scene {
  constructor() {
    super("Play");
  }

  create() {
    const { width, height } = this.scale;
    this.playing = false;
    this.fallSpeed = S.FALL_SPEED;
    this.targetX = null;

    this.player = this.add.text(width / 2, height - S.PLAYER_SIZE, S.PLAYER, { fontSize: `${S.PLAYER_SIZE}px` }).setOrigin(0.5);
    this.physics.add.existing(this.player);
    this.player.body.setAllowGravity(false);
    this.shrinkBody(this.player);

    this.things = this.physics.add.group({ allowGravity: false });
    this.physics.add.overlap(this.player, this.things, (_player, thing) => this.touch(thing));

    this.keys = this.input.keyboard?.addKeys("LEFT,RIGHT,A,D");
    // Touch or drag anywhere: the player slides to your finger.
    const follow = (pointer) => {
      if (pointer.isDown) this.targetX = pointer.x;
    };
    this.input.on(Phaser.Input.Events.POINTER_DOWN, follow);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, follow);
    const stop = () => (this.targetX = null);
    this.input.on(Phaser.Input.Events.POINTER_UP, stop);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, stop);

    this.dropper = this.time.addEvent({ delay: S.DROP_EVERY, loop: true, paused: true, callback: () => this.drop() });

    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    const unsubscribe = store.subscribe((state) => {
      if (state.screen === "play" && !this.playing) this.start();
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      unsubscribe();
    });
    if (store.get().screen === "play") this.start();
  }

  shrinkBody(obj) {
    // A slightly smaller hit box than the emoji feels fair.
    obj.body.setSize(obj.width * 0.7, obj.height * 0.7, true);
  }

  start() {
    this.things.clear(true, true);
    this.fallSpeed = S.FALL_SPEED;
    this.playing = true;
    this.dropper.paused = false;
    store.set({ score: 0, lives: S.LIVES });
  }

  drop() {
    const bad = Math.random() * 10 < S.BADDIES_OUT_OF_10;
    const size = Math.round(S.PLAYER_SIZE * 0.75);
    const x = Phaser.Math.Between(size, Math.max(size, this.scale.width - size));
    const thing = this.add.text(x, -size, bad ? pick(S.BADDIES) : pick(S.GOODIES), { fontSize: `${size}px` }).setOrigin(0.5);
    thing.bad = bad;
    this.things.add(thing);
    this.shrinkBody(thing);
    thing.body.setVelocityY(this.fallSpeed * Phaser.Math.FloatBetween(0.8, 1.2));
    this.fallSpeed += S.SPEED_UP;
  }

  touch(thing) {
    if (!this.playing) return;
    const bad = thing.bad;
    thing.destroy();
    if (!bad) {
      play(S.SOUND_CATCH);
      store.set({ score: store.get().score + S.POINTS_PER_GOODY });
      // A little hop. Starting from 1 each time keeps quick catches from leaving it big.
      this.tweens.killTweensOf(this.player);
      this.tweens.add({ targets: this.player, scale: { from: 1, to: 1.25 }, duration: 80, yoyo: true });
      return;
    }
    const lives = store.get().lives - 1;
    store.set({ lives });
    this.cameras.main.shake(200, 0.01);
    if (lives > 0) return play(S.SOUND_OUCH);
    this.gameOver();
  }

  gameOver() {
    this.playing = false;
    this.dropper.paused = true;
    play(S.SOUND_GAME_OVER);
    // Show "Game over" first: while the screen still says "play", any change would start a new round.
    const score = store.get().score;
    store.set({ screen: "over" });
    void saveBest(score);
  }

  update(_time, delta) {
    const { width, height } = this.scale;
    const step = (S.PLAYER_SPEED * delta) / 1000;
    let x = this.player.x;
    if (this.keys?.LEFT.isDown || this.keys?.A.isDown) x -= step;
    else if (this.keys?.RIGHT.isDown || this.keys?.D.isDown) x += step;
    else if (this.targetX !== null) x += Phaser.Math.Clamp(this.targetX - x, -step, step);
    const half = this.player.width / 2;
    this.player.x = Phaser.Math.Clamp(x, half, width - half);

    for (const thing of this.things.getChildren().slice()) {
      if (thing.y > height + thing.height) thing.destroy();
    }
  }

  onResize(size) {
    this.player.y = size.height - S.PLAYER_SIZE;
  }
}
