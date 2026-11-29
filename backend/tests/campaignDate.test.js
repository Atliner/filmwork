'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../frontend/campaign-date.js');
const cal=globalThis.CampaignDate;
test('Persian dates accept Persian, Arabic and Latin digits and round-trip without timezone conversion errors', () => {
  const date=cal.toDate('۱۴۰۵/۰۱/۰۱','۱۴:۳۰');
  assert.deepEqual(cal.fromDate(date),{date:'1405/01/01',time:'14:30'});
  assert.equal(cal.toDate('۱۴۰۵۰۱۰۱','۱۴۳۰').getTime(),date.getTime());
  assert.equal(date.getFullYear(),2026); assert.equal(date.getMonth(),2); assert.equal(date.getDate(),21);
  assert.deepEqual(cal.fromDate(cal.toDate('١٤٠٣/١٢/٣٠','٠٩:٠٥')),{date:'1403/12/30',time:'09:05'});
  for (const bad of ['1404/12/30','1405/07/31','1405/00/01','1405/13/01','1405/01/32','1405/1']) assert.throws(()=>cal.toDate(bad,'10:00'));
  for (const bad of ['24:00','12:60','10','-1:00']) assert.throws(()=>cal.toDate('1405/01/01',bad));
});
test('conversion round-trips across a range of real local dates', () => {
  for (let t = Date.UTC(2020,0,1); t < Date.UTC(2036,0,1); t += 19 * 86400e3) {
    const original=new Date(t); original.setSeconds(0,0);
    const value=cal.fromDate(original);
    assert.equal(cal.toDate(value.date,value.time).getTime(),original.getTime());
  }
});
