/**
 * End-to-end API tests against a running API + seeded database.
 *   npm run db:seed -- --reset && npm run start -w @ipo/api   (in another terminal)
 *   npm run test:e2e -w @ipo/api
 * Covers the roadmap's mandatory financial cases (§6.10, §12.3) and access control (§4.3).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL || 'http://localhost:4000/api';
const PASS = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe!2026';

async function call<T = any>(token: string | null, path: string, body?: unknown, method?: string): Promise<{ status: number; data: T }> {
  const res = await fetch(API + path, {
    method: method ?? (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const login = async (email: string) => (await call(null, '/auth/login', { email, password: PASS })).data.accessToken as string;

let admin: string;
let m1: string; // has finance rights
let m2: string; // no finance rights

async function bank(token: string, query = '') {
  const r = await call(token, `/finance/banks?pageSize=200${query}`);
  return r.data.items as { id: string; investorId: string; investor: { id: string }; position: { ledgerBalance: number; available: number; pendingBlock: number; confirmedBlock: number } }[];
}
async function pos(bankId: string, investorId: string) {
  const r = await call(admin, `/finance/banks?investorId=${investorId}`);
  return (r.data.items as any[]).find((b) => b.id === bankId).position as { ledgerBalance: number; available: number; pendingBlock: number; confirmedBlock: number; releaseExpected: number };
}

beforeAll(async () => {
  admin = await login('admin@example.test');
  m1 = await login('manager1@example.test');
  m2 = await login('manager2@example.test');
});

describe('authentication', () => {
  it('rejects wrong password and unauthenticated calls', async () => {
    expect((await call(null, '/auth/login', { email: 'admin@example.test', password: 'nope' })).status).toBe(401);
    expect((await call(null, '/dashboard/summary')).status).toBe(401);
  });
  it('inactive employees cannot sign in', async () => {
    expect((await call(null, '/auth/login', { email: 'manager4@example.test', password: PASS })).status).toBe(401);
  });
});

describe('ledger (§6.10)', () => {
  let b: { id: string; investorId: string };
  beforeAll(async () => {
    b = (await bank(admin))[5];
  });

  it('₹1 lakh added increases the ledger by ₹1 lakh', async () => {
    const before = await pos(b.id, b.investorId);
    const r = await call(admin, '/finance/add-money', { bankAccountId: b.id, amount: '1,00,000', note: 'test credit' });
    expect(r.status).toBe(201);
    const after = await pos(b.id, b.investorId);
    expect(after.ledgerBalance - before.ledgerBalance).toBe(100000_00);
  });

  it('₹20,000 debited decreases the ledger by ₹20,000', async () => {
    const before = await pos(b.id, b.investorId);
    const r = await call(admin, '/finance/debit-money', { bankAccountId: b.id, amount: 20000, recipient: 'Holder', purpose: 'test debit' });
    expect(r.status).toBe(201);
    const after = await pos(b.id, b.investorId);
    expect(before.ledgerBalance - after.ledgerBalance).toBe(20000_00);
  });

  it('duplicate request with the same idempotency key is not posted twice', async () => {
    const key = randomUUID();
    const before = await pos(b.id, b.investorId);
    const a1 = await call(admin, '/finance/add-money', { bankAccountId: b.id, amount: 500, note: 'dup', idempotencyKey: key });
    const a2 = await call(admin, '/finance/add-money', { bankAccountId: b.id, amount: 500, note: 'dup', idempotencyKey: key });
    expect(a1.data.id).toBe(a2.data.id);
    expect(a2.data.duplicate).toBe(true);
    const after = await pos(b.id, b.investorId);
    expect(after.ledgerBalance - before.ledgerBalance).toBe(500_00);
  });

  it('debit larger than available funds is refused, not posted', async () => {
    const p = await pos(b.id, b.investorId);
    const r = await call(admin, '/finance/debit-money', { bankAccountId: b.id, amount: (p.available + 100) / 100, recipient: 'x', purpose: 'too much' });
    expect(r.status).toBe(409);
    expect((await pos(b.id, b.investorId)).ledgerBalance).toBe(p.ledgerBalance);
  });

  it('simultaneous debits never overdraw (no lost updates)', async () => {
    const p = await pos(b.id, b.investorId);
    const each = Math.floor(p.available / 100 / 3); // only 3 fit
    const results = await Promise.all(Array.from({ length: 6 }, () => call(admin, '/finance/debit-money', { bankAccountId: b.id, amount: each, recipient: 'x', purpose: 'race' })));
    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(3);
    const after = await pos(b.id, b.investorId);
    expect(after.ledgerBalance).toBe(p.ledgerBalance - ok * each * 100);
    expect(after.available).toBeGreaterThanOrEqual(0);
  });
});

describe('internal transfer', () => {
  it('moves money between two accounts of one holder; consolidated total unchanged', async () => {
    const all = await bank(admin);
    // seed gives the first 40 investors a second account
    const investorId = all[0].investorId;
    const mine = (await call(admin, `/finance/banks?investorId=${investorId}`)).data.items as any[];
    expect(mine.length).toBe(2);
    const [a, b] = mine;
    const before = a.position.ledgerBalance + b.position.ledgerBalance;
    const r = await call(admin, '/finance/transfers', { fromBankAccountId: a.id, toBankAccountId: b.id, amount: 5000, note: 'move' });
    expect(r.status).toBe(201);
    expect(r.data.entries).toHaveLength(2);
    const after = (await call(admin, `/finance/banks?investorId=${investorId}`)).data.items as any[];
    expect(after.reduce((s: number, x: any) => s + x.position.ledgerBalance, 0)).toBe(before);
  });
  it('refuses a transfer between different holders', async () => {
    const all = await bank(admin);
    const other = all.find((x) => x.investorId !== all[0].investorId)!;
    const r = await call(admin, '/finance/transfers', { fromBankAccountId: all[0].id, toBankAccountId: other.id, amount: 10, note: 'x' });
    expect(r.status).toBe(400);
  });
});

describe('IPO lifecycle: mandate → block → allotment → debit / release', () => {
  let ipoId: string;
  let lot: number;
  let price: number;
  beforeAll(async () => {
    const r = await call(admin, '/ipos', {
      name: `Test Lifecycle ${Date.now()}`,
      priceBandLow: 99, priceBandHigh: 100, lotSize: 150,
      openDate: new Date(Date.now() - 86400000).toISOString(), closeDate: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(r.status).toBe(201);
    ipoId = r.data.id;
    lot = 150;
    price = 100_00;
  });

  async function prepare() {
    const accts = (await call(admin, '/accounts?status=ACTIVE&pageSize=200&page=4')).data.items as any[];
    for (const a of accts) {
      if (a.verificationStatus !== 'VERIFIED' || !a.bankAccounts[0]?.upiId) continue;
      const r = await call(admin, '/applications/draft', { ipoId, investorId: a.id, lots: 2 });
      if (r.status === 201 && r.data.created && r.data.application.bidStatus === 'PREPARED') return { app: r.data.application, investorId: a.id };
    }
    throw new Error('no eligible account');
  }
  const ev = (id: string, kind: string, toStatus: string) => call(admin, `/applications/${id}/status-events`, { kind, toStatus });

  it('second application for the same investor and IPO is skipped (one per PAN)', async () => {
    const { investorId } = await prepare();
    const r = await call(admin, '/applications/draft', { ipoId, investorId, lots: 1 });
    expect(r.data.created).toBe(false);
  });

  it('pending → confirmed block → partial allotment → single debit + release', async () => {
    const { app, investorId } = await prepare();
    const amount = 2 * lot * price;
    const b0 = await pos(app.bankAccountId, investorId);

    expect((await ev(app.id, 'BID', 'SUBMITTED')).status).toBe(201);
    expect((await ev(app.id, 'MANDATE', 'PENDING_APPROVAL')).status).toBe(201);
    let p = await pos(app.bankAccountId, investorId);
    expect(p.pendingBlock - b0.pendingBlock).toBe(amount); // pending increases
    expect(p.confirmedBlock).toBe(b0.confirmedBlock); // confirmed does not
    expect(p.available).toBe(b0.available);

    expect((await ev(app.id, 'MANDATE', 'BLOCK_CONFIRMED')).status).toBe(201);
    const dup = await ev(app.id, 'MANDATE', 'BLOCK_CONFIRMED'); // duplicate status update
    expect(dup.data.duplicate).toBe(true);
    p = await pos(app.bankAccountId, investorId);
    expect(p.confirmedBlock - b0.confirmedBlock).toBe(amount); // counted once
    expect(p.ledgerBalance).toBe(b0.ledgerBalance); // gross unchanged
    expect(b0.available - p.available).toBe(amount);

    expect((await ev(app.id, 'BID', 'ACCEPTED')).status).toBe(201);
    expect((await call(admin, '/allotments', { applicationId: app.id, allottedQty: lot })).status).toBe(201); // 1 of 2 lots
    p = await pos(app.bankAccountId, investorId);
    expect(p.ledgerBalance).toBe(b0.ledgerBalance); // no cash moves on result

    const d1 = await call(admin, `/allotments/${app.id}/confirm-debit`, { reference: 'BANKREF1' });
    expect(d1.status).toBe(201);
    const d2 = await call(admin, `/allotments/${app.id}/confirm-debit`, {});
    expect(d2.data.duplicate).toBe(true); // never posted twice
    p = await pos(app.bankAccountId, investorId);
    const cost = lot * price;
    expect(b0.ledgerBalance - p.ledgerBalance).toBe(cost); // only actual cost debited
    expect(p.releaseExpected - b0.releaseExpected).toBe(amount - cost); // remainder awaiting release
    expect(b0.available - p.available).toBe(amount); // cost spent + remainder still held

    expect((await call(admin, `/allotments/${app.id}/confirm-release`, {})).status).toBe(201);
    p = await pos(app.bankAccountId, investorId);
    expect(b0.available - p.available).toBe(cost); // funds recover
    expect(p.confirmedBlock).toBe(b0.confirmedBlock);
  });

  it('no allotment: release expected, then bank-confirmed release restores funds; nothing debited', async () => {
    const { app, investorId } = await prepare();
    const b0 = await pos(app.bankAccountId, investorId);
    await ev(app.id, 'BID', 'SUBMITTED');
    await ev(app.id, 'MANDATE', 'PENDING_APPROVAL');
    await ev(app.id, 'MANDATE', 'BLOCK_CONFIRMED');
    await ev(app.id, 'BID', 'ACCEPTED');
    expect((await call(admin, '/allotments', { applicationId: app.id, allottedQty: 0 })).status).toBe(201);
    let p = await pos(app.bankAccountId, investorId);
    expect(p.releaseExpected - b0.releaseExpected).toBe(2 * lot * price);
    expect((await call(admin, `/allotments/${app.id}/confirm-debit`, {})).status).toBe(400);
    await call(admin, `/allotments/${app.id}/confirm-release`, {});
    p = await pos(app.bankAccountId, investorId);
    expect(p.available).toBe(b0.available);
    expect(p.ledgerBalance).toBe(b0.ledgerBalance);
  });

  it('rejected bid releases a pending block without any ledger entry', async () => {
    const { app, investorId } = await prepare();
    const b0 = await pos(app.bankAccountId, investorId);
    await ev(app.id, 'BID', 'SUBMITTED');
    await ev(app.id, 'MANDATE', 'PENDING_APPROVAL');
    await ev(app.id, 'BID', 'REJECTED');
    const p = await pos(app.bankAccountId, investorId);
    expect(p.pendingBlock).toBe(b0.pendingBlock);
    expect(p.ledgerBalance).toBe(b0.ledgerBalance);
  });

  it('invalid transitions are refused', async () => {
    const { app } = await prepare();
    expect((await ev(app.id, 'MANDATE', 'BLOCK_CONFIRMED')).status).toBe(409); // never requested
    expect((await ev(app.id, 'BID', 'ACCEPTED')).status).toBe(409); // not submitted
  });

  it('applications above the ₹2 lakh retail limit are held for review', async () => {
    const accts = (await call(admin, '/accounts?status=ACTIVE&pageSize=50&page=6')).data.items as any[];
    const r = await call(admin, '/applications/draft', { ipoId, investorId: accts[0].id, lots: 20 });
    expect(r.data.application.bidStatus).toBe('DRAFT');
    expect(r.data.issues.join(' ')).toMatch(/retail limit/);
  });
});

describe('corrections', () => {
  it('manager requests, admin approves → equal and opposite reversal; history kept', async () => {
    const mineBanks = (await call(m1, '/finance/banks?pageSize=5')).data.items as any[];
    const b = mineBanks[0];
    const t = await call(m1, '/finance/add-money', { bankAccountId: b.id, amount: 777, note: 'wrong amount' });
    expect(t.status).toBe(201);
    const cr = await call(m1, '/finance/correction-requests', { transactionId: t.data.id, reason: 'Entered twice by mistake' });
    expect(cr.status).toBe(201);
    expect((await call(m1, `/finance/correction-requests/${cr.data.id}/approve`, {})).status).toBe(403); // manager cannot approve
    const before = await pos(b.id, b.investorId);
    const ok = await call(admin, `/finance/correction-requests/${cr.data.id}/approve`, {});
    expect(ok.status).toBe(201);
    const after = await pos(b.id, b.investorId);
    expect(before.ledgerBalance - after.ledgerBalance).toBe(777_00);
    expect((await call(admin, `/finance/correction-requests/${cr.data.id}/approve`, {})).status).toBe(400); // not twice
  });
});

describe('access control (§4.3) — enforced by the API, not the UI', () => {
  it('Account Managers only see their assigned accounts', async () => {
    const all = (await call(admin, '/accounts?pageSize=1')).data.total;
    const mine = (await call(m2, '/accounts?pageSize=1')).data.total;
    expect(mine).toBeGreaterThan(0);
    expect(mine).toBeLessThan(all);
  });
  it('cannot open an unassigned account, its applications or banks', async () => {
    const m1Acc = (await call(m1, '/accounts?pageSize=1')).data.items[0];
    expect((await call(m2, `/accounts/${m1Acc.id}`)).status).toBe(404);
    expect((await call(m2, `/accounts/${m1Acc.id}/applications`)).status).toBe(404);
  });
  it('manager without finance rights cannot read or write finance', async () => {
    expect((await call(m2, '/finance/summary')).status).toBe(403);
    expect((await call(m2, '/financial-managers')).status).toBe(403);
    const b = (await bank(admin))[0];
    expect((await call(m2, '/finance/add-money', { bankAccountId: b.id, amount: 1, note: 'x' })).status).toBe(403);
  });
  it('manager with finance rights cannot touch banks outside their accounts', async () => {
    const m2Acc = (await call(m2, '/accounts?pageSize=1')).data.items[0];
    const full = (await call(admin, `/finance/banks?investorId=${m2Acc.id}`)).data.items[0];
    expect((await call(m1, '/finance/add-money', { bankAccountId: full.id, amount: 1, note: 'x' })).status).toBe(404);
  });
  it('admin-only routes are refused for managers', async () => {
    expect((await call(m1, '/users')).status).toBe(403);
    expect((await call(m1, '/audit-events')).status).toBe(403);
    expect((await call(m1, '/finance/adjustments', {})).status).toBe(403);
  });
  it('only Super Admin resolves tickets', async () => {
    const t = (await call(m1, '/tickets?active=true&pageSize=1')).data.items[0];
    expect((await call(m1, `/tickets/${t.id}/resolve`, { resolution: 'done' })).status).toBe(403);
  });
  it('audit log never contains PAN, passwords or hashes', async () => {
    const r = await call(admin, '/audit-events?pageSize=200');
    const text = JSON.stringify(r.data.items);
    expect(text).not.toMatch(/\$2[aby]\$/); // bcrypt
    expect(text).not.toMatch(/"pan":"[A-Z]{5}\d{4}[A-Z]"/);
  });
});

describe('deactivation', () => {
  it('a deactivated employee loses access immediately', async () => {
    const users = (await call(admin, '/users')).data as any[];
    const m3 = users.find((u) => u.email === 'manager3@example.test');
    const tok = await login('manager3@example.test');
    expect((await call(tok, '/auth/me')).status).toBe(200);
    await call(admin, `/users/${m3.id}`, { status: 'INACTIVE' }, 'PATCH');
    expect((await call(tok, '/auth/me')).status).toBe(401);
    await call(admin, `/users/${m3.id}`, { status: 'ACTIVE' }, 'PATCH');
  });
});


describe('Financial Managers own bank accounts (separate from individuals)', () => {
  it('FM funds move independently of individuals\' balances', async () => {
    const before = (await call(admin, '/financial-managers')).data;
    const fm = before.items[0];
    const bank = fm.bankAccounts[0];
    const add = await call(admin, '/financial-managers/funds/add', { bankId: bank.id, amount: '2,50,000', note: 'test funds' });
    expect(add.status).toBe(201);
    const after = (await call(admin, '/financial-managers')).data;
    expect(after.items[0].totalPaise - fm.totalPaise).toBe(250000_00);
    expect(after.individuals.ledgerBalance).toBe(before.individuals.ledgerBalance); // untouched
  });
  it('FM transfer keeps the total; overdrawing is refused; banks can be added', async () => {
    const d = (await call(admin, '/financial-managers')).data;
    const fm = d.items[0];
    const [a, b] = fm.bankAccounts;
    const t = await call(admin, '/financial-managers/funds/transfer', { fromBankId: a.id, toBankId: b.id, amount: 1000, note: 'move' });
    expect(t.status).toBe(201);
    expect((await call(admin, `/financial-managers/${fm.id}`)).data.totalPaise).toBe(fm.totalPaise);
    const over = await call(admin, '/financial-managers/funds/debit', { bankId: a.id, amount: a.balancePaise / 100 + 1000, recipient: 'x', purpose: 'too much' });
    expect(over.status).toBe(409);
    const nb = await call(admin, `/financial-managers/${fm.id}/banks`, { bankName: 'HDFC Bank', nickname: 'HDFC', accountNumber: '123456789012' });
    expect(nb.status).toBe(201);
    expect(nb.data.accountMasked).toBe('XXXXXXXX9012');
  });
  it('managers without finance rights cannot see Financial Managers', async () => {
    expect((await call(m2, '/financial-managers')).status).toBe(403);
  });
});

describe('shared default UPI IDs', () => {
  it('keeps pool membership alongside personal UPI and revalidates default bids', async () => {
    const defaults = (await call(admin, '/default-upis')).data.items;
    expect(defaults.length).toBeGreaterThan(0);
    const missing = (await call(admin, '/accounts?upi=missing&status=ACTIVE&pageSize=50')).data.items as any[];
    const own = (await call(admin, '/accounts?upi=own&status=ACTIVE&pageSize=1')).data.items as any[];
    const target = missing.find((x) => x.verificationStatus === 'VERIFIED') ?? missing[0];
    const r = await call(admin, `/default-upis/${defaults[0].id}/assign`, { investorIds: [target.id, own[0].id] });
    expect(r.data).toEqual({ assigned: 2, skippedWithOwnUpi: 0 });
    expect((await call(m1, `/default-upis/${defaults[0].id}/assign`, { investorIds: [target.id] })).status).toBe(403);

    const ipo = (await call(admin, '/ipos?status=OPEN&pageSize=1')).data.items[0];
    const draft = await call(admin, '/applications/draft', { ipoId: ipo.id, investorId: target.id, lots: 1 });
    expect(draft.data.application.bidStatus).toBe('DRAFT');
    expect(draft.data.issues.join(' ')).toMatch(/shared default UPI/);
    expect((await call(admin, `/applications/${draft.data.application.id}/status-events`, { kind: 'BID', toStatus: 'PREPARED' })).status).toBe(400);

    const detail = (await call(admin, `/accounts/${target.id}`)).data;
    const primary = detail.bankAccounts.find((b: any) => b.isPrimary);
    const verified = await call(admin, `/default-upis/${defaults[0].id}/assign`, { investorIds: [target.id], confirmOwnership: true });
    expect(verified.status).toBe(201);
    const refreshed = await call(admin, `/applications/${draft.data.application.id}/revalidate`, {});
    expect(refreshed.data.upiId).toBe(defaults[0].upiId);
    expect(refreshed.data.validationNotes.join(' ')).not.toMatch(/UPI/);
    await call(admin, `/accounts/${target.id}`, { bank: { id: primary.id, upiId: 'holder.own@oksbi' } }, 'PATCH');
    const after = (await call(admin, `/accounts/${target.id}`)).data.bankAccounts.find((b: any) => b.isPrimary);
    expect(after.sharedUpi.id).toBe(defaults[0].id);
    const rv = await call(admin, `/applications/${draft.data.application.id}/revalidate`, {});
    if (detail.verificationStatus === 'VERIFIED' && detail.consentScope) expect(rv.data.bidStatus).toBe('PREPARED');
  });
});
