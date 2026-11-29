'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'private/admin.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'private/admin.js'), 'utf8');
async function setup(view = 'adsettings') {
  const dom = new JSDOM(html, {url:`https://film.test/owner-console#/${view}`,runScripts:'outside-only',pretendToBeVisual:true});
  const w = dom.window, requests = [];
  let campaigns = [
    {id:'owner-1',campaignName:'مالک',headline:'مالک',status:'active',ownerCampaign:true,placement:'text_home',group:'banner',assetType:'image'},
    {id:'paid-2',campaignName:'مشتری',headline:'مشتری',status:'pending',ownerCampaign:false,placement:'text_home',group:'banner',assetType:'image',budget:1000},
    {id:'edit-3',campaignName:'قدیم',headline:'تیتر قبلی',status:'paused',ownerCampaign:false,placement:'text_home',group:'banner',assetType:'image',budget:1000,edit:{revisionId:'revision-test',campaignName:'جدید',headline:'تیتر جدید',placements:['text_home','text_search'],budget:'2000',bid:2,skipAfter:0,body:'متن تازه',landingMode:'direct',clickMode:'tracked',buttons:[]}},
  ];
  let placements=[{placement:'text_home',asset:'text',group:'banner',label:'متنی اصلی',enabled:true,active:true,cpm:50000,minBudget:50000,durationSeconds:0},{placement:'text_search',asset:'text',group:'banner',label:'متنی جستجو',enabled:true,active:true,cpm:50000,minBudget:50000,durationSeconds:0},{placement:'pre_roll',asset:'video',group:'video',label:'ویدیو',dimensions:{width:1920,height:1080},enabled:true,active:true,cpm:50000,minBudget:50000,durationSeconds:15}];
  w.scrollTo = () => {};
  w.fetch = async (url, options={}) => {
    requests.push({url, ...options}); let data;
    if (url === '/api/admin/session') data = {csrfToken:'secret-csrf'};
    else if (url === '/api/admin/stats') data = {overview:{totals:{contents:0,pendingAds:1}}};
    else if (url === '/api/admin/ads/settings') data = {settings:{}, placements, groups:[{group:'video',label:'ویدیو'},{group:'banner',label:'بنر'}], policy:{}};
    else if (url === '/api/admin/ads/placements/pre_roll' && options.method === 'PATCH') { const enabled=JSON.parse(options.body).enabled; placements=placements.map(p=>p.placement==='pre_roll'?{...p,enabled,active:enabled}:p); data={placements}; }
    else if (url === '/api/admin/ads/dashboard') data = {totals:{},byGroup:[]};
    else if (url === '/api/admin/ads/campaigns' && options.method === 'POST') data = {campaign:{id:'new-owner'}};
    else if (url === '/api/admin/ads/campaigns') data = {items:campaigns};
    else if (url === '/api/admin/ads') data = {items:campaigns.map(c => ({public_id:c.id,campaign_name:c.campaignName,headline:c.headline,status:c.status,placement:c.placement,budget:c.budget}))};
    else if (String(url).startsWith('/api/admin/ads/campaigns/') && options.method === 'DELETE') {
      campaigns = campaigns.filter(c => c.id !== String(url).split('/').pop()); data = {deleted:true};
    } else if (url === '/api/admin/ads/campaigns/edit-3/edit-review' && options.method === 'POST') { campaigns.find(c=>c.id==='edit-3').edit=null; data={approved:true,status:'paused'};
    } else if (url === '/api/admin/ads/campaigns/paid-2/review' && options.method === 'POST') {
      const ad=campaigns.find(c=>c.id==='paid-2'); ad.status='rejected'; data={status:'rejected'};
    } else throw new Error(`unexpected ${url}`);
    return {ok:true,status:200,json:async()=>data};
  };
  w.eval(fs.readFileSync(path.join(root, '../frontend/campaign-date.js'), 'utf8'));
  w.eval(script);
  const wait = async fn => {for (let i=0;i<100;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,5));}throw new Error('UI did not reach expected state');};
  await wait(()=>view === 'adsettings' ? w.document.querySelector('[data-ad-tab="owner"]') : w.document.querySelector('[data-ad-delete="owner-1"]'));
  return {dom,w,wait,requests};
}

