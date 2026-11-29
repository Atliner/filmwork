'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAdHeadline } = require('../lib/adHeadline');
test('text needs a title, images and videos do not, Telegram buttons fall back to campaign name', () => {
  for (const type of ['image','video']) {
    assert.equal(normalizeAdHeadline('',type,'کمپین'), '');
    assert.equal(normalizeAdHeadline(undefined,type,'کمپین'), '');
    assert.equal(normalizeAdHeadline('  ',type,'کمپین'), '');
  }
  for (const title of ['',undefined,'  ','ab']) assert.throws(() => normalizeAdHeadline(title,'text','کمپین'));
  assert.equal(normalizeAdHeadline('تیتر','text','کمپین'),'تیتر');
  assert.equal(normalizeAdHeadline('','link','عنوان کمپین'),'عنوان کمپین');
  assert.equal(normalizeAdHeadline('','link','a'.repeat(100)).length,64);
  assert.throws(()=>normalizeAdHeadline('x'.repeat(65),'link','کمپین'),{code:'BUTTON_TEXT_TOO_LONG'});
});
