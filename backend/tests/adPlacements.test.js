'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parsePlacements} = require('../services/adPlacements');
test('placements must be unique, supported and of one creative type', () => {
  assert.deepEqual(parsePlacements({placement:'pre_roll'}), ['pre_roll']);
  assert.deepEqual(parsePlacements({placements:'["text_home","text_search"]'}), ['text_home','text_search']);
  for (const placements of [[],['text_home','text_home'],['pre_roll','text_home'],['unknown']]) assert.throws(()=>parsePlacements({placements}));
});

test('pause only accepts image and download offers separate video and image slots', () => {
  const {placementMeta, adPolicy, mergeSettings} = require('../services/adSettings');
  assert.equal(placementMeta('pause_overlay'), null);
  assert.equal(placementMeta('banner_pause').asset, 'image');
  assert.equal(placementMeta('video_download').asset, 'video');
  assert.equal(placementMeta('banner_download').asset, 'image');
  assert.throws(()=>parsePlacements({placement:'pause_overlay'}));
  assert.throws(()=>parsePlacements({placements:['banner_pause','video_download']}));
  assert.equal(adPolicy(mergeSettings()).maxPriorityMultiplier, 10);
  assert.equal(adPolicy(mergeSettings([{key:'ads.max_priority_multiplier',value:'4'}])).maxPriorityMultiplier, 4);
});

test('each visual placement exposes dimensions and legacy sizes are not shown as labels', () => {
  const {PLACEMENTS,placementLabel} = require('../services/adSettings');
  for (const meta of PLACEMENTS) {
    if (meta.asset === 'video') assert.deepEqual(meta.dimensions,{width:1920,height:1080});
    if (meta.asset === 'image' && ['banner_pause','banner_download'].includes(meta.placement)) {
      assert.deepEqual(meta.dimensions,{width:1920,height:1080});
      assert.deepEqual(meta.responsiveDimensions,{mobile:{width:1080,height:1920},desktop:{width:1920,height:1080}});
    } else if (meta.asset === 'image') assert.deepEqual(meta.dimensions,{width:1200,height:200});
    if (['banner_player','banner_home','banner_detail','banner_search'].includes(meta.placement))
      assert.deepEqual(meta.responsiveDimensions,{mobile:{width:1080,height:540},desktop:{width:1200,height:200}});
    if (['text','link'].includes(meta.asset)) assert.equal(meta.dimensions,undefined);
  }
  assert.equal(placementLabel('banner_pause','بنر توقف (۳۰۰×۲۵۰)'),'بنر توقف');
  assert.equal(placementLabel('banner_pause','بنر سفارشی'),'بنر سفارشی');
});
