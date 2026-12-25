'use strict';

const crypto = require('crypto');
const { query, withTransaction } = require('../config/db');
const { AppError, assert } = require('../lib/errors');

/**
 * Referral ("invite a friend") program.
 *
 * Psychology used deliberately, and honestly:
 *   - Progress framing: one step away from a rewarded friend (goal gradient).
 *   - Social proof: how many friends joined from this link.
 *   - Reciprocity: the friend starts with the same welcome credit.
 *   - Loss aversion: nothing expires, so the invite never feels wasted.
 *
 * Rewards are a wallet credit for the advertiser hub. They are capped by the
 * `referral.reward_amount` site setting (0 disables the payout while keeping the
 * tracker). Every invitee can be rewarded exactly once; the unique key on
 * referral_rewards.invitee_id makes double credit impossible even under races.
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I: easy to read aloud
const DEMO = { codes: new Map(), rewards: [], attributed: new Set() };

function demoMode() {
  return process.env.DEMO_DATA === '1' && process.env.NODE_ENV !== 'production';
}

function newCode() {
  const bytes = crypto.randomBytes(8);
  let code = 'VZ';
  for (let index = 0; index < 7; index += 1) code += ALPHABET[bytes[index] % ALPHABET.length];
  return code;
}

function normalizeCode(value) {
  return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

async function ensureCode(userId) {
  if (demoMode()) {
    const key = String(userId);
    if (!DEMO.codes.has(key)) DEMO.codes.set(key, newCode());
    return DEMO.codes.get(key);
  }
  const rows = await query('SELECT referral_code FROM users WHERE id = :id LIMIT 1', { id: userId });
  if (rows[0]?.referral_code) return rows[0].referral_code;
  // Generate, retry on a unique-key collision (rare), persist once.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = newCode();
    try {
      await query('UPDATE users SET referral_code = :code WHERE id = :id AND referral_code IS NULL', { code, id: userId });
      const stored = await query('SELECT referral_code FROM users WHERE id = :id LIMIT 1', { id: userId });
      if (stored[0]?.referral_code) return stored[0].referral_code;
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    }
  }
  throw new AppError(503, 'REFERRAL_CODE_UNAVAILABLE', 'ساخت کد دعوت ممکن نشد؛ دوباره تلاش کنید.');
}

/**
 * Binds a brand-new account to its inviter. Called once from the login code
 * flow when the account was created (or has never logged in before).
 * The inviter cannot be the invitee and chains beyond one level are not rewarded.
 */
async function bindInviter(inviteeId, code) {
  const normalized = normalizeCode(code);
  if (!normalized) return null;
  if (demoMode()) {
    const inviterEntry = [...DEMO.codes.entries()].find(([, value]) => value === normalized);
    if (!inviterEntry || inviterEntry[0] === String(inviteeId)) return null;
    if (DEMO.attributed.has(String(inviteeId))) return null; // already attributed
    DEMO.attributed.add(String(inviteeId));
    DEMO.rewards.push({ referrerId: inviterEntry[0], inviteeId: String(inviteeId) });
    return { referrerId: inviterEntry[0] };
  }
  return withTransaction(async (connection) => {
    const [inviters] = await connection.execute(
      'SELECT id, status FROM users WHERE referral_code = :code LIMIT 1 FOR UPDATE',
      { code: normalized },
    );
    const inviter = inviters[0];
    if (!inviter || inviter.status !== 'active' || String(inviter.id) === String(inviteeId)) return null;
    const [invitees] = await connection.execute(
      'SELECT id, referred_by FROM users WHERE id = :id FOR UPDATE',
      { id: inviteeId },
    );
    if (!invitees[0] || invitees[0].referred_by) return null; // already attributed
    await connection.execute('UPDATE users SET referred_by = :inviter WHERE id = :id', { inviter: inviter.id, id: inviteeId });
    return { referrerId: inviter.id };
  }, { isolationLevel: 'READ COMMITTED' });
}

/**
 * Credits the inviter once the invited account becomes real (first successful
 * login). Safe to call repeatedly: the ledger's unique key is the guard.
 */
async function settleReward(inviteeId, rewardAmount) {
  if (demoMode()) {
    const entry = DEMO.rewards.find((row) => row.inviteeId === String(inviteeId));
    if (!entry || entry.settled) return null;
    entry.settled = true;
    return { referrerId: entry.referrerId, reward: rewardAmount };
  }
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      'SELECT id, referred_by, referral_rewarded_at FROM users WHERE id = :id FOR UPDATE',
      { id: inviteeId },
    );
    const invitee = rows[0];
    if (!invitee?.referred_by || invitee.referral_rewarded_at) return null;
    const [existing] = await connection.execute('SELECT id FROM referral_rewards WHERE invitee_id = :id LIMIT 1', { id: inviteeId });
    if (existing[0]) {
      await connection.execute('UPDATE users SET referral_rewarded_at = UTC_TIMESTAMP(3) WHERE id = :id', { id: inviteeId });
      return null;
    }
    await connection.execute(
      'INSERT INTO referral_rewards (referrer_id, invitee_id, reward_days) VALUES (:referrer, :invitee, 0)',
      { referrer: invitee.referred_by, invitee: inviteeId },
    );
    await connection.execute('UPDATE users SET referral_rewarded_at = UTC_TIMESTAMP(3) WHERE id = :id', { id: inviteeId });
    if (rewardAmount > 0) {
      await connection.execute(
        'INSERT INTO advertiser_wallets (user_id, balance) VALUES (:id, 0) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)',
        { id: invitee.referred_by },
      );
      const [wallets] = await connection.execute('SELECT balance FROM advertiser_wallets WHERE user_id = :id FOR UPDATE', { id: invitee.referred_by });
      const balance = Number(wallets[0].balance) + Number(rewardAmount);
      await connection.execute('UPDATE advertiser_wallets SET balance = :balance WHERE user_id = :id', { balance, id: invitee.referred_by });
      await connection.execute(
        `INSERT INTO wallet_transactions (user_id, transaction_type, amount, balance_after, reference)
         VALUES (:id, 'credit', :amount, :balance, :reference)`,
        { id: invitee.referred_by, amount: rewardAmount, balance, reference: `referral:${inviteeId}:${crypto.randomUUID().slice(0, 8)}` },
      );
    }
    return { referrerId: String(invitee.referred_by), reward: rewardAmount };
  }, { isolationLevel: 'READ COMMITTED' });
}

async function summary(userId) {
  const code = await ensureCode(userId);
  let invited = 0;
  let rewarded = 0;
  if (demoMode()) {
    const mine = DEMO.rewards.filter((row) => row.referrerId === String(userId));
    invited = mine.length;
    rewarded = mine.filter((row) => row.settled).length;
  } else {
    const [counts] = await query(
      `SELECT
         (SELECT COUNT(*) FROM users u WHERE u.referred_by = :id) AS invited,
         (SELECT COUNT(*) FROM referral_rewards r WHERE r.referrer_id = :id) AS rewarded`,
      { id: userId },
    );
    invited = Number(counts.invited || 0);
    rewarded = Number(counts.rewarded || 0);
  }
  return { code, invited, rewarded };
}

module.exports = { ensureCode, bindInviter, settleReward, summary, normalizeCode, newCode };
