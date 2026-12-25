'use strict';
const crypto = require('crypto');
const { query, withTransaction } = require('../config/db');
const { assert } = require('../lib/errors');
const { normalizeBid } = require('./adCompetition');
const { parsePlacements } = require('./adPlacements');
const { adPolicy, placementMeta } = require('./adSettings');

function decode(value) { return typeof value === 'string' ? JSON.parse(value) : value; }

async function submit(publicId, userId, existing, input) {
  const revisionId = crypto.randomUUID();
  // Only store the normalized allowlisted fields. No user supplied local path is accepted.
  const payload = {
    placements:input.placements, campaignName:input.campaignName, headline:input.headline, body:input.body,
    budget:input.budget, startsAt:input.startsAt.toISOString(), endsAt:input.endsAt.toISOString(),
    skipAfter:input.skipAfter, targetUrl:input.targetUrl, clickMode:input.clickMode, landingMode:input.landingMode,
    buttons:input.buttons, telegramPostText:input.telegramPostText, creativeUrl:input.creativeUrl,
    assetType:input.assetType, creativeLocalPath:input.creativeLocalPath, bid:input.bid, targeting:input.targeting,
  };
  await withTransaction(async connection => {
    const [rows] = await connection.execute('SELECT * FROM ads WHERE public_id=:id AND advertiser_id=:userId AND owner_campaign=FALSE AND deleted_at IS NULL FOR UPDATE',{id:publicId,userId});
    const ad=rows[0];
    assert(ad,404,'AD_NOT_FOUND','کمپین پیدا نشد.');
    assert(['active','paused','pending'].includes(ad.status),409,'CAMPAIGN_NOT_EDITABLE','کمپین پایان‌یافته یا ردشده قابل ویرایش نیست.');
    assert(ad.creative_url === existing.creative_url && ad.placement === existing.placement && ad.creative_local_path === existing.creative_local_path,409,'CAMPAIGN_CHANGED','کمپین تغییر کرده است؛ صفحه را تازه و دوباره تلاش کنید.');
    const [prior] = await connection.execute('SELECT revision_id FROM ad_campaign_edits WHERE ad_id=:id FOR UPDATE',{id:ad.id});
    assert(!prior.length,409,'EDIT_PENDING','درخواست ویرایش قبلی هنوز در انتظار بررسی است.');
    const [numbers]=await connection.execute('SELECT CAST(:budget AS DECIMAL(20,5)) >= spent AS sufficient FROM ads WHERE id=:id',{budget:payload.budget,id:ad.id});
    assert(numbers[0].sufficient,422,'BUDGET_BELOW_SPENT','بودجه نمی‌تواند کمتر از هزینهٔ مصرف‌شده باشد.');
    await connection.execute('INSERT INTO ad_campaign_edits (ad_id, revision_id, payload) VALUES (:id,:revision,:payload)',{id:ad.id,revision:revisionId,payload:JSON.stringify(payload)});
    await connection.execute("UPDATE ads SET status=IF(status='active','paused',status),review_note=NULL WHERE id=:id",{id:ad.id});
  },{isolationLevel:'READ COMMITTED'});
  return { revisionId, status:'pending_review' };
}

async function cancel(publicId, userId, revisionId) {
  const result = await withTransaction(async connection => {
    const [ads]=await connection.execute('SELECT * FROM ads WHERE public_id=:id AND advertiser_id=:userId AND owner_campaign=FALSE AND deleted_at IS NULL FOR UPDATE',{id:publicId,userId});
    assert(ads[0],404,'AD_NOT_FOUND','کمپین پیدا نشد.');
    const ad=ads[0];
    const [rows]=await connection.execute('SELECT revision_id,payload FROM ad_campaign_edits WHERE ad_id=:id FOR UPDATE',{id:ad.id});
    assert(rows[0] && rows[0].revision_id===revisionId,409,'EDIT_CHANGED','درخواست تغییر کرده است؛ صفحه را تازه کنید.');
    const payload=decode(rows[0].payload);
    await connection.execute('DELETE FROM ad_campaign_edits WHERE ad_id=:id',{id:ad.id});
    return { localPath:payload.creativeLocalPath !== ad.creative_local_path ? payload.creativeLocalPath : null };
  },{isolationLevel:'READ COMMITTED'});
  if (result.localPath) await require('./adPlatform').deleteCreativeFile(result.localPath);
  return {cancelled:true};
}

