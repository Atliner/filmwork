'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'frontend/app.js'), 'utf8');
async function boot({ profileError = false } = {}) {
  const dom = new JSDOM(html, { url:'https://example.com/#/advertiser', runScripts:'outside-only', pretendToBeVisual:true });
  const w = dom.window, requests = []; w.scrollTo = () => {}; w.confirm = () => true;
  w.localStorage.setItem('filmwork_session', 'test-token');
  const placements = [
    { placement:'pre_roll',group:'video',asset:'video',label:'پیش از پخش',dimensions:{width:1920,height:1080},cpm:50000,currency:'IRR' },
    { placement:'video_download',group:'video',asset:'video',label:'قبل از دانلود',dimensions:{width:1920,height:1080},responsiveDimensions:{mobile:{width:1080,height:1920},desktop:{width:1920,height:1080}},cpm:50000,currency:'IRR' },
    { placement:'banner_home',group:'banner',asset:'image',label:'بنر اصلی',dimensions:{width:1200,height:200},cpm:50000,currency:'IRR' },
    { placement:'text_home',group:'banner',asset:'text',label:'متنی صفحه اصلی',cpm:50000,currency:'IRR' },
    { placement:'text_search',group:'banner',asset:'text',label:'متنی جستجو',cpm:40000,currency:'IRR' },
    { placement:'link_file_button',group:'link',asset:'link',label:'دکمه ربات',cpm:50000,currency:'IRR' },
  ];
  let campaigns = [{id:'one',name:'کمپین من',headline:'آگهی',status:'active',placement:'text_home',placements:['text_home'],assetType:'image',budget:1000,budgetExact:'1000.00000',spent:50,impressions:2,clicks:1,startsAt:'2026-04-01T10:00:00Z',endsAt:'2030-04-01T10:00:00Z',body:'متن قدیمی',landingMode:'intermediate',targetUrl:'https://example.com',bidMultiplier:2,telegramButtons:[{text:'اول',url:'https://example.com/1'},{text:'دوم',url:'https://example.com/2'}]}];
  w.fetch = async (url, options = {}) => {
    requests.push({url:String(url), options}); let data;
    if (url === '/api/config') data = {player:{enabled:true}, placementPrices:placements,maxPriorityMultiplier:4};
    else if (url === '/api/me') data = {user:{id:'1',accountName:'آزمایش'}};
    else if (url === '/api/advertiser/profile' && profileError) return {ok:false,status:503,json:async () => ({error:{message:'ساختار پایگاه دادهٔ تبلیغات کامل نیست',code:'AD_SCHEMA_UNAVAILABLE',requestId:'12345678-1234-4123-8123-123456789abc'}})};
    else if (url === '/api/advertiser/profile') data = {wallet:{balance:1000,currency:'IRR'}, analytics:{},campaigns};
    else if (url === '/api/advertiser/campaigns' && options.method === 'POST') data = {campaign:{id:'new'}};
    else if (url === '/api/advertiser/campaigns/one/edit' && options.method === 'POST') { campaigns[0].status='paused'; campaigns[0].edit={revisionId:'revision-1'}; data={revisionId:'revision-1'}; }
    else if (url === '/api/advertiser/campaigns/one/edit/revision-1' && options.method === 'DELETE') { campaigns[0].edit=null; data={cancelled:true}; }
    else if (url === '/api/advertiser/campaigns/one' && options.method === 'DELETE') { campaigns = []; data = {deleted:true}; }
    else throw Error('Unexpected '+url);
    return {ok:true,status:200,json:async () => data};
  };
  w.eval(fs.readFileSync(path.join(root, 'frontend/campaign-date.js'), 'utf8'));
  w.eval(script);
  async function wait(fn) { for (let i=0;i<100;i++) { const value = fn(); if (value) return value; await new Promise(r=>setTimeout(r,5)); } throw Error('UI not ready'); }
  await wait(() => profileError ? w.document.body.textContent.includes('شناسه پیگیری') : w.document.querySelector('#campaign-form'));
  return {dom,w,wait,requests};
}
test('advertiser chooses text without a creative URL and can delete their campaign', async () => {
  const {dom,w,wait,requests} = await boot();
  assert.equal(w.document.querySelector('.placement-map'), null);
  const type = w.document.querySelector('[name="creativeType"]');
  type.value = 'text'; type.dispatchEvent(new w.Event('change', {bubbles:true}));
  assert.equal(w.document.querySelector('[data-slot-type="text"]').hidden, false);
  assert.equal(w.document.querySelector('[data-slot-type="video"]').hidden, true);
  assert.equal(w.document.querySelector('[data-creative-field]').hidden, true);
  assert.equal(w.document.querySelector('[name="creativeUrl"]').required, false);
  assert.equal(w.document.querySelector('[name="headline"]').required, true);
  assert.equal(w.document.querySelectorAll('input[type=datetime-local]').length,0);
  assert.match(w.document.querySelector('[name=startsAtDate]').value,/^14/);
  const bid=w.document.querySelector('[name="bidMultiplier"]'); assert.equal(bid.type,'range'); assert.equal(bid.min,'1'); assert.equal(bid.max,'4');
  bid.value='2.5'; bid.dispatchEvent(new w.Event('input',{bubbles:true})); assert.match(w.document.querySelector('[data-bid-value]').textContent,/۲٫۵/);
  type.value='image'; type.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(w.document.querySelector('[name=headline]').required,false);
  assert.match(w.document.querySelector('[data-slot-type=image]').textContent,/۱٬۲۰۰ × ۲۰۰/);
  type.value = 'link'; type.dispatchEvent(new w.Event('change', {bubbles:true}));
  assert.equal(w.document.querySelector('[data-telegram-mode]').hidden, false);
  assert.equal(w.document.querySelector('[data-bid-field]').hidden, true);
  assert.equal(w.document.querySelector('[name="targetUrl"]').required, true);
  assert.equal(w.document.querySelector('[data-creative-field]').hidden, true);
  w.document.querySelector('[data-campaign-delete="one"]').click();
  await wait(() => requests.find((req) => req.url === '/api/advertiser/campaigns/one' && req.options.method === 'DELETE'));
  await wait(() => !w.document.querySelector('[data-campaign-delete="one"]') && w.document.querySelector('#campaign-form'));
  await new Promise((resolve) => setTimeout(resolve, 40));
  dom.window.close();
});

