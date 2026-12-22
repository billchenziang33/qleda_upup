import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("./", import.meta.url);
const [hero, styles] = await Promise.all([
  readFile(new URL("./CurtainBrandHero.tsx", root), "utf8"),
  readFile(new URL("./styles.css", root), "utf8")
]);

test("reference-card backdrop is limited to the main entrance and leaves the compact teacher scene intact", () => {
  assert.match(hero, /useReferencePanel = winterScene && !className\.split/);
  assert.match(hero, /useReferencePanel \? "\/winter-reference-card-v13\.png" : "\/winter-cabin-diorama-v8\.png"/);
  assert.match(styles, /curtain-brand-hero\.winter-scene:not\(\.teacher-dashboard-curtain\)/);
  assert.match(styles, /winter-cabin-backdrop\.winter-reference-card[\s\S]*object-fit: fill/);
});

test("winter long-press CTA uses the poetic cabin-warmth slogan for both visible and accessible text", () => {
  assert.match(hero, /aria-label=\{winterScene \? "长按，赴一场炉边暖冬，连点五次进入个人日历"/);
  assert.match(hero, /<span>\{winterScene \? "长按，赴一场炉边暖冬"/);
});

test("calendar uses the tested tap recognizer, not a long-press timer", () => {
  assert.match(hero, /useState\(createCalendarTaps\)/);
  assert.doesNotMatch(hero, /WINTER_CALENDAR_LONG_PRESS_MS/);
});

test("animated fire uses crisp pixel-art texture rather than smooth high-resolution sprites", () => {
  assert.match(hero, /canvas\.width = 48/);
  assert.match(hero, /canvas\.height = 72/);
  assert.match(hero, /texture\.magFilter = THREE\.NearestFilter/);
});
