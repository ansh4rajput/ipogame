/**
 * Development seed — 100% synthetic data. Never run against production.
 * Usage: npm run db:seed            (refuses if data exists)
 *        npm run db:seed -- --reset (wipes all tables first)
 */
import { config } from 'dotenv';
import { resolve } from 'node:path';
config({ path: resolve(__dirname, '../../../.env') });

import { PrismaClient, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHmac, randomUUID } from 'node:crypto';
import { DEFAULT_CRITERIA, computeScore } from '@ipo/shared';

const prisma = new PrismaClient();
const COUNT = Number(process.env.SEED_INVESTOR_COUNT || 50);

// Deterministic pseudo-random generator so every seed run produces the same data.
let state = 20261210;
const rnd = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const L = (rupees: number) => BigInt(Math.round(rupees * 100));
const day = (offset: number) => {
  const d = new Date();
  d.setHours(10, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
};

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Krishna', 'Ishaan', 'Rohan', 'Ananya', 'Diya', 'Saanvi', 'Aadhya', 'Kavya', 'Isha', 'Meera', 'Pooja', 'Riya', 'Neha', 'Harsh', 'Kunal', 'Nikhil', 'Pranav', 'Yash', 'Tanvi', 'Shruti', 'Nidhi', 'Komal', 'Bhavna', 'Dhruv', 'Manav', 'Jay', 'Parth', 'Hetal', 'Khushi', 'Mitali', 'Rahul', 'Sneha', 'Varun'];
const LAST = ['Patel', 'Shah', 'Mehta', 'Desai', 'Joshi', 'Trivedi', 'Pandya', 'Bhatt', 'Parikh', 'Modi', 'Chauhan', 'Rao', 'Iyer', 'Nair', 'Reddy', 'Sharma', 'Verma', 'Gupta', 'Agarwal', 'Kulkarni', 'Jain', 'Thakkar', 'Soni', 'Vyas', 'Dave'];
const CITIES = ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Mehsana', 'Gandhinagar', 'Mumbai', 'Pune', 'Bengaluru', 'Hyderabad'];
const BANKS = [
  { name: 'State Bank of India', ifsc: 'SBIN', upi: 'oksbi' },
  { name: 'HDFC Bank', ifsc: 'HDFC', upi: 'okhdfcbank' },
  { name: 'Indian Overseas Bank', ifsc: 'IOBA', upi: 'iob' },
  { name: 'The Mehsana Urban Co-operative Bank', ifsc: 'MSNU', upi: 'mucb' },
  { name: 'ICICI Bank', ifsc: 'ICIC', upi: 'okicici' },
  { name: 'Bank of Baroda', ifsc: 'BARB', upi: 'barodampay' },
] as const;

function panHash(pan: string) {
  const key = process.env.PAN_HASH_KEY || process.env.JWT_SECRET;
  if (!key) throw new Error('Set JWT_SECRET (or PAN_HASH_KEY) in .env before seeding');
  return createHmac('sha256', key).update(pan).digest('hex');
}
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function fakePan(i: number) {
  // Format-valid but synthetic: 4th letter P = individual. Index guarantees uniqueness.
  const n = i.toString().padStart(4, '0');
  return `${pick(letters)}${pick(letters)}${pick(letters)}P${letters[i % 26]}${n}${pick(letters)}`;
}

async function wipe() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
}

