import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sectionPerformances } from '../src/motifs/section/cast.ts';
import { action } from '../src/runtime/figures/timing.ts';
import { hinge, len, sub, v } from '../src/runtime/figures/space.ts';
import { perform } from '../src/runtime/figures/blocking.ts';
import { animalNames, species } from '../src/runtime/figures/kinds.ts';
import { held } from '../src/runtime/figures/props.ts';

test('hinge projection keeps both segment lengths while clamping an unreachable goal', () => {
  for (const target of [v(6, 2), v(2, 4, 2), v(0, 200), v(0, 0)]) {
    const { joint, tip, miss } = hinge(v(), target, 5, 3, v(0, 1, 1));
    assert.ok(Math.abs(len(joint) - 5) < 1e-5);
    assert.ok(Math.abs(len(sub(joint, tip)) - 3) < 1e-5);
    assert.ok(Math.abs(len(sub(target, tip)) - miss) < 1e-5);
  }
});

test('an authored hand translates with the actor and a support foot stays in place', () => {
  const clip = action(
    [
      { t: 0, x: 0, y: 600, tall: 500, facing: 90, pose: { handNear: [130, 240] } },
      { t: 2, x: 640, facing: 90 },
    ],
    1.7,
  );
  const sample = (t: number) => {
    const frame = clip.at(t);
    return frame.x + frame.steps('R').forward;
  };
  assert.equal(sample(0.1), sample(0.2));
  assert.deepEqual(clip.at(2).target('handNear', v()), [770, 240, 0]);
  const result = clip.at(0.841);
  clip.at(0.11);
  assert.deepEqual(clip.at(0.841).steps('L'), result.steps('L'));
});

test('a handoff has exactly one visible object on either side of the transfer, including backward seeks', () => {
  const first = {},
    second = {};
  const book = held('book');
  const a = action(
    [
      { t: 0, x: 350, y: 500, tall: 400, facing: 80, has: book },
      { t: 1, do: 'give', to: second },
    ],
    1.7,
  );
  const b = action([{ t: 0, x: 550, y: 500, tall: 400, facing: -80 }], 1.6);
  const cast = {
    performers: new Map([
      [first, a],
      [second, b],
    ]),
  };
  for (const t of [0, 0.99, 1, 1.31, 1.902, 2.7, 2.8, 3, 5, 1.89, 1.9, 0]) {
    const visible = Array.from(cast.performers, ([who, track]) => perform(who, track, track.at(t), cast, v(), v()))
      .flatMap((p) => p.objects)
      .filter((item) => item.grip >= 0);
    assert.equal(visible.length, 1, `at ${t}s`);
    assert.equal(visible[0]!.prop, book);
  }
});

test('a jump reaches the requested height and lands exactly on the new floor', () => {
  const motion = action(
    [{ t: 0, x: 38, y: 340, meter: 190, facing: 90 }, { t: 2, x: 327, y: 284, move: 'jump', height: 85 }, { t: 3 }],
    0.59,
    true,
  );
  const mid = motion.at(1);
  assert.equal(mid.lift, 85);
  assert.ok(Math.abs(mid.y - 227) < 0.001);
  assert.equal(motion.at(2).y, 284);
  assert.equal(motion.at(2.1).lift, 0);
  assert.ok(mid.steps('L').up > 0);
  assert.equal(motion.at(2).steps('L').up, 0);
});

test('an authored touch follows rotation and can be released', () => {
  const film = action(
    [
      { t: 0, x: 100, y: 300, meter: 100, facing: 90, pose: { nose: [190, 218] } },
      { t: 1, facing: 0 },
      { t: 2, pose: { nose: null } },
    ],
    0.4,
    true,
  );
  assert.deepEqual(film.at(0).target('nose', v()), [190, 218, 0]);
  const rotated = film.at(1).target('nose', v());
  assert.ok(Math.abs(rotated[0] - 100) < 1e-5);
  assert.ok(Math.abs(rotated[2] - 90) < 1e-5);
  assert.deepEqual(film.at(2).target('nose', v(2, 3)), [2, 3, 0]);
});

test('every species resolves at its own scale and a coat change stays local to the cast member', () => {
  const names = animalNames();
  assert.equal(names.length, new Set(names).size);
  for (const name of names) {
    const specimen = species(name);
    assert.equal(specimen.name, name);
    assert.ok(specimen.height > 0);
    assert.match(specimen.palette.coat!, /^#[a-f0-9]{6}$/i, name);
  }
  const custom = species('picture-book cat', { build: { height: 0.73 }, paint: { tint: { ear: '#41917f' } } });
  assert.equal(custom.pictureBook, true);
  assert.equal(custom.height, 0.73);
  assert.equal(custom.palette.ear, '#41917f');
  assert.notEqual(species('cat').palette.ear, custom.palette.ear);
  assert.equal(species('t. rex').family, 'saurian');
  assert.equal(species('lightning bug').name, 'firefly');
  assert.equal(species('sea lion').habitat, 'water');
  assert.equal(species('Blue_Jay').name, 'blue jay');
});

test('a section shares a floor and a physical scale while preserving a prepared performance', () => {
  const poses: { height: number; floor: number; gesture?: string }[] = [];
  const pose = { draw() {} };
  const actor = (height: number) => ({
    height,
    act([start, end]: [{ meter: number; y: number }, { do: string }]) {
      poses.push({ height: height * start.meter, floor: start.y, gesture: end.do });
      return pose;
    },
  });
  const ready = { draw() {} };
  const parts = sectionPerformances(
    { beat: 0.5, said: (reason) => assert.fail(reason) },
    {
      people: [actor(1.8), { who: actor(0.9), do: 'wave' }, ready],
    },
  );
  assert.deepEqual(poses, [
    { height: 737, floor: 900, gesture: 'stand' },
    { height: 368.5, floor: 900, gesture: 'wave' },
  ]);
  assert.equal(parts.length, 3);
  assert.equal(parts[2], ready);
});
