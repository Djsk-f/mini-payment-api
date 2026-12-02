import {
  APIRequestContext,
  APIResponse,
  expect,
  request,
  test,
} from '@playwright/test';
import { randomUUID } from 'crypto';
import {
  ADMIN_EMAIL,
  ADMIN_NAME,
  BalanceResponse,
  LoginResponse,
  PaymentResponse,
  RegisterResponse,
  TEST_PASSWORD,
  TEST_WEBHOOK_SECRET,
  TokenResponse,
} from '../test/api-types';

// res.json() renvoie any côté Playwright : on force le type de sortie
async function readJson<T>(res: APIResponse): Promise<T> {
  return (await res.json()) as T;
}

test.describe('Swagger UI', () => {
  test('la page /api/docs se charge', async ({ page }) => {
    const response = await page.goto('/api/docs');
    expect(response?.status()).toBe(200);
    await expect(page.locator('.swagger-ui').first()).toBeVisible();
  });
});

test.describe('Parcours paiement de bout en bout', () => {
  let api: APIRequestContext;
  let token: string;
  let refreshToken: string;
  const tokens = new Map<string, TokenResponse>();
  // suffixe de run : email unique entre runs (login = email, pas le name)
  const runId = randomUUID().slice(0, 8);
  const uname = (base: string): string => `${base} ${runId}`;
  const emailOf = (label: string): string =>
    `${label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}-${runId}@test.local`;

  const authFor = (label: string): Record<string, string> => {
    const t = tokens.get(label);
    if (!t) throw new Error(`pas de tokens pour ${label}`);
    return { Authorization: `Bearer ${t.accessToken}` };
  };
  const auth = () => authFor(uname('PW Tester'));

  const register = async (
    name: string,
    password: string,
    initialBalance: string | number = 0,
    email?: string,
  ): Promise<RegisterResponse> => {
    const res = await api.post('/auth/register', {
      data: { email: email ?? emailOf(name), name, password, initialBalance },
    });
    expect(res.status()).toBe(201);
    return readJson<RegisterResponse>(res);
  };

  const login = async (
    email: string,
    password: string,
  ): Promise<TokenResponse> => {
    const loginRes = await api.post('/auth/login', {
      data: { email, password },
    });
    expect(loginRes.status()).toBe(200);
    const loginBody = await readJson<LoginResponse>(loginRes);
    expect(loginBody.devOtp).toBeDefined();

    const verifyRes = await api.post('/auth/verify-otp', {
      data: { challengeId: loginBody.challengeId, otp: loginBody.devOtp },
    });
    expect(verifyRes.status()).toBe(200);
    return readJson<TokenResponse>(verifyRes);
  };

  test.beforeAll(async () => {
    api = await request.newContext({ baseURL: 'http://localhost:3000' });
    const tester = uname('PW Tester');
    const testerEmail = emailOf(tester);
    await register(tester, TEST_PASSWORD, 0, testerEmail);
    const tokens0 = await login(testerEmail, TEST_PASSWORD);
    token = tokens0.accessToken;
    refreshToken = tokens0.refreshToken;
    tokens.set(tester, tokens0);

    // admin : email stable pour ADMIN_USER_EMAILS — login ou create si absent
    const adminLogin = await api.post('/auth/login', {
      data: { email: ADMIN_EMAIL, password: TEST_PASSWORD },
    });
    if (adminLogin.status() === 200) {
      const body = await readJson<LoginResponse>(adminLogin);
      const verify = await api.post('/auth/verify-otp', {
        data: { challengeId: body.challengeId, otp: body.devOtp },
      });
      expect(verify.status()).toBe(200);
      tokens.set(ADMIN_NAME, await readJson<TokenResponse>(verify));
    } else {
      await register(ADMIN_NAME, TEST_PASSWORD, 0, ADMIN_EMAIL);
      tokens.set(ADMIN_NAME, await login(ADMIN_EMAIL, TEST_PASSWORD));
    }
  });

  test.afterAll(async () => {
    await api?.dispose();
  });

  const createUser = async (
    base: string,
    initialBalance: string | number,
  ): Promise<{ id: string; label: string }> => {
    const label = uname(base);
    const email = emailOf(label);
    const user = await register(label, TEST_PASSWORD, initialBalance, email);
    tokens.set(label, await login(email, TEST_PASSWORD));
    return { id: user.id, label };
  };

  const balance = async (userId: string, actor: string): Promise<string> => {
    const res = await api.get(`/users/${userId}/balance`, {
      headers: authFor(actor),
    });
    expect(res.status()).toBe(200);
    const body = await readJson<BalanceResponse>(res);
    return body.balance;
  };

  // propriétaire = JWT, jamais d'userId dans le body
  const pay = (
    amount: string | number,
    idempotencyKey: string,
    actor: string,
    extra: Record<string, unknown> = {},
  ) =>
    api.post('/payments', {
      headers: { ...authFor(actor), 'Idempotency-Key': idempotencyKey },
      data: { amount, ...extra },
    });

  const webhook = (
    reference: string,
    status: string,
    options: { reason?: string; secret?: string } = {},
  ) =>
    api.post('/payments/webhook', {
      headers: { 'x-webhook-secret': options.secret ?? TEST_WEBHOOK_SECRET },
      data: {
        reference,
        status,
        ...(options.reason !== undefined ? { reason: options.reason } : {}),
      },
    });

  const getPayment = async (
    reference: string,
    actor: string,
  ): Promise<PaymentResponse> => {
    const res = await api.get(`/payments/${reference}`, {
      headers: authFor(actor),
    });
    expect(res.status()).toBe(200);
    return readJson<PaymentResponse>(res);
  };

  test('Auth 2FA : refresh avec accessToken → 401', async () => {
    const res = await api.post('/auth/refresh', {
      data: { refreshToken: token },
    });
    expect(res.status()).toBe(401);
  });

  test('Auth 2FA : refresh avec refreshToken valide → nouveaux tokens', async () => {
    const res = await api.post('/auth/refresh', {
      data: { refreshToken },
    });
    expect(res.status()).toBe(200);
    const body = await readJson<TokenResponse>(res);
    expect(body.accessToken).toBeDefined();
    expect(body.refreshToken).toBeDefined();
    expect(body.accessToken).not.toBe(token);
  });

  test('Scénario A : création PENDING → webhook COMPLETED → historique → rejet', async () => {
    const user = await createUser('PW Alice', 100000);

    const res = await pay(30000, randomUUID(), user.label, {
      description: 'Achat',
    });
    expect(res.status()).toBe(201);
    const payment = await readJson<PaymentResponse>(res);
    expect(payment.status).toBe('PENDING');
    expect(payment.reference).toMatch(/^PAY-[A-F0-9]{8}$/);
    expect(payment.userId).toBe(user.id);
    expect(payment.amount).toBe('30000');
    expect(payment.statusHistory).toHaveLength(1);
    expect(payment.statusHistory[0].status).toBe('PENDING');
    expect(await balance(user.id, user.label)).toBe('100000');

    // webhook sans secret → 401
    const noSecret = await api.post('/payments/webhook', {
      data: { reference: payment.reference, status: 'COMPLETED' },
    });
    expect(noSecret.status()).toBe(401);

    // webhook valide → COMPLETED + débit
    const wh = await webhook(payment.reference, 'COMPLETED', {
      reason: 'confirmation opérateur',
    });
    expect(wh.status()).toBe(200);
    const confirmed = await readJson<PaymentResponse>(wh);
    expect(confirmed.status).toBe('COMPLETED');
    expect(confirmed.statusHistory).toHaveLength(2);
    expect(await balance(user.id, user.label)).toBe('70000');

    // historique consultable
    const fetched = await getPayment(payment.reference, user.label);
    expect(fetched.status).toBe('COMPLETED');
    expect(fetched.statusHistory.map((e) => e.status)).toEqual([
      'PENDING',
      'COMPLETED',
    ]);

    // paiement finalisé : toute re-modification est rejetée
    const rework = await webhook(payment.reference, 'FAILED');
    expect(rework.status()).toBe(400);
    const still = await getPayment(payment.reference, user.label);
    expect(still.statusHistory).toHaveLength(2);
    expect(await balance(user.id, user.label)).toBe('70000');
  });

  test('Scénario B : solde insuffisant au webhook → 400, solde réel inchangé', async () => {
    const user = await createUser('PW Bob', 20000);

    const res = await pay(35000, randomUUID(), user.label);
    expect(res.status()).toBe(201);
    const payment = await readJson<PaymentResponse>(res);
    expect(payment.status).toBe('PENDING');

    const wh = await webhook(payment.reference, 'COMPLETED');
    expect(wh.status()).toBe(400);

    expect(await balance(user.id, user.label)).toBe('20000');
    const fetched = await getPayment(payment.reference, user.label);
    expect(fetched.status).toBe('PENDING');
    expect(fetched.statusHistory).toHaveLength(1);
  });

  test('Scénario C : même Idempotency-Key → un seul débit après webhook', async () => {
    const user = await createUser('PW Carl', 100000);
    const key = randomUUID();

    const first = await pay(30000, key, user.label);
    expect(first.status()).toBe(201);
    const firstPayment = await readJson<PaymentResponse>(first);

    const second = await pay(30000, key, user.label);
    expect(second.status()).toBe(201);
    const secondPayment = await readJson<PaymentResponse>(second);
    expect(secondPayment.reference).toBe(firstPayment.reference);

    expect(await balance(user.id, user.label)).toBe('100000');

    const wh = await webhook(firstPayment.reference, 'COMPLETED');
    expect(wh.status()).toBe(200);
    expect(await balance(user.id, user.label)).toBe('70000');

    // webhook rejoué → finalisé
    const replay = await webhook(firstPayment.reference, 'COMPLETED');
    expect(replay.status()).toBe(400);
    expect(await balance(user.id, user.label)).toBe('70000');
  });

  test('Idempotence : même clé + montant différent → 409, aucun second paiement', async () => {
    const user = await createUser('PW Delta', 100000);
    const key = randomUUID();

    const first = await pay(30000, key, user.label);
    expect(first.status()).toBe(201);

    const conflict = await pay(40000, key, user.label);
    expect(conflict.status()).toBe(409);

    expect(await balance(user.id, user.label)).toBe('100000');
    const history = await api.get(`/users/${user.id}/payments`, {
      headers: authFor(user.label),
    });
    const items = await readJson<PaymentResponse[]>(history);
    expect(items).toHaveLength(1);
  });

  test('Idempotence : même clé + utilisateur différent → 409', async () => {
    const e1 = await createUser('PW E1', 100000);
    const e2 = await createUser('PW E2', 100000);
    const key = randomUUID();

    const ok = await pay(30000, key, e1.label);
    expect(ok.status()).toBe(201);

    const conflict = await pay(30000, key, e2.label);
    expect(conflict.status()).toBe(409);

    expect(await balance(e1.id, e1.label)).toBe('100000');
    expect(await balance(e2.id, e2.label)).toBe('100000');
    const history = await api.get(`/users/${e2.id}/payments`, {
      headers: authFor(e2.label),
    });
    const items = await readJson<PaymentResponse[]>(history);
    expect(items).toHaveLength(0);
  });

  test('Scénario D : concurrence 80k + 50k → webhooks concurrents, un seul passe', async () => {
    const user = await createUser('PW Dana', 100000);

    const [r1, r2] = await Promise.all([
      pay(80000, randomUUID(), user.label),
      pay(50000, randomUUID(), user.label),
    ]);
    expect(r1.status()).toBe(201);
    expect(r2.status()).toBe(201);
    expect(await balance(user.id, user.label)).toBe('100000');

    const p1 = await readJson<PaymentResponse>(r1);
    const p2 = await readJson<PaymentResponse>(r2);

    const [w1, w2] = await Promise.all([
      webhook(p1.reference, 'COMPLETED'),
      webhook(p2.reference, 'COMPLETED'),
    ]);

    const statuses = [w1.status(), w2.status()].sort();
    expect(statuses).toEqual([200, 400]);

    const finalBalance = await balance(user.id, user.label);
    expect(['20000', '50000']).toContain(finalBalance);
  });

  test('Scénario E : simulateError → 500, rollback : solde et historique intacts', async () => {
    const user = await createUser('PW Eve', 50000);

    const res = await pay(10000, randomUUID(), user.label, {
      simulateError: true,
    });
    expect(res.status()).toBe(500);

    expect(await balance(user.id, user.label)).toBe('50000');

    const history = await api.get(`/users/${user.id}/payments`, {
      headers: authFor(user.label),
    });
    const items = await readJson<PaymentResponse[]>(history);
    expect(items).toHaveLength(0);
  });

  test('Précision : solde au-delà de MAX_SAFE_INTEGER exact après débit', async () => {
    const initial = '9007199254740993';
    const user = await createUser('PW Precise', initial);
    expect(await balance(user.id, user.label)).toBe(initial);

    const res = await pay(100000, randomUUID(), user.label);
    expect(res.status()).toBe(201);
    const payment = await readJson<PaymentResponse>(res);
    expect(payment.amount).toBe('100000');

    const wh = await webhook(payment.reference, 'COMPLETED');
    expect(wh.status()).toBe(200);

    expect(await balance(user.id, user.label)).toBe('9007199254640993');
  });

  test("Autorisation : l'accès aux ressources d'un autre utilisateur → 403", async () => {
    const alice = await createUser('PW AuthAlice', 100000);
    const bob = await createUser('PW AuthBob', 50000);

    const payRes = await pay(10000, randomUUID(), bob.label);
    expect(payRes.status()).toBe(201);
    const bobPayment = await readJson<PaymentResponse>(payRes);

    // débit réel via webhook pour vérifier l'état en base
    const wh = await webhook(bobPayment.reference, 'COMPLETED');
    expect(wh.status()).toBe(200);

    // Alice ne voit ni solde, ni historique, ni paiement de Bob
    const bal = await api.get(`/users/${bob.id}/balance`, {
      headers: authFor(alice.label),
    });
    expect(bal.status()).toBe(403);

    const hist = await api.get(`/users/${bob.id}/payments`, {
      headers: authFor(alice.label),
    });
    expect(hist.status()).toBe(403);

    const detail = await api.get(`/payments/${bobPayment.reference}`, {
      headers: authFor(alice.label),
    });
    expect(detail.status()).toBe(403);

    // propriétaire OK, admin OK
    expect(await balance(bob.id, bob.label)).toBe('40000');
    const adminBal = await api.get(`/users/${bob.id}/balance`, {
      headers: authFor(ADMIN_NAME),
    });
    expect(adminBal.status()).toBe(200);
    expect((await readJson<BalanceResponse>(adminBal)).balance).toBe('40000');

    // POST /users : USER → 403, ADMIN → 201
    const forbidden = await api.post('/users', {
      headers: authFor(alice.label),
      data: {
        email: `pw-hacker-${runId}@test.local`,
        name: `PW Hacker ${runId}`,
        password: TEST_PASSWORD,
        initialBalance: 1,
      },
    });
    expect(forbidden.status()).toBe(403);

    const created = await api.post('/users', {
      headers: authFor(ADMIN_NAME),
      data: {
        email: `pw-by-admin-${runId}@test.local`,
        name: `PW ByAdmin ${runId}`,
        password: TEST_PASSWORD,
        initialBalance: 42,
      },
    });
    expect(created.status()).toBe(201);
    expect((await readJson<RegisterResponse>(created)).balance).toBe('42');
  });

  test('userId dans le body de POST /payments → 400 (whitelist)', async () => {
    const res = await api.post('/payments', {
      headers: { ...auth(), 'Idempotency-Key': randomUUID() },
      data: { userId: randomUUID(), amount: 1000 },
    });
    expect(res.status()).toBe(400);
  });
});