async function main() {
  // Never load fake data into a real production system. A test deployment opts in explicitly.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== '1') {
    throw new Error('Refusing to seed in production (set ALLOW_DEMO_SEED=1 only on a test deployment)');
  }
  if (process.argv.includes('--reset')) await wipe();
  else if (await prisma.user.count()) {
    // Old sample data from an earlier version (no Financial Manager bank accounts yet) is
    // refreshed automatically — but only when every employee is a seed @example.test account.
    const realUsers = await prisma.user.count({ where: { NOT: { email: { endsWith: '@example.test' } } } });
    const outdated = (await prisma.financialBankAccount.count()) === 0 || (process.env.ALLOW_DEMO_SEED === '1' && (await prisma.investor.count()) !== COUNT);
    if (outdated && realUsers === 0) {
      console.log('Refreshing sample data for the new version…');
      await wipe();
    } else {
      console.log('Database already has data. Run with --reset to wipe and reseed.');
      return;
    }
  }

  // ── Employees ──
  const adminPass = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe!2026';
  const hash = await bcrypt.hash(adminPass, 12);
  const admin = await prisma.user.create({
    data: { email: (process.env.SEED_ADMIN_EMAIL || 'admin@example.test').toLowerCase(), name: 'Super Admin', role: 'SUPER_ADMIN', passwordHash: hash, canViewFinance: true, canEnterFinance: true },
  });
  const managers = [];
  for (let i = 1; i <= 4; i++) {
    managers.push(
      await prisma.user.create({
        data: {
          email: `manager${i}@example.test`,
          name: `Account Manager 0${i}`,
          role: 'ACCOUNT_MANAGER',
          passwordHash: hash,
          status: i === 4 ? 'INACTIVE' : 'ACTIVE',
          canViewFinance: i <= 3,
          canEnterFinance: i <= 3,
        },
      }),
    );
  }
  const activeManagers = managers.slice(0, 3);

  // ── Financial Managers ──
  const fms = await Promise.all(
    ['Financial Manager A', 'Financial Manager B', 'Financial Manager C'].map((name, i) =>
      prisma.financialManager.create({ data: { name, loginId: activeManagers[i].id, phone: `98${int(10000000, 99999999)}`, notes: `Oversees group ${String.fromCharCode(65 + i)} bank accounts` } }),
    ),
  );

  // ── Financial Managers' own bank accounts (separate from individuals) ──
  const fmBanks: { id: string; fm: number }[] = [];
  const FM_BANKS = [
    ['State Bank of India', 'SBIN', 'SBI main'],
    ['The Mehsana Urban Co-operative Bank', 'MSNU', 'Mehsana'],
    ['Bank of Baroda', 'BARB', 'BoB'],
  ] as const;
  for (const [k, fm] of fms.entries()) {
    for (const [j, [bankName, ifsc, nickname]] of FM_BANKS.entries()) {
      if (k === 2 && j === 2) continue; // third manager has two banks
      const b = await prisma.financialBankAccount.create({
        data: { financialManagerId: fm.id, bankName, ifsc: `${ifsc}0${int(100000, 999999)}`, nickname, accountMasked: `XXXXXXXX${int(1000, 9999)}` },
      });
      fmBanks.push({ id: b.id, fm: k });
    }
  }
  let fmtNo = 0;
  const fmTxn = async (type: string, date: Date, lines: [string, bigint][], extra: { category?: string; note?: string; recipient?: string; reference?: string } = {}) => {
    const id = randomUUID();
    fmtNo++;
    await prisma.fmLedgerTransaction.create({
      data: {
        id, code: `FMT-${String(fmtNo).padStart(6, '0')}`, type, txnDate: date, idempotencyKey: `seed:${id}`, createdById: admin.id, ...extra,
        entries: { create: lines.map(([financialBankAccountId, amountPaise]) => ({ financialBankAccountId, amountPaise })) },
      },
    });
  };
  for (const b of fmBanks) await fmTxn('ADD_MONEY', day(-180), [[b.id, L(int(20, 60) * 100000)]], { category: 'Opening Balance', note: 'Opening balance' });
  for (let k = 0; k < 18; k++) {
    const b = pick(fmBanks);
    if (rnd() < 0.6) await fmTxn('ADD_MONEY', day(-int(1, 170)), [[b.id, L(int(1, 10) * 100000)]], { category: 'Add Money', note: 'Funds received', reference: `UTR${int(100000000, 999999999)}` });
    else await fmTxn('DEBIT_MONEY', day(-int(1, 170)), [[b.id, -L(int(1, 5) * 50000)]], { category: 'Expense', recipient: 'Vendor', note: 'Office and operating expense' });
  }
  const pair = fmBanks.filter((b) => b.fm === 0);
  await fmTxn('TRANSFER', day(-20), [[pair[0].id, -L(200000)], [pair[1].id, L(200000)]], { category: 'Internal transfer', note: 'SBI to Mehsana' });
  await prisma.counter.create({ data: { name: 'FMT', value: fmtNo } });

  // ── Shared default UPI IDs (placeholders until individuals give their own) ──
  const defaultUpis = await Promise.all(fmBanks.map((bank, k) =>
    prisma.defaultUpi.create({ data: { upiId: `manager${bank.fm + 1}.bank${k + 1}@oksbi`, label: `Manager ${bank.fm + 1} bank ${k + 1}`, creatorId: admin.id, financialBankAccountId: bank.id, approvalStatus: 'APPROVED' } }),
  ));
  for (const [i, fm] of fms.entries()) {
    await prisma.defaultUpi.create({ data: { upiId: `manager${i + 1}.pending@oksbi`, label: 'Awaiting admin approval', creatorId: activeManagers[i].id, financialBankAccountId: fmBanks.find(b => b.fm === i)!.id, approvalStatus: 'PENDING' } });
  }

  // ── Investors, demat and bank accounts (bulk inserts) ──
  const investors: Prisma.InvestorCreateManyInput[] = [];
  const demats: Prisma.DematAccountCreateManyInput[] = [];
  const banks: Prisma.BankAccountCreateManyInput[] = [];
  for (let i = 1; i <= COUNT; i++) {
    const id = randomUUID();
    const first = pick(FIRST);
    const last = pick(LAST);
    const pan = fakePan(i);
    const status = i % 97 === 0 ? 'FROZEN' : i % 151 === 0 ? 'SUSPENDED' : 'ACTIVE';
    const verified = 'VERIFIED';
    investors.push({
      id,
      code: `INV-${String(i).padStart(5, '0')}`,
      fullName: `${first} ${last}`,
      mobile: `9${int(100000000, 999999999)}`,
      email: `${first}.${last}${i}@example.test`.toLowerCase(),
      dateOfBirth: new Date(int(1960, 2003), int(0, 11), int(1, 28)),
      address: `${int(1, 300)}, ${pick(['MG Road', 'Station Road', 'Ring Road', 'Society Lane', 'Market Street'])}, ${pick(CITIES)}`,
      panHash: panHash(pan),
      panMasked: 'XXXXX' + pan.slice(5),
      status,
      verificationStatus: verified,
      consentScope: i % 53 === 0 ? null : 'Account holder authorises preparation and tracking of own IPO applications',
      consentDate: i % 53 === 0 ? null : day(-int(30, 400)),
      assignedManagerId: activeManagers[i % 3].id,
      createdById: admin.id,
    });
    demats.push({ investorId: id, broker: 'Angel One', clientId: `A${String(100000 + i)}`, boIdMasked: `XXXXXXXXXXXX${String(1000 + i).slice(-4)}`, status: status === 'ACTIVE' ? 'ACTIVE' : status });
    const bank = i <= COUNT * 0.35 ? BANKS[0] : pick(BANKS);
    const handle = `${first}.${last}${i}`.toLowerCase();
    banks.push({
      id: randomUUID(),
      investorId: id,
      bankName: bank.name,
      accountMasked: `XXXXXXXX${String(int(1000, 9999))}`,
      ifsc: `${bank.ifsc}0${String(int(100000, 999999))}`,
      upiId: i % 67 === 0 || i % 89 === 0 ? null : `${handle}@${bank.upi}`,
      sharedUpiId: defaultUpis.filter(p => fmBanks.find(b => b.id === p.financialBankAccountId)!.fm === i % 3)[Math.floor(i / 3) % fmBanks.filter(b => b.fm === i % 3).length].id,
      isPrimary: true,
    });
  }
  await prisma.investor.createMany({ data: investors });
  await prisma.dematAccount.createMany({ data: demats });
  await prisma.bankAccount.createMany({ data: banks });
  // A few investors have a second bank account (for internal transfers).
  const second: Prisma.BankAccountCreateManyInput[] = banks.slice(0, Math.min(6, COUNT)).map((b, k) => ({
    id: randomUUID(),
    investorId: b.investorId,
    bankName: BANKS[(k % 5) + 1].name,
    accountMasked: `XXXXXXXX${String(int(1000, 9999))}`,
    ifsc: `${BANKS[(k % 5) + 1].ifsc}0${String(int(100000, 999999))}`,
    upiId: null,
    isPrimary: false,
  }));
  await prisma.bankAccount.createMany({ data: second });
  await prisma.counter.create({ data: { name: 'INV', value: COUNT } });

  // ── Opening balances + some money movements ──
  let txnNo = 0;
  const txns: Prisma.LedgerTransactionCreateManyInput[] = [];
  const entries: Prisma.LedgerEntryCreateManyInput[] = [];
  const addTxn = (type: Prisma.LedgerTransactionCreateManyInput['type'], date: Date, lines: [string, bigint][], extra: Partial<Prisma.LedgerTransactionCreateManyInput> = {}) => {
    const id = randomUUID();
    txnNo++;
    txns.push({ id, code: `TXN-${String(txnNo).padStart(6, '0')}`, type, txnDate: date, idempotencyKey: `seed:${id}`, createdById: admin.id, ...extra });
    for (const [bankAccountId, amountPaise] of lines) entries.push({ transactionId: id, bankAccountId, amountPaise });
  };
  for (const b of banks) {
    addTxn('OPENING_BALANCE', day(-200), [[b.id!, L(int(30, 120) * 1000)]], { category: 'Opening Balance', note: 'Opening balance at onboarding' });
  }
  for (let m = 5; m >= 0; m--) {
    for (let k = 0; k < 60; k++) {
      const b = pick(banks);
      const date = day(-m * 30 - int(0, 25));
      if (rnd() < 0.7) addTxn('ADD_MONEY', date, [[b.id!, L(int(5, 60) * 1000)]], { category: 'Add Money', note: 'Funds received in own account', reference: `UTR${int(100000000, 999999999)}` });
      else addTxn('DEBIT_MONEY', date, [[b.id!, -L(int(1, 8) * 1000)]], { category: 'Withdrawal', recipient: 'Account holder', note: 'Withdrawal by account holder' });
    }
  }
  for (const s of second.slice(0, 15)) {
    const primary = banks.find((b) => b.investorId === s.investorId)!;
    addTxn('INTERNAL_TRANSFER', day(-int(5, 60)), [[primary.id!, -L(10000)], [s.id!, L(10000)]], { category: 'Internal transfer', note: 'Moved to second account' });
  }

  // ── IPOs (fictional companies) ──
  const ipoData = [
    { name: 'Nimbus Renewables Ltd', sector: 'Renewable energy', status: 'OPEN', lo: 380, hi: 400, lot: 37, open: -1, close: 1, allot: 2, list: 4, size: 1250 },
    { name: 'Sahyadri Specialty Chemicals Ltd', sector: 'Chemicals', status: 'LISTED', lo: 210, hi: 222, lot: 67, open: -14, close: -12, allot: -11, list: -9, size: 640, listPrice: 251.5 },
    { name: 'Coastal Logistics Infra Ltd', sector: 'Logistics', status: 'UPCOMING', lo: 145, hi: 152, lot: 98, open: 5, close: 7, allot: 8, list: 10, size: 880 },
    { name: 'Vardhan Finserv Ltd', sector: 'Financial services', status: 'LISTED', lo: 540, hi: 568, lot: 26, open: -60, close: -58, allot: -57, list: -55, size: 2100, listPrice: 549 },
  ] as const;
  const ipos = [];
  for (const d of ipoData) {
    ipos.push(
      await prisma.ipoIssue.create({
        data: {
          name: d.name,
          slug: d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          sector: d.sector,
          description: `${d.name} is a fictional company used for demonstration data.`,
          status: d.status,
          priceBandLowPaise: L(d.lo),
          priceBandHighPaise: L(d.hi),
          lotSize: d.lot,
          issueSizeCrore: d.size,
          freshIssueCrore: Math.round(d.size * 0.6),
          ofsCrore: Math.round(d.size * 0.4),
          retailReservationPct: 35,
          openDate: day(d.open),
          closeDate: day(d.close),
          allotmentDate: day(d.allot),
          listingDate: day(d.list),
          listingPricePaise: 'listPrice' in d ? L(d.listPrice) : null,
          isin: `INE${int(100, 999)}X01${int(10, 99)}`,
          registrar: pick(['Registrar One Pvt Ltd', 'Link Registry Services']),
          leadManagers: 'Example Capital, Sample Securities',
          financials: [
            { year: 'FY23', revenueCr: int(300, 900), patCr: int(20, 90), netWorthCr: int(200, 600), debtCr: int(20, 200) },
            { year: 'FY24', revenueCr: int(400, 1100), patCr: int(30, 120), netWorthCr: int(250, 700), debtCr: int(20, 200) },
            { year: 'FY25', revenueCr: int(500, 1400), patCr: int(40, 160), netWorthCr: int(300, 800), debtCr: int(20, 200) },
          ],
          peers: [
            { name: 'Listed Peer One', pe: int(18, 45), roe: int(8, 22) },
            { name: 'Listed Peer Two', pe: int(18, 45), roe: int(8, 22) },
          ],
          sourceName: 'Synthetic seed data',
          sourceUpdatedAt: new Date(),
        },
      }),
    );
  }
  const [openIpo, closedIpo, , oldIpo] = ipos;
  for (const ipo of [openIpo, closedIpo, oldIpo]) {
    const days = ipo === openIpo ? 2 : 3;
    let r = 0, n = 0, q = 0;
    for (let dd = 1; dd <= days; dd++) {
      r += rnd() * 6 + 1; n += rnd() * 10 + 0.5; q += rnd() * 25 + (dd === 3 ? 40 : 0.2);
      await prisma.ipoSubscriptionSnapshot.create({
        data: { ipoId: ipo.id, day: dd, retailX: r.toFixed(2), niiX: n.toFixed(2), qibX: q.toFixed(2), totalX: ((r * 0.35 + n * 0.15 + q * 0.5)).toFixed(2), capturedAt: new Date(ipo.openDate!.getTime() + (dd - 1) * 86400_000 + 8 * 3600_000), source: 'Synthetic seed data' },
      });
    }
    for (let k = 0; k < 6; k++) {
      await prisma.gmpSnapshot.create({ data: { ipoId: ipo.id, gmpPaise: L(int(5, 45)), capturedAt: new Date(ipo.openDate!.getTime() - (5 - k) * 86400_000), source: 'Unofficial — synthetic' } });
    }
  }
  const model = await prisma.scoringModel.create({ data: { version: 1, criteria: DEFAULT_CRITERIA as unknown as Prisma.InputJsonValue, isActive: true } });
  for (const ipo of ipos) {
    const inputs = { financials: int(45, 90), valuation: int(35, 85), fundamentals: int(50, 90), subscription: ipo.status === 'UPCOMING' ? null : int(40, 95), issueRisk: int(40, 85), sentiment: int(30, 80), disclosure: int(60, 100) };
    const s = computeScore(DEFAULT_CRITERIA, inputs);
    await prisma.ipoResearchScore.create({ data: { ipoId: ipo.id, modelId: model.id, inputs, breakdown: s.breakdown, missing: s.missing, score: s.score } });
  }

  // ── Applications ──
  const eligible = investors.filter((i) => i.status === 'ACTIVE' && i.verificationStatus === 'VERIFIED' && i.consentScope);
  const bankByInvestor = new Map(banks.map((b) => [b.investorId, b]));
  let appNo = 0;
  const apps: Prisma.IpoApplicationCreateManyInput[] = [];
  const blocks: Prisma.FundBlockCreateManyInput[] = [];
  const events: Prisma.ApplicationStatusEventCreateManyInput[] = [];
  const allotments: Prisma.AllotmentCreateManyInput[] = [];
  const holdings: Prisma.HoldingCreateManyInput[] = [];
  const ev = (applicationId: string, kind: 'BID' | 'MANDATE' | 'ALLOTMENT', from: string, to: string, at: Date) =>
    events.push({ applicationId, kind, fromStatus: from, toStatus: to, source: 'MANUAL', idempotencyKey: `${applicationId}:${kind}:${to}`, createdById: admin.id, createdAt: at });

  // Closed & listed IPO: 320 accepted applications with results.
  for (const inv of eligible.slice(0, Math.min(20, COUNT))) {
    const bank = bankByInvestor.get(inv.id!)!;
    if (!bank.upiId) continue;
    const id = randomUUID();
    const price = closedIpo.priceBandHighPaise;
    const amount = price * BigInt(closedIpo.lotSize);
    const pool = defaultUpis.find(p => p.id === bank.sharedUpiId)!;
    const won = appNo % 4 === 0;
    const released = !won && rnd() < 0.85;
    apps.push({
      id, code: `APP-${String(++appNo).padStart(6, '0')}`, investorId: inv.id!, ipoId: closedIpo.id, bankAccountId: bank.id!, lots: 1, quantity: closedIpo.lotSize,
      bidPricePaise: price, amountPaise: amount, upiId: pool.upiId, sharedPoolId: pool.id, fundingBankId: pool.financialBankAccountId, bidStatus: 'ACCEPTED',
      mandateStatus: won ? 'DEBITED' : released ? 'RELEASED' : 'RELEASE_EXPECTED',
      allotmentStatus: won ? 'CONFIRMED' : 'NOT_ALLOTTED', externalRef: `IPOP-${int(1000000, 9999999)}`, validationNotes: [], preparedById: inv.assignedManagerId!, createdAt: day(-13),
    });
    blocks.push({ bankAccountId: bank.id!, applicationId: id, amountPaise: amount, status: won ? 'CONVERTED' : released ? 'RELEASED' : 'RELEASE_EXPECTED', confirmedAt: day(-12), releasedAt: released ? day(-10) : null });
    ev(id, 'BID', 'PREPARED', 'ACCEPTED', day(-13));
    ev(id, 'MANDATE', 'PENDING_APPROVAL', 'BLOCK_CONFIRMED', day(-12));
    allotments.push({ applicationId: id, appliedQty: closedIpo.lotSize, allottedQty: won ? closedIpo.lotSize : 0, issuePricePaise: price, costPaise: won ? amount : 0n, status: won ? 'CONFIRMED' : 'NOT_ALLOTTED', creditedQty: won ? closedIpo.lotSize : 0, recordedAt: day(-11) });
    ev(id, 'ALLOTMENT', 'AWAITING_RESULT', won ? 'CONFIRMED' : 'NOT_ALLOTTED', day(-11));
    if (won) {
      holdings.push({ investorId: inv.id!, ipoId: closedIpo.id, isin: closedIpo.isin, symbol: closedIpo.isin!, quantity: closedIpo.lotSize, avgCostPaise: price, verifiedAt: day(-9) });
    }
  }
  // Open IPO: 240 applications across the workflow.
  const openStates = [
    { bid: 'PREPARED', mandate: 'NOT_REQUESTED', block: null },
    { bid: 'SUBMITTED', mandate: 'PENDING_APPROVAL', block: 'PENDING' },
    { bid: 'ACCEPTED', mandate: 'BLOCK_CONFIRMED', block: 'CONFIRMED' },
    { bid: 'ACCEPTED', mandate: 'BLOCK_CONFIRMED', block: 'CONFIRMED' },
    { bid: 'REJECTED', mandate: 'FAILED', block: 'FAILED' },
  ] as const;
  for (const [k, inv] of eligible.slice(Math.min(20, COUNT), Math.min(40, COUNT)).entries()) {
    const bank = bankByInvestor.get(inv.id!)!;
    if (!bank.upiId) continue;
    const id = randomUUID();
    const s = openStates[k % openStates.length];
    const pool = defaultUpis.find(p => p.id === bank.sharedUpiId)!;
    const price = openIpo.priceBandHighPaise;
    const amount = price * BigInt(openIpo.lotSize);
    apps.push({
      id, code: `APP-${String(++appNo).padStart(6, '0')}`, investorId: inv.id!, ipoId: openIpo.id, bankAccountId: bank.id!, lots: 1, quantity: openIpo.lotSize,
      bidPricePaise: price, amountPaise: amount, upiId: pool.upiId, sharedPoolId: pool.id, fundingBankId: pool.financialBankAccountId, bidStatus: s.bid, mandateStatus: s.mandate, allotmentStatus: 'AWAITING_RESULT',
      externalRef: s.bid === 'PREPARED' ? null : `IPOP-${int(1000000, 9999999)}`, validationNotes: [], preparedById: inv.assignedManagerId!, createdAt: day(-1),
    });
    if (s.block) blocks.push({ bankAccountId: bank.id!, applicationId: id, amountPaise: amount, status: s.block, confirmedAt: s.block === 'CONFIRMED' ? day(0) : null });
    ev(id, 'BID', '—', s.bid, day(-1));
    if (s.mandate !== 'NOT_REQUESTED') ev(id, 'MANDATE', 'NOT_REQUESTED', s.mandate, day(0));
  }
  await prisma.counter.create({ data: { name: 'APP', value: appNo } });
  await prisma.ipoApplication.createMany({ data: apps });
  await prisma.ledgerTransaction.createMany({ data: txns });
  await prisma.ledgerEntry.createMany({ data: entries });
  await prisma.counter.create({ data: { name: 'TXN', value: txnNo } });
  await prisma.fundBlock.createMany({ data: blocks });
  await prisma.applicationStatusEvent.createMany({ data: events });
  await prisma.allotment.createMany({ data: allotments });
  await prisma.holding.createMany({ data: holdings });

  // ── Reconciliation with one discrepancy ──
  const recBank = banks[3];
  const ledger = await prisma.ledgerEntry.aggregate({ where: { bankAccountId: recBank.id! }, _sum: { amountPaise: true } });
  const lb = ledger._sum.amountPaise ?? 0n;
  await prisma.reconciliation.create({ data: { bankAccountId: recBank.id!, statementBalancePaise: lb - L(1500), ledgerBalancePaise: lb, differencePaise: -L(1500), statementDate: day(-2), note: 'Bank charges not yet recorded', createdById: admin.id } });

  // ── Tickets ──
  const ticketSeeds = [
    { title: 'Bank account frozen', category: 'BANK_ISSUE', priority: 'HIGH', status: 'OPEN' },
    { title: 'UPI mandate pending for open IPO', category: 'UPI_MANDATE', priority: 'MEDIUM', status: 'IN_PROGRESS' },
    { title: 'Incorrect address on record', category: 'PAN_KYC', priority: 'LOW', status: 'AWAITING_INFORMATION' },
    { title: 'Unable to sign in to Angel One', category: 'DEMAT_LOGIN', priority: 'MEDIUM', status: 'OPEN' },
    { title: 'Application rejected — name mismatch', category: 'IPO_APPLICATION', priority: 'HIGH', status: 'OPEN' },
    { title: 'Allotted shares not credited yet', category: 'ALLOTMENT', priority: 'MEDIUM', status: 'RESOLVED' },
    { title: 'Statement balance differs by ₹1,500', category: 'FINANCIAL_MISMATCH', priority: 'HIGH', status: 'OPEN' },
  ] as const;
  for (let t = 0; t < 24; t++) {
    const s = ticketSeeds[t % ticketSeeds.length];
    const inv = investors[int(0, investors.length - 1)];
    const ticket = await prisma.ticket.create({
      data: {
        code: `TKT-${String(t + 1).padStart(4, '0')}`,
        title: s.title,
        description: `${s.title}. Raised from synthetic seed data for testing.`,
        category: s.category,
        priority: s.priority,
        status: t > 16 ? 'CLOSED' : s.status,
        investorId: inv.id,
        assignedToId: inv.assignedManagerId,
        createdById: t % 2 ? admin.id : inv.assignedManagerId!,
        resolution: s.status === 'RESOLVED' || t > 16 ? 'Resolved after verification with the account holder.' : null,
        resolvedAt: s.status === 'RESOLVED' || t > 16 ? day(-1) : null,
        closedAt: t > 16 ? day(0) : null,
        createdAt: day(-int(1, 20)),
      },
    });
    await prisma.ticketStatusHistory.create({ data: { ticketId: ticket.id, toStatus: 'OPEN', changedById: admin.id, note: 'Created', createdAt: ticket.createdAt } });
    await prisma.ticketComment.create({ data: { ticketId: ticket.id, authorId: inv.assignedManagerId!, body: 'Contacted the account holder; awaiting their response.' } });
  }
  await prisma.counter.create({ data: { name: 'TKT', value: 24 } });

  await prisma.notification.createMany({
    data: [admin, ...activeManagers].map((u) => ({ userId: u.id, type: 'IPO_OPENING', title: `${openIpo.name} IPO is now open`, link: `/ipos/${openIpo.id}` })),
  });

  console.log(`Seeded ${COUNT} investors, ${banks.length + second.length} bank accounts, ${txnNo} ledger transactions, ${apps.length} applications.`);
  console.log(`Sign in: ${admin.email} / ${adminPass}  (managers: manager1..3@example.test, same password)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
