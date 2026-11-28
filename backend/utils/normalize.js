// utils/normalize.js  |  small helpers for cleaning up request data

// Trim a string; anything that is not a string becomes ''.
function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Pasted text often starts with a label ("Text: Black wallet", "Description - ..."). Remove it.
// Works on every line, so "Text: a\nText: b" -> "a\nb". Words in the middle of a sentence are left alone.
const LABEL = /^\s*(?:text|description|desc|details?)\s*[:\-\u2013\u2014]\s*/i;
function stripLabel(value) {
  if (typeof value !== 'string') return '';
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(LABEL, ''))
    .join('\n')
    .trim();
}

// "Black, Leather ,wallet" -> ["black", "leather", "wallet"]
function parseKeywords(input) {
  if (Array.isArray(input)) input = input.join(',');
  if (typeof input !== 'string') return [];

  const unique = new Set();
  input
    .split(',')
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word && word.length <= 40)
    .forEach((word) => unique.add(word));

  return Array.from(unique).slice(0, 20);
}

// Returns a Date or null when the text is not a real date.
function parseDate(value) {
  const text = clean(value);
  if (!text) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

// A date more than a day ahead of "now" is treated as being in the future
// (the extra day avoids timezone problems).
function isFuture(date) {
  return date.getTime() > Date.now() + 24 * 60 * 60 * 1000;
}

// "12" -> 12, anything else -> null (used for ids in the address)
function parseId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

// Error that the error handler turns into a clean JSON response.
function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

module.exports = { clean, stripLabel, parseKeywords, parseDate, isFuture, parseId, httpError };