test('responsive full-screen placements show exact mobile/desktop formats and targeting options', async () => {
  const {dom,w}=await boot();
  const form=w.document.querySelector('#campaign-form');
  const type=form.querySelector('[name=creativeType]'); type.value='video'; type.dispatchEvent(new w.Event('change',{bubbles:true}));
  const card=form.querySelector('[value=video_download]').closest('[data-slot-type]');
  assert.match(card.textContent,/۱٬۰۸۰ × ۱٬۹۲۰/);
  assert.match(card.textContent,/۱٬۹۲۰ × ۱٬۰۸۰/);
  form.querySelector('[value=video_download]').checked=true;
  form.querySelector('[value=video_download]').dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('[data-responsive-ad-fields]').hidden,false);
  form.elements.deviceTarget.value='android'; form.elements.deviceTarget.dispatchEvent(new w.Event('change',{bubbles:true}));
  form.elements.mobileCreativeUrl.value='https://cdn.example/android.mp4';
  form.elements.mobileCreativeUrl.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(form.elements.creativeUrl.required,false);
  dom.window.close();
});

test('advertiser sees a safe request identifier for server failures', async () => {
  const {dom,w} = await boot({profileError:true});
  assert.match(w.document.body.textContent, /ساختار پایگاه دادهٔ تبلیغات کامل نیست/);
  assert.match(w.document.body.textContent, /12345678-1234-4123-8123-123456789abc/);
  dom.window.close();
});

