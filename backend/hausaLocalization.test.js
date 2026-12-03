import test from 'node:test';
import assert from 'node:assert/strict';
import { detectNorthernHausa, detectNigerianLanguage } from '../hausaLocalization.js';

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

test('detectNigerianLanguage detects South-West Yoruba, South-East Igbo, and South-South Pidgin/native tongues', () => {
  const lagos = detectNigerianLanguage('Ikeja, Lagos');
  assert.equal(lagos.languageCode, 'yo');
  assert.equal(lagos.state, 'Lagos');

  const enugu = detectNigerianLanguage('Nsukka, Enugu');
  assert.equal(enugu.languageCode, 'ig');
  assert.equal(enugu.state, 'Enugu');

  const rivers = detectNigerianLanguage('Port Harcourt, Rivers');
  assert.equal(rivers.languageCode, 'pcm');
  assert.equal(rivers.state, 'Rivers');

  const borno = detectNigerianLanguage('Maiduguri, Borno');
  assert.equal(borno.languageCode, 'kr');
  assert.equal(borno.languageName, 'Kanuri');

  const benue = detectNigerianLanguage('Makurdi, Benue');
  assert.equal(benue.languageCode, 'tiv');
  assert.equal(benue.languageName, 'Tiv');
});
