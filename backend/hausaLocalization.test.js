import test from 'node:test';
import assert from 'node:assert/strict';
import { detectNorthernHausa } from '../hausaLocalization.js';

test('detectNorthernHausa detects Kano -> Kananci', () => {
  const res = detectNorthernHausa('Kano, Dawakin Tofa');
  assert.equal(res.isNorthern, true);
  assert.equal(res.state, 'Kano');
  assert.equal(res.dialect, 'Kananci');
});

test('detectNorthernHausa detects Katsina -> Katsinanci', () => {
  const res = detectNorthernHausa('Daura, Katsina State');
  assert.equal(res.isNorthern, true);
  assert.equal(res.dialect, 'Katsinanci');
});

test('detectNorthernHausa detects Sokoto/Kebbi/Zamfara -> Sakkwatanci', () => {
  assert.equal(detectNorthernHausa('Sokoto').dialect, 'Sakkwatanci');
  assert.equal(detectNorthernHausa('Gusau, Zamfara').dialect, 'Sakkwatanci');
});

test('detectNorthernHausa detects Zaria/Kaduna -> Zazzaganci', () => {
  assert.equal(detectNorthernHausa('Zaria, Kaduna').dialect, 'Zazzaganci');
});

test('detectNorthernHausa detects Bauchi/Gombe -> Bausanci', () => {
  assert.equal(detectNorthernHausa('Bauchi').dialect, 'Bausanci');
});

test('detectNorthernHausa returns isNorthern: false for non-Northern states', () => {
  const res = detectNorthernHausa('Ikeja, Lagos');
  assert.equal(res.isNorthern, false);
  assert.equal(res.dialect, null);
});