test('owner can cancel and then confirm their campaign deletion in settings', async () => {
  const {dom,w,wait,requests} = await setup();
  w.document.querySelector('[data-ad-tab="owner"]').click();
  w.document.querySelector('[data-ad-delete="owner-1"]').click();
  w.document.querySelector('.modal [data-close]').click();
  await new Promise(r=>setTimeout(r,20));
  assert.ok(!requests.some(r=>r.method==='DELETE'));
  w.document.querySelector('[data-ad-delete="owner-1"]').click();
  w.document.querySelector('.modal [data-confirm]').click();
  const deletion = await wait(()=>requests.find(r=>r.url==='/api/admin/ads/campaigns/owner-1' && r.method==='DELETE'));
  assert.equal(deletion.headers['X-CSRF-Token'],'secret-csrf');
  await wait(()=>!w.document.querySelector('[data-ad-delete="owner-1"]') && w.document.querySelector('[data-ad-tab="owner"]'));
  dom.window.close();
});

test('owner can delete a campaign from the main ads table', async () => {
  const {dom,w,wait,requests} = await setup('ads');
  w.document.querySelector('[data-ad-delete="owner-1"]').click();
  w.document.querySelector('.modal [data-confirm]').click();
  await wait(()=>requests.find(r=>r.url==='/api/admin/ads/campaigns/owner-1' && r.method==='DELETE'));
  await wait(()=>w.document.querySelector('[data-ad-delete="paid-2"]') && !w.document.querySelector('[data-ad-delete="owner-1"]'));
  dom.window.close();
});

test('the shared confirmation dialog permits rejecting a pending advertiser campaign', async () => {
  const {dom,w,wait,requests} = await setup();
  w.document.querySelector('[data-ad-tab="review"]').click();
  w.document.querySelector('[data-ad-review="rejected"]').click();
  w.document.querySelector('.modal [data-confirm]').click();
  const review = await wait(()=>requests.find(r=>r.url==='/api/admin/ads/campaigns/paid-2/review'));
  assert.equal(JSON.parse(review.body).status,'rejected');
  await wait(()=>w.document.querySelector('[data-ad-tab="review"]') && !w.document.querySelector('[data-ad-review="rejected"]'));
  dom.window.close();
});

test('owner selects creative type first, multiple slots and optional intermediate page', async () => {
  const {dom,w,wait,requests} = await setup();
  w.document.querySelector('[data-ad-tab="owner"]').click();
  const form=w.document.querySelector('#owner-ad-form');
  const type=form.querySelector('[name=creativeType]'); assert.equal(type.value,'');
  type.value='video'; type.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('[name=headline]').required,false);
  assert.match(form.querySelector('[data-owner-slot-type=video]').textContent,/۱[,٬]۹۲۰ × ۱[,٬]۰۸۰/);
  type.value='text'; type.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('[name=headline]').required,true);
  assert.equal(form.querySelectorAll('input[type=datetime-local]').length,0);
  assert.equal(form.querySelector('[data-owner-slot-type=text]').hidden,false);
  assert.equal(form.querySelector('[data-owner-slot-type=video]').hidden,true);
  form.querySelector('[value=text_home]').checked=true; form.querySelector('[value=text_search]').checked=true;
  const bid=form.querySelector('[name=bidMultiplier]'); assert.equal(bid.type,'range'); bid.value='2.5'; bid.dispatchEvent(new w.Event('input',{bubbles:true})); assert.match(form.querySelector('[data-owner-bid-value]').textContent,/۲٫۵/);
  const landing=form.querySelector('[name=landingMode]'); landing.value='intermediate'; landing.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('[data-owner-landing-fields]').hidden,false);
  form.querySelector('[name=telegramPostText]').value='توضیح واسط';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  const req=await wait(()=>requests.find(r=>r.url==='/api/admin/ads/campaigns' && r.method==='POST'));
  assert.deepEqual(JSON.parse(req.body.get('placements')),['text_home','text_search']);
  assert.equal(req.body.get('landingMode'),'intermediate'); assert.equal(req.body.get('telegramPostText'),'توضیح واسط');
  await new Promise(r=>setTimeout(r,30)); dom.window.close();
});