async function review(publicId, revisionId, decision, note) {
  const policy=adPolicy(await require('./adPlatform').readSettings());
  const outcome=await withTransaction(async connection => {
    const [ads]=await connection.execute('SELECT *, CAST(budget AS CHAR) AS budget_exact, CAST(spent AS CHAR) AS spent_exact FROM ads WHERE public_id=:id AND deleted_at IS NULL FOR UPDATE',{id:publicId});
    const ad=ads[0]; assert(ad && !ad.owner_campaign,404,'AD_NOT_FOUND','کمپین پیدا نشد.');
    const [rows]=await connection.execute('SELECT revision_id,payload FROM ad_campaign_edits WHERE ad_id=:id FOR UPDATE',{id:ad.id});
    assert(rows[0] && rows[0].revision_id === revisionId,409,'EDIT_CHANGED','درخواست ویرایش تغییر کرده است؛ صفحه را تازه کنید.');
    const p=decode(rows[0].payload);
    assert(['active','paused','pending'].includes(ad.status),409,'CAMPAIGN_NOT_EDITABLE','وضعیت کمپین اجازهٔ بررسی این ویرایش را نمی‌دهد.');
    if (decision === 'reject') {
      await connection.execute('DELETE FROM ad_campaign_edits WHERE ad_id=:id',{id:ad.id});
      await connection.execute('UPDATE ads SET review_note=:note,reviewed_at=UTC_TIMESTAMP(3) WHERE id=:id',{id:ad.id,note:note || 'ویرایش رد شد؛ نسخهٔ قبلی حفظ شد.'});
      return {status:ad.status, rejected:true, localPath:p.creativeLocalPath !== ad.creative_local_path ? p.creativeLocalPath : null};
    }
    const placements=parsePlacements(p), bid=normalizeBid(p.bid,placements[0],policy.maxPriorityMultiplier);
    assert(new Date(p.endsAt).getTime()>Date.now(),422,'CAMPAIGN_EXPIRED','زمان پایان درخواست گذشته است؛ درخواست را رد کنید تا تبلیغ‌دهنده تاریخ را اصلاح کند.');
    const rates = new Map();
    for (const placement of [...placements].sort()) {
      const [slots]=await connection.execute('SELECT CAST(price_per_thousand AS CHAR) AS price, (CAST(:budget AS DECIMAL(20,5)) >= minimum_budget) AS sufficient FROM ad_placement_prices WHERE placement=:placement AND is_enabled=TRUE AND is_active=TRUE FOR UPDATE',{placement,budget:p.budget});
      assert(slots[0],422,'PLACEMENT_UNAVAILABLE','یکی از جایگاه‌های درخواست غیرفعال است.');
      assert(slots[0].sufficient,422,'BUDGET_TOO_LOW','بودجه کمتر از حداقل یکی از جایگاه‌هاست.');
      rates.set(placement,slots[0].price);
    }
    const [amounts]=await connection.execute(`SELECT CAST(CAST(:budget AS DECIMAL(20,5))-budget AS CHAR) AS delta,
      CAST(:budget AS DECIMAL(20,5)) >= spent AS sufficient FROM ads WHERE id=:id`,{budget:p.budget,id:ad.id});
    assert(amounts[0].sufficient,422,'BUDGET_BELOW_SPENT','بودجه کمتر از هزینهٔ مصرف‌شده است.');
    const delta=amounts[0].delta;
    const [wallets]=await connection.execute('SELECT user_id FROM advertiser_wallets WHERE user_id=:userId FOR UPDATE',{userId:ad.advertiser_id});
    assert(wallets[0],409,'WALLET_NOT_FOUND','کیف پول تبلیغ‌دهنده موجود نیست.');
    if (Number(delta) !== 0) {
      const [updated]=await connection.execute('UPDATE advertiser_wallets SET balance=balance-CAST(:delta AS DECIMAL(20,5)) WHERE user_id=:userId AND balance >= GREATEST(CAST(:delta AS DECIMAL(20,5)),0)',{delta,userId:ad.advertiser_id});
      assert(updated.affectedRows===1,409,'INSUFFICIENT_BALANCE','موجودی تبلیغ‌دهنده برای افزایش بودجه کافی نیست.');
      const [balance]=await connection.execute('SELECT CAST(balance AS CHAR) AS balance FROM advertiser_wallets WHERE user_id=:userId',{userId:ad.advertiser_id});
      await connection.execute(`INSERT INTO wallet_transactions (user_id,ad_id,transaction_type,amount,balance_after,reference)
        VALUES (:userId,:adId,:type,ABS(CAST(:delta AS DECIMAL(20,5))),:balance,:reference)`,{userId:ad.advertiser_id,adId:ad.id,type:Number(delta)>0?'campaign_reserve':'refund',delta,balance:balance[0].balance,reference:`campaign-edit:${revisionId}`});
    }
    await connection.execute('DELETE FROM ad_campaign_placements WHERE ad_id=:id',{id:ad.id});
    for (const placement of placements) await connection.execute(`INSERT INTO ad_campaign_placements (ad_id,placement,unit_price,bid_multiplier) VALUES (:id,:placement,ROUND(:price * :bid,2),:bid)`,{id:ad.id,placement,price:rates.get(placement),bid});
    await connection.execute(`UPDATE ads SET campaign_name=:name,headline=:headline,body=:body,placement=:placement,asset_type=:asset,
      creative_url=:creative,creative_local_path=:localPath,target_url=:target,telegram_click_mode=:clickMode,landing_mode=:landingMode,
      telegram_post_text=:post,telegram_buttons=:buttons,targeting=:targeting,budget=:budget,unit_price=ROUND(:price * :bid,2),bid_multiplier=:bid,
      skip_after_seconds=:skipAfter,duration_seconds=:duration,starts_at=:starts,ends_at=:ends,status='paused',creative_revision=creative_revision+1,review_note=:note,reviewed_at=UTC_TIMESTAMP(3) WHERE id=:id`,{
      id:ad.id,name:p.campaignName,headline:p.headline,body:p.body,placement:placements[0],asset:p.assetType,creative:p.creativeUrl,localPath:p.creativeLocalPath,
      target:p.targetUrl,clickMode:p.clickMode,landingMode:p.landingMode,post:p.telegramPostText,buttons:JSON.stringify(p.buttons),targeting:p.targeting,budget:p.budget,
      price:rates.get(placements[0]),bid,skipAfter:p.skipAfter,duration:placementMeta(placements[0]).group === 'banner' ? policy.defaultBannerDuration : policy.defaultVideoDuration,
      starts:new Date(p.startsAt),ends:new Date(p.endsAt),note:note || 'ویرایش تأیید شد؛ کمپین متوقف است.'});
    await connection.execute('DELETE FROM ad_campaign_edits WHERE ad_id=:id',{id:ad.id});
    return {status:'paused',approved:true,localPath:ad.creative_local_path !== p.creativeLocalPath ? ad.creative_local_path : null};
  },{isolationLevel:'READ COMMITTED'});
  if(outcome.localPath) await require('./adPlatform').deleteCreativeFile(outcome.localPath);
  delete outcome.localPath;
  return outcome;
}
module.exports={submit,cancel,review,decode};
