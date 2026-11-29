/* Campaign input uses the Persian calendar and the viewer's local timezone.
 * API values remain ISO instants. No network or third-party date picker needed. */
(function (root) {
  'use strict';
  const localFormat = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year:'numeric', month:'numeric', day:'numeric' });
  const utcFormat = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year:'numeric', month:'numeric', day:'numeric', timeZone:'UTC' });
  function parts(format, date) {
    const result = {};
    for (const part of format.formatToParts(date)) if (['year','month','day'].includes(part.type)) result[part.type] = Number(part.value);
    return result;
  }
  function digits(value) {
    return String(value || '').replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x0660));
  }
  const pad = value => String(value).padStart(2, '0');
  function fromDate(date) {
    const p = parts(localFormat, date);
    return { date:`${p.year}/${pad(p.month)}/${pad(p.day)}`, time:`${pad(date.getHours())}:${pad(date.getMinutes())}` };
  }
  function toDate(rawDate, rawTime) {
    const dateText = digits(rawDate).trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1/$2/$3');
    const timeText = digits(rawTime).trim().replace(/^(\d{2})(\d{2})$/, '$1:$2');
    const dateMatch = /^(\d{4})\s*[\/-]\s*(\d{1,2})\s*[\/-]\s*(\d{1,2})$/.exec(dateText);
    const timeMatch = /^(\d{1,2})\s*:\s*(\d{2})$/.exec(timeText);
    if (!dateMatch || !timeMatch) throw new Error('تاریخ شمسی را به‌شکل ۱۴۰۵/۰۱/۰۱ و ساعت را به‌شکل ۱۴:۳۰ وارد کنید.');
    const [, y, m, d] = dateMatch.map(Number), [, hour, minute] = timeMatch.map(Number);
    if (y < 1200 || y > 1600 || m < 1 || m > 12 || d < 1 || d > 31 || hour > 23 || minute > 59) throw new Error('تاریخ یا ساعت معتبر نیست.');
    const desired = y * 10000 + m * 100 + d;
    let low = Math.floor(Date.UTC(y + 621, 0, 1) / 86400000), high = Math.floor(Date.UTC(y + 623, 0, 1) / 86400000);
    while (low <= high) {
      const mid = Math.floor((low + high) / 2), g = new Date(mid * 86400000 + 12 * 3600000);
      const p = parts(utcFormat, g), current = p.year * 10000 + p.month * 100 + p.day;
      if (current < desired) low = mid + 1;
      else if (current > desired) high = mid - 1;
      else {
        const result = new Date(g.getUTCFullYear(), g.getUTCMonth(), g.getUTCDate(), hour, minute, 0, 0);
        // Reject nonexistent local times (e.g. DST jumps) instead of silently changing them.
        if (result.getFullYear() !== g.getUTCFullYear() || result.getMonth() !== g.getUTCMonth() || result.getDate() !== g.getUTCDate() || result.getHours() !== hour || result.getMinutes() !== minute) throw new Error('این ساعت در منطقهٔ زمانی دستگاه معتبر نیست.');
        return result;
      }
    }
    throw new Error('تاریخ شمسی معتبر نیست.');
  }
  function field(name, label, required, inputClass) {
    const req = required ? ' required' : '';
    return `<div class="campaign-date-field"><span class="campaign-date-label">${label} · شمسی${required ? '' : ' (اختیاری)'}</span><div class="campaign-date-inputs" dir="ltr"><input class="${inputClass}" name="${name}Date" type="text" inputmode="numeric" autocomplete="off" placeholder="۱۴۰۵/۰۱/۰۱" aria-label="تاریخ ${label} شمسی"${req}><input class="${inputClass}" name="${name}Time" type="text" inputmode="numeric" autocomplete="off" placeholder="۱۴:۳۰" aria-label="ساعت ${label}"${req}></div></div>`;
  }
  function set(form, name, value) {
    const v = fromDate(value);
    form.elements[`${name}Date`].value = v.date; form.elements[`${name}Time`].value = v.time;
  }
  function read(form, name, optional) {
    const date = form.elements[`${name}Date`].value.trim(), time = form.elements[`${name}Time`].value.trim();
    if (optional && !date && !time) return null;
    return toDate(date, time).toISOString();
  }
  root.CampaignDate = { fromDate, toDate, field, set, read };
})(typeof window !== 'undefined' ? window : globalThis);