test('placement can be switched off, on, and remain enabled after loading settings again', async () => {
  const {dom,w,wait,requests}=await setup();
  w.document.querySelector('[data-ad-tab="settings"]').click();
  w.document.querySelector('[data-slot-toggle="pre_roll"]').click();
  await wait(()=>w.document.querySelector('[data-slot-toggle="pre_roll"]')?.getAttribute('aria-checked')==='false');
  w.document.querySelector('[data-slot-toggle="pre_roll"]').click();
  await wait(()=>w.document.querySelector('[data-slot-toggle="pre_roll"]')?.getAttribute('aria-checked')==='true');
  assert.deepEqual(requests.filter(r=>r.url==='/api/admin/ads/placements/pre_roll').map(r=>JSON.parse(r.body).enabled),[false,true]);
  w.location.hash='#/ads'; await wait(()=>w.document.querySelector('[data-ad-delete="owner-1"]'));
  w.location.hash='#/adsettings'; await wait(()=>w.document.querySelector('[data-ad-tab="settings"]'));
  w.document.querySelector('[data-ad-tab="settings"]').click();
  assert.equal(w.document.querySelector('[data-slot-toggle="pre_roll"]').getAttribute('aria-checked'),'true');
  dom.window.close();
});

test('owner sends optional Shamsi dates as ISO instants without native calendar inputs', async () => {
  const {dom,w,wait,requests}=await setup();
  w.document.querySelector('[data-ad-tab="owner"]').click();
  const form=w.document.querySelector('#owner-ad-form');
  form.querySelector('[name=creativeType]').value='video';
  form.querySelector('[name=creativeType]').dispatchEvent(new w.Event('change',{bubbles:true}));
  form.querySelector('[value=pre_roll]').checked=true;
  form.querySelector('[name=startsAtDate]').value='۱۴۰۵/۰۱/۰۱'; form.querySelector('[name=startsAtTime]').value='۱۴:۳۰';
  form.querySelector('[name=endsAtDate]').value='۱۴۰۵/۰۱/۰۲'; form.querySelector('[name=endsAtTime]').value='۱۵:۰۰';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  const req=await wait(()=>requests.find(r=>r.url==='/api/admin/ads/campaigns' && r.method==='POST'));
  assert.equal(req.body.get('startsAt'),w.CampaignDate.toDate('1405/01/01','14:30').toISOString());
  assert.equal(req.body.get('endsAt'),w.CampaignDate.toDate('1405/01/02','15:00').toISOString());
  assert.equal(req.body.has('startsAtDate'),false);
  await new Promise(resolve=>setTimeout(resolve,30)); dom.window.close();
});

test('review queue shows complete pending revision and approves exactly the shown revision', async () => {
  const {dom,w,wait,requests}=await setup();
  w.document.querySelector('[data-ad-tab=review]').click();
  const row=w.document.querySelector('[data-campaign=edit-3]');
  assert.match(row.textContent,/تیتر جدید/); assert.match(row.textContent,/متن تازه/); assert.match(row.textContent,/۲۰۰۰|2000/);
  assert.equal(row.querySelector('[data-ad-review]'),null);
  row.querySelector('[data-edit-review=approve]').click(); w.document.querySelector('.modal [data-confirm]').click();
  const req=await wait(()=>requests.find(r=>r.url==='/api/admin/ads/campaigns/edit-3/edit-review'));
  assert.deepEqual(JSON.parse(req.body),{revisionId:'revision-test',decision:'approve'});
  assert.equal(req.headers['X-CSRF-Token'],'secret-csrf');
  await wait(()=>!w.document.querySelector('[data-edit-review=approve]')); dom.window.close();
});
