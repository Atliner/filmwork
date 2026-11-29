'use strict';
const { asString } = require('./validation');
const { assert } = require('./errors');
// Text placements need visible copy. The Telegram button also needs a label,
// but can use the internal campaign name when no separate headline was provided.
function normalizeAdHeadline(value, asset, campaignName) {
  const present = typeof value === 'string' && value.trim() !== '';
  if (value != null && typeof value !== 'string') return asString(value, 'عنوان تبلیغ', { max:180 });
  if (asset === 'text') return asString(value, 'عنوان تبلیغ', { min:3, max:180 });
  const headline = present ? asString(value, 'عنوان تبلیغ', { min:3, max:180 }) : '';
  if (asset === 'link') {
    assert(headline.length <= 64, 422, 'BUTTON_TEXT_TOO_LONG', 'عنوان دکمه حداکثر ۶۴ نویسه است.');
    return headline || campaignName.slice(0, 64);
  }
  return headline;
}
module.exports = { normalizeAdHeadline };
