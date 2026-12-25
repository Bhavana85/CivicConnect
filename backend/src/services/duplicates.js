/**
 * CivicConnect: ranking "possible duplicates".
 *
 * The database (or the test store) picks the candidates: same category, unresolved, near,
 * recent and visible to the caller. This only orders them, by distance and by how many
 * words the two texts share. It is a hint for the person reporting, never a decision.
 */

'use strict';

const { DUPLICATES } = require('../config/limits');

// Letters, combining marks (Kannada vowel signs) and digits make up a word.
const words = (text) => new Set(String(text || '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []);

/** Shared words divided by all words: 1 for the same words, 0 for none in common. */
function textSimilarity(a, b) {
  const first = words(a);
  const second = words(b);
  const shared = [...first].filter((word) => second.has(word)).length;
  const all = first.size + second.size - shared;
  return all ? shared / all : 0;
}

/** @param candidates rows with title, description and distance_m */
function rankDuplicates(candidates, { title, description }) {
  const text = `${title || ''} ${description || ''}`;
  const score = (c) => DUPLICATES.distanceWeight * Math.max(0, 1 - c.distance_m / DUPLICATES.radiusMetres)
    + DUPLICATES.textWeight * textSimilarity(text, `${c.title} ${c.description || ''}`);
  return candidates
    .map((c) => ({ c, score: score(c) }))
    .sort((a, b) => b.score - a.score || a.c.distance_m - b.c.distance_m)
    .slice(0, DUPLICATES.maxResults)
    .map(({ c }) => c);
}

/** Metres between two points, for the in-memory test store (PostGIS does this in the database). */
function metresBetween(aLat, aLng, bLat, bLng) {
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2
    + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2;
  return 2 * 6371008 * Math.asin(Math.sqrt(h));
}

module.exports = { textSimilarity, rankDuplicates, metresBetween };
