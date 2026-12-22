import test from "node:test";
import assert from "node:assert/strict";
import { createCalendarTaps, WINTER_SNOWFLAKE_COUNT, getWinterEmberMotion, getWinterFlameMotion, getWinterSceneMotion, getWinterScenePoint, getWinterSnowfall } from "./winterSceneMotion.ts";

test("only five consecutive short primary taps enter once; a hold, drag, gap or cancel resets", () => {
  const taps=createCalendarTaps();
  const press=(timeStamp, duration=60, move=0)=>{
    const event={button:0,isPrimary:true,pointerId:timeStamp,clientX:0,clientY:0,timeStamp};
    taps.start(event);
    return taps.finish({...event,timeStamp:timeStamp+duration,clientX:move});
  };
  for(let i=0;i<4;i++) assert.equal(press(i*200),false);
  assert.equal(press(800,5500),false);
  for(let i=0;i<4;i++) assert.equal(press(6500+i*200),false);
  assert.equal(press(8100),false);
  assert.equal(press(8300,60,48),false);
  taps.cancel();
  assert.deepEqual(Array.from({length:6},(_,i)=>press(8500+i*180)),[false,false,false,false,true,false]);
});

test("scene anchors map reference-image coordinates into the responsive camera view", () => {
  assert.deepEqual(getWinterScenePoint(0.5, 0.5, 8, 6), { x: 0, y: 0 });
  assert.deepEqual(getWinterScenePoint(0.25, 0.25, 8, 6), { x: -2, y: 1.5 });
});

test("holding the winter button makes the fire visibly stronger", () => {
  const resting = getWinterSceneMotion(1.25, false);
  const held = getWinterSceneMotion(1.25, true);

  assert.ok(held.fireStrength > resting.fireStrength * 1.5);
  assert.ok(held.flameScale > resting.flameScale);
});

test("snowfall keeps a continuous full window stream with varied drift and steady visibility", () => {
  const count = WINTER_SNOWFLAKE_COUNT;
  assert.equal(count, 48);
  const start = Array.from({ length: count }, (_, index) => getWinterSnowfall(0, index, count));
  const next = Array.from({ length: count }, (_, index) => getWinterSnowfall(0.1, index, count));

  assert.ok(start.every((flake) => flake.normalizedY >= 0.22 && flake.normalizedY <= 0.44));
  assert.ok(next.every((flake) => flake.normalizedY >= 0.22 && flake.normalizedY <= 0.44));
  assert.ok(next.every((flake, index) => flake.normalizedY !== start[index].normalizedY));
  assert.ok(new Set(start.map((flake) => flake.normalizedY)).size > count * 0.98);
  assert.ok(new Set(next.map((flake) => flake.drift)).size > count * 0.98);
  assert.ok(start.every((flake) => flake.opacity >= 0.25 && flake.opacity <= 0.68));
  assert.ok(start.every((flake) => flake.speed >= 0.03 && flake.speed <= 0.085));
  assert.ok(new Set(start.map((flake) => flake.speed)).size > count * 0.98);
  assert.ok(Math.min(...start.map((flake) => flake.size)) < 0.006);
  assert.ok(Math.max(...start.map((flake) => flake.size)) > 0.014);
  assert.ok(next.every((flake, index) => Math.abs(flake.drift - start[index].drift) < 0.004));

  for (let elapsed = 0; elapsed < 12; elapsed += 0.25) {
    const frame = Array.from({ length: count }, (_, index) => getWinterSnowfall(elapsed, index, count));
    const bandCounts = Array(8).fill(0);
    frame.forEach((flake) => {
      const band = Math.min(7, Math.max(0, Math.floor(((flake.normalizedY - 0.22) / 0.22) * 8)));
      bandCounts[band] += 1;
    });
    assert.ok(bandCounts.every((flakesInBand) => flakesInBand >= 3));
  }
});

test("embers rise continuously with independent paths and brighter heat while held", () => {
  const resting = Array.from({ length: 7 }, (_, index) => getWinterEmberMotion(1.25, index, false));
  const held = Array.from({ length: 7 }, (_, index) => getWinterEmberMotion(1.25, index, true));
  const next = Array.from({ length: 7 }, (_, index) => getWinterEmberMotion(1.266, index, true));

  assert.ok(new Set(resting.map((ember) => ember.drift)).size > 1);
  assert.ok(resting.every((ember) => ember.opacity > 0 && ember.opacity <= 0.45));
  assert.ok(held.every((ember) => ember.opacity > 0 && ember.opacity <= 0.7));
  assert.ok(held.some((ember, index) => ember.opacity > resting[index].opacity));
  assert.ok(next.every((ember, index) => Math.abs(ember.rise - held[index].rise) < 0.02));
});

test("fire flicker changes smoothly while remaining stronger during a hold", () => {
  const before = getWinterSceneMotion(1, true);
  const after = getWinterSceneMotion(1.016, true);
  const resting = getWinterSceneMotion(1, false);

  assert.ok(Math.abs(after.flameScale - before.flameScale) < 0.1);
  assert.ok(before.fireStrength > resting.fireStrength);
});

test("individual flame tongues flicker independently and grow during a hold", () => {
  const resting = Array.from({ length: 5 }, (_, index) => getWinterFlameMotion(1.25, false, index));
  const held = Array.from({ length: 5 }, (_, index) => getWinterFlameMotion(1.25, true, index));
  const next = Array.from({ length: 5 }, (_, index) => getWinterFlameMotion(1.266, true, index));

  assert.ok(new Set(held.map((flame) => flame.height)).size > 1);
  assert.ok(resting.every((flame) => flame.height > 0.7 && flame.height <= 1.2));
  assert.ok(held.every((flame) => flame.height > 1.1));
  assert.ok(held.every((flame, index) => flame.height > resting[index].height * 1.4));
  assert.ok(held.every((flame, index) => flame.height > resting[index].height));
  assert.ok(held.every((flame) => flame.opacity >= 0.7 && flame.opacity <= 1));
  assert.ok(next.every((flame, index) => Math.abs(flame.height - held[index].height) < 0.15));
});

test("snowfall and chimney smoke keep moving in both button states", () => {
  const firstFrame = getWinterSceneMotion(1, false);
  const nextFrame = getWinterSceneMotion(2, false);
  const heldFrame = getWinterSceneMotion(2, true);

  assert.notEqual(firstFrame.snowOffset, nextFrame.snowOffset);
  assert.notEqual(firstFrame.smokeOffset, nextFrame.smokeOffset);
  assert.equal(heldFrame.snowOffset, nextFrame.snowOffset);
  assert.equal(heldFrame.smokeOffset, nextFrame.smokeOffset);
});
