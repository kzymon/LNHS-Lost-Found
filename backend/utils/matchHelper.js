// utils/matchHelper.js  |  decides how well a LOST report matches a FOUND report
//
// A match needs REAL evidence that it is the same item:
//   - they must be in the same category, AND
//   - they must share at least one meaningful word (item name / description / keywords), AND
//   - the item can't have been found more than 5 days before it was lost.
// Without a shared word the reports are never matched automatically, however high the rest scores
// (so "Others" + dates one day apart is no longer enough).
//
// Score (0-100):  category 40 | shared words 20 / 30 / 40 | same place 20 (partly 10)
//                 | dates within 5 days 10 | different colours -25

// Colours describe an item but don't identify it, so they never count as a shared word.
const COLORS = new Set([
  'black', 'white', 'red', 'blue', 'green', 'yellow', 'orange', 'pink', 'purple', 'violet',
  'brown', 'gray', 'grey', 'gold', 'golden', 'silver', 'beige', 'navy', 'maroon', 'cyan',
  'teal', 'tan', 'dark', 'light', 'colored', 'coloured', 'color', 'colour'
]);

// Everyday words that say nothing about WHICH item it is.
const FILLER = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'there', 'their', 'have', 'has', 'was',
  'were', 'are', 'you', 'your', 'its', 'our', 'near', 'inside', 'outside', 'under', 'over',
  'item', 'items', 'thing', 'things', 'lost', 'found', 'left', 'one', 'some', 'any', 'very',
  'just', 'also', 'not', 'but', 'can', 'could', 'new', 'old', 'used', 'small', 'big', 'large',
  'little', 'medium', 'piece', 'stuff', 'type', 'kind', 'brand', 'model', 'size', 'part',
  // labels that get pasted in front of a description ("Text: ...") say nothing about the item
  'text', 'description', 'desc', 'details', 'detail', 'note', 'notes', 'remark', 'remarks', 'keyword', 'keywords'
]);

// Place words that appear in many different places ("Room 67" vs "Room 12" is NOT the same place).
const GENERIC_PLACE = new Set([
  'room', 'rm', 'building', 'bldg', 'floor', 'area', 'the', 'near', 'side', 'front', 'back',
  'outside', 'inside', 'school', 'campus', 'lawaan', 'national', 'high', 'of', 'at', 'in'
]);

// Two-letter words are normally noise ("of", "to"), but these identify real items.
const SHORT_OK = new Set(['id', 'tv', 'pc', 'ac', 'cd', 'pe']);

const DAY = 1000 * 60 * 60 * 24;

// plushies -> plushy, keychains -> keychain, boxes -> box
function stem(word) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && /(ches|shes|sses|xes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

// "VXE R1 SE+ Mouse" -> ['vxe', 'r1', 'mouse'] (very short words are dropped, but "r1" models and "id" stay)
function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 || (word.length === 2 && (/\d/.test(word) || SHORT_OK.has(word))))
    .map(stem);
}

const isMeaningful = (word) => !COLORS.has(word) && !FILLER.has(word);

// The meaningful words and the colours that appear in a list of texts.
// "key chain" also gives "keychain", so spelling it as one or two words still matches.
// "joins" remembers which words were made by gluing two together: keychain -> [key, chain].
function clues(texts) {
  const words = new Set();
  const colors = new Set();
  const joins = new Map();

  texts.forEach((text) => {
    const list = tokens(text);
    list.forEach((word, i) => {
      if (COLORS.has(word)) colors.add(word);
      else if (!FILLER.has(word)) words.add(word);

      if (i + 1 < list.length && isMeaningful(word) && isMeaningful(list[i + 1])) {
        const glued = word + list[i + 1];
        words.add(glued);
        joins.set(glued, [word, list[i + 1]]);
      }
    });
  });

  return { words, colors, joins };
}

function normalizePlace(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// 'same', 'partial' (they share a specific place word, e.g. "canteen") or null
function comparePlaces(a, b) {
  const first = normalizePlace(a);
  const second = normalizePlace(b);
  if (!first || !second) return null;
  if (first === second) return 'same';

  const specific = (text) => new Set(tokens(text).filter((word) => !GENERIC_PLACE.has(word)));
  const secondWords = specific(b);
  for (const word of specific(a)) {
    if (secondWords.has(word)) return 'partial';
  }
  return null;
}

// Explains the comparison: { score, matchable, sharedWords, ... }
function analyzeMatch(lost, found) {
  const sameCategory = !!lost.category && lost.category === found.category;

  const lostClues = clues([lost.itemName, lost.description, ...(lost.keywords || [])]);
  const foundClues = clues([found.description, ...(found.keywords || [])]);

  const sharedSet = new Set([...lostClues.words].filter((word) => foundClues.words.has(word)));

  // "lip balm" shares "lip", "balm" AND the glued "lipbalm": count that once, not three times.
  const joins = new Map([...lostClues.joins, ...foundClues.joins]);
  const sharedWords = [...sharedSet].filter((word) => {
    const parts = joins.get(word);
    return !(parts && parts.every((part) => sharedSet.has(part)));
  });
  const colorConflict =
    lostClues.colors.size > 0 &&
    foundClues.colors.size > 0 &&
    ![...lostClues.colors].some((color) => foundClues.colors.has(color));

  const place = comparePlaces(lost.location, found.location);

  let datesClose = false;
  let foundBeforeLost = false;
  if (lost.dateLost && found.dateFound) {
    const gap = (new Date(found.dateFound) - new Date(lost.dateLost)) / DAY; // negative = found first
    datesClose = Math.abs(gap) <= 5;
    foundBeforeLost = gap < -5; // it can't be found more than 5 days BEFORE it was lost
  }

  let score = 0;
  if (sameCategory) score += 40;
  score += [0, 20, 30, 40][Math.min(sharedWords.length, 3)];
  if (place === 'same') score += 20;
  else if (place === 'partial') score += 10;
  if (datesClose) score += 10;
  if (colorConflict) score -= 25;

  // No shared word, a different category, or found long before it was lost: never a match.
  const matchable = sameCategory && sharedWords.length > 0 && !foundBeforeLost;
  if (!matchable) score = Math.min(score, 45);

  return {
    score: Math.max(0, Math.min(score, 100)),
    matchable,
    sameCategory,
    sharedWords,
    place,
    datesClose,
    colorConflict,
    foundBeforeLost
  };
}

function calculateMatchScore(lost, found) {
  return analyzeMatch(lost, found).score;
}

module.exports = calculateMatchScore;
module.exports.analyze = analyzeMatch;
