#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = join(import.meta.dirname, 'turntable');
const save = (name, data) => {
  const file = join(root, 'db', name + '.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data) + '\n');
};
const speed = { id: 'rpm', label: 'Speed', min: 0, max: 90, step: 1, unit: 'rpm', value: 33 };
const scenes = {
  v: 1, prompt: '2', stage: 'final', width: 960, height: 540, fps: 24, background: '#12232f',
  controls: [{ ...speed, group: 'Both sides' }, { id: 'lamp', group: 'Both sides', label: 'On air', value: true }],
  scenes: [
    { id: 'side-a', name: 'Side A', dur: 4, desc: 'The record starts to turn.', controls: [
      { ...speed, value: 45, on: 'Turntable', ease: 'linear' },
      { id: 'label', label: 'Label', options: ['Ember', 'Mint', 'Pearl'], value: 'Ember', on: 'Turntable' },
      { id: 'rings', label: 'Grooves', min: 3, max: 18, step: 1, value: 12, on: 'Turntable' },
      { id: 'pause', label: 'Hold', min: 0, max: 4, step: 0.25, value: 1, lengthens: true, unit: 's' },
    ] },
    { id: 'side-b', name: 'Side B', dur: 3, enter: 'wipe', desc: 'A closer look at the other side.', controls: [
      { id: 'tilt', label: 'Arm', min: -30, max: 15, unit: '\u00b0', step: 1, value: -12, keys: [[0, 8], [1.5, -22], [2.8, -12]] },
      { id: 'rings', label: 'Grooves', min: 3, max: 18, step: 1, value: 10 },
    ] },
  ],
};

const css = `#stage { --ground:#12232f; --main:#f4f0d8; --accent:#ff7750; --mint:#79cfbf }
.deck { position:absolute; inset:0; overflow:hidden; color:var(--main); font:600 22px/1.2 system-ui; background:var(--ground); }
.deck .side { position:absolute; top:56px; left:54px; letter-spacing:.18em; font-size:17px; }
.deck h1 { position:absolute; top:124px; left:48px; margin:0; font:italic 92px/.88 Georgia,serif; letter-spacing:-.07em; }
.deck .stamp { position:absolute; top:418px; left:54px; width:270px; padding-top:16px; border-top:1px solid currentColor; font:16px monospace; letter-spacing:.1em; }
.deck .pilot { display:inline-block; background:var(--accent); border-radius:50%; width:13px; height:13px; margin-right:10px; }
.deck .platter { position:absolute; left:430px; top:58px; width:424px; height:424px; border-radius:50%; background:#061017; box-shadow:0 12px 20px #0205084d; }
.deck .platter i { position:absolute; inset:141px; border-radius:50%; display:grid; place-content:center; font:italic bold 31px Georgia,serif; color:#12232f; }
.deck .platter i:after { content:""; border-radius:50%; width:11px; height:11px; background:#061017; justify-self:center; margin:4px 0 32px; }
.deck .arm { position:absolute; right:90px; top:55px; width:10px; height:278px; border-radius:5px; background:var(--main); transform-origin:50% 0; }
.deck .arm:before,.deck .arm:after { position:absolute; content:""; background:var(--mint); }
.deck .arm:before { width:48px; height:48px; border-radius:50%; left:-19px; top:-9px; }
.deck .arm:after { bottom:0; width:24px; height:58px; left:-7px; border-radius:4px; }`;

function sceneCode(id) {
  const face = id === 'side-a' ? 'A' : 'B';
  return `kit.scene('${id}', {
  init(k) {
    const deck = document.createElement('div');
    deck.className = 'deck';
    deck.innerHTML = '<div class="side">TURNTABLE &nbsp; / &nbsp; 07</div><h1>Night<br>Shift</h1><div class="stamp"><span class="pilot"></span>SIDE ${face} &nbsp;\u00b7&nbsp; STEREO</div><div class="platter" data-label="Turntable"><i>${face}</i></div><div class="arm" data-label="Tonearm"></div>';
    k.stage.append(deck);
    this.record = deck.querySelector('.platter');
    this.arm = deck.querySelector('.arm');
    this.lamp = deck.querySelector('.pilot');
  },
  render(t,k) {
    const r = this.record;
    const spin = k.controlSum('rpm',33);
    r.style.transform = 'rotate(' + (6 * spin) + 'deg)';
    r.dataset.rpm = k.control('rpm',33);
    r.dataset.turns = spin / 60;
    const label = k.control('label','Mint');
    r.firstElementChild.style.background = label === 'Ember' ? 'var(--accent)' : label === 'Mint' ? 'var(--mint)' : 'var(--main)';
    const grooves = Math.round(k.control('rings',10));
    r.style.backgroundImage = 'repeating-radial-gradient(transparent 0px, #ffffff18 1px, transparent 2px, transparent ' + (120 / grooves) + 'px)';
    this.arm.style.transform = 'rotate(' + (32 + k.control('tilt',0) - 21 * k.eo(t / 1.3)) + 'deg)';
    this.lamp.style.opacity = k.control('lamp',true) ? '1' : '.15';
  }
});`;
}

save('film/meta', { v: 1, title: 'Night Shift' });
save('film/script', { code: 'window.CUT = kit.scenes();' });
save('modules/base.css', { kind: 'css', text: css });
save('modules/scenes.json', { kind: 'json', text: JSON.stringify(scenes, null, 2) });
for (const { id } of scenes.scenes) save('modules/scene-' + id + '.js', { kind: 'js', text: sceneCode(id) });
const cli = resolve(import.meta.dirname, '../../artifact-types/motion/scripts/cli.mjs');
process.exitCode = spawnSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' }).status ?? 1;