test('one form submits multiple compatible placements and a single shared budget, with optional landing page', async () => {
  const {dom,w,wait,requests} = await boot();
  const form = w.document.querySelector('#campaign-form');
  const type = form.querySelector('[name=creativeType]'); type.value='text'; type.dispatchEvent(new w.Event('change',{bubbles:true}));
  form.querySelector('[value=text_home]').checked = true; form.querySelector('[value=text_search]').checked = true;
  const landing=form.querySelector('[name=landingMode]');
  assert.equal(form.querySelector('[data-landing-fields]').hidden, true);
  landing.value='intermediate'; landing.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('[data-landing-fields]').hidden, false);
  form.querySelector('[name=campaignName]').value='کمپین آزمایش'; form.querySelector('[name=headline]').value='آگهی آزمایش';
  form.querySelector('[name=bidMultiplier]').value='2.25'; form.querySelector('[name=budget]').value='100000'; form.querySelector('[name=telegramPostText]').value='صفحهٔ واسط';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  const req = await wait(()=>requests.find(r=>r.url==='/api/advertiser/campaigns' && r.options.method==='POST'));
  const body=JSON.parse(req.options.body); assert.ok(!Number.isNaN(Date.parse(body.startsAt))); assert.ok(!Number.isNaN(Date.parse(body.endsAt))); assert.deepEqual(body.placements,['text_home','text_search']);
  assert.equal(body.budget,'100000'); assert.equal(body.bidMultiplier,'2.25'); assert.equal(body.landingMode,'intermediate'); assert.equal(body.telegramPostText,'صفحهٔ واسط');
  await new Promise(resolve=>setTimeout(resolve,30)); dom.window.close();
});

test('Shamsi campaign inputs validate before sending and preserve the local instant', async () => {
  const {dom,w,wait,requests} = await boot();
  const form=w.document.querySelector('#campaign-form'), type=form.querySelector('[name=creativeType]');
  type.value='image'; type.dispatchEvent(new w.Event('change',{bubbles:true}));
  form.querySelector('[value=banner_home]').checked=true;
  form.querySelector('[name=startsAtDate]').value='۱۴۰۴/۱۲/۳۰'; form.querySelector('[name=startsAtTime]').value='۱۴۳۰';
  form.querySelector('[name=endsAtDate]').value='۱۴۰۵۰۱۰۲'; form.querySelector('[name=endsAtTime]').value='۱۶۰۰';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(requests.some(r=>r.url==='/api/advertiser/campaigns' && r.options.method==='POST'),false);
  form.querySelector('[name=startsAtDate]').value='۱۴۰۵۰۱۰۱';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  const req=await wait(()=>requests.find(r=>r.url==='/api/advertiser/campaigns' && r.options.method==='POST'));
  const payload=JSON.parse(req.options.body);
  assert.equal(payload.startsAt,w.CampaignDate.toDate('۱۴۰۵/۰۱/۰۱','۱۴:۳۰').toISOString());
  assert.equal(payload.endsAt,w.CampaignDate.toDate('۱۴۰۵/۰۱/۰۲','۱۶:۰۰').toISOString());
  assert.equal('startsAtDate' in payload,false);
  await new Promise(resolve=>setTimeout(resolve,30)); dom.window.close();
});

test('editing prefills all fields and submits a revision, with resume disabled until review', async () => {
  const {dom,w,wait,requests}=await boot();
  w.document.querySelector('[data-campaign-edit=one]').click();
  const form=w.document.querySelector('#campaign-form');
  assert.equal(form.dataset.editId,'one');
  assert.equal(form.elements.creativeType.value,'text'); assert.equal(form.querySelector('[value=text_home]').checked,true);
  assert.equal(form.elements.budget.value,'1000'); assert.equal(form.elements.body.value,'متن قدیمی');
  assert.equal(form.querySelectorAll('[data-extra-button]').length,2);
  form.elements.headline.value='تیتر جدید'; form.elements.budget.value='1100';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  const req=await wait(()=>requests.find(r=>r.url==='/api/advertiser/campaigns/one/edit' && r.options.method==='POST'));
  const body=req.options.body;
  assert.equal(body.get('headline'),'تیتر جدید'); assert.equal(body.get('budget'),'1100');
  assert.deepEqual(JSON.parse(body.get('placements')),['text_home']);
  assert.deepEqual(JSON.parse(body.get('telegramButtons')),[{text:'اول',url:'https://example.com/1'},{text:'دوم',url:'https://example.com/2'}]);
  await wait(()=>w.document.querySelector('[data-edit-cancel=one]'));
  assert.equal(w.document.querySelector('[data-campaign-status]'),null);
  w.document.querySelector('[data-edit-cancel=one]').click();
  await wait(()=>requests.find(r=>r.url==='/api/advertiser/campaigns/one/edit/revision-1' && r.options.method==='DELETE'));
  await wait(()=>w.document.querySelector('[data-campaign-edit=one]'));
  dom.window.close();
});
