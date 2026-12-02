import {
  APIRequestContext,
  APIResponse,
  expect,
  request,
  test,
} from '@playwright/test';
import { randomUUID } from 'crypto';
import {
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

  const auth = () => ({ Authorization: `Bearer ${token}` });

  const register = async (
    name: string,
    password: string,
    initialBalance = 0,
  ): Promise<RegisterResponse> => {
    const res = await api.post('/auth/register', {
      data: { name, password, initialBalance },
    });
    expect(res.status()).toBe(201);
    return readJson<RegisterResponse>(res);
  };

  const login = async (
    name: string,
    password: string,
  ): Promise<TokenResponse> => {
    const loginRes = await api.post('/auth/login', {
      data: { name, password },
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
    await register('PW Tester', TEST_PASSWORD, 0);
    const tokens = await login('PW Tester', TEST_PASSWORD);
    token = tokens.accessToken;
    refreshToken = tokens.refreshToken;
  });

  test.afterAll(async () => {
    await api?.dispose();
  });

  const createUser = async (
    name: string,
    initialBalance: number,
  ): Promise<string> => {
    const res = await api.post('/users', {
      headers: auth(),
      data: { name, password: TEST_PASSWORD, initialBalance },
    });
    expect(res.status()).toBe(201);
    const body = await readJson<RegisterResponse>(res);
    return body.id;
  };

  const balance = async (userId: string): Promise<number> => {
    const res = await api.get(`/users/${userId}/balance`, { headers: auth() });
    expect(res.status()).toBe(200);
    const body = await readJson<{ userId: string; balance: number }>(res);
    return body.balance;
  };

  const pay = (
    userId: string,
    amount: number,
    idempotencyKey: string,
    extra: Record<string, unknown> = {},
  ) =>
    api.post('/payments', {
      headers: { ...auth(), 'Idempotency-Key': idempotencyKey },
      data: { userId, amount, ...extra },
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

  const getPayment = async (reference: string): Promise<PaymentResponse> => {
    const res = await api.get(`/payments/${reference}`, { headers: auth() });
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
    const userId = await createUser('PW Alice', 100000);

    const res = await pay(userId, 30000, randomUUID(), {
      description: 'Achat',
    });
    expect(res.status()).toBe(201);
    const payment = await readJson<PaymentResponse>(res);
    expect(payment.status).toBe('PENDING');
    expect(payment.reference).toMatch(/^PAY-[A-F0-9]{8}$/);
    expect(payment.statusHistory).toHaveLength(1);
    expect(payment.statusHistory[0].status).toBe('PENDING');
    expect(await balance(userId)).toBe(100000);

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
    expect(await balance(userId)).toBe(70000);

    // historique consultable
    const fetched = await getPayment(payment.reference);
    expect(fetched.status).toBe('COMPLETED');
    expect(fetched.statusHistory.map((e) => e.status)).toEqual([
      'PENDING',
      'COMPLETED',
    ]);

    // paiement finalisé : toute re-modification est rejetée
    const rework = await webhook(payment.reference, 'FAILED');
    expect(rework.status()).toBe(400);
    const still = await getPayment(payment.reference);
    expect(still.statusHistory).toHaveLength(2);
    expect(await balance(userId)).toBe(70000);
  });

  test('Scénario B : solde insuffisant au webhook → 400, PENDING intact', async () => {
    const userId = await createUser('PW Bob', 20000);

    const res = await pay(userId, 35000, randomUUID());
    expect(res.status()).toBe(201);
    const payment = await readJson<PaymentResponse>(res);
    expect(payment.status).toBe('PENDING');

    const wh = await webhook(payment.reference, 'COMPLETED');
    expect(wh.status()).toBe(400);

    expect(await balance(userId)).toBe(20000);
    const fetched = await getPayment(payment.reference);
    expect(fetched.status).toBe('PENDING');
    expect(fetched.statusHistory).toHaveLength(1);
  });

  test('Scénario C : même Idempotency-Key → un seul débit après webhook', async () => {
    const userId = await createUser('PW Carl', 100000);
    const key = randomUUID();

    const first = await pay(userId, 30000, key);
    expect(first.status()).toBe(201);
    const firstPayment = await readJson<PaymentResponse>(first);

    const second = await pay(userId, 30000, key);
    expect(second.status()).toBe(201);
    const secondPayment = await readJson<PaymentResponse>(second);
    expect(secondPayment.reference).toBe(firstPayment.reference);

    expect(await balance(userId)).toBe(100000);

    const wh = await webhook(firstPayment.reference, 'COMPLETED');
    expect(wh.status()).toBe(200);
    expect(await balance(userId)).toBe(70000);

    // webhook rejoué → finalisé
    const replay = await webhook(firstPayment.reference, 'COMPLETED');
    expect(replay.status()).toBe(400);
    expect(await balance(userId)).toBe(70000);
  });

  test('Scénario D : concurrence 80k + 50k → webhooks concurrents, un seul passe', async () => {
    const userId = await createUser('PW Dana', 100000);

    const [r1, r2] = await Promise.all([
      pay(userId, 80000, randomUUID()),
      pay(userId, 50000, randomUUID()),
    ]);
    expect(r1.status()).toBe(201);
    expect(r2.status()).toBe(201);
    expect(await balance(userId)).toBe(100000);

    const p1 = await readJson<PaymentResponse>(r1);
    const p2 = await readJson<PaymentResponse>(r2);

    const [w1, w2] = await Promise.all([
      webhook(p1.reference, 'COMPLETED'),
      webhook(p2.reference, 'COMPLETED'),
    ]);

    const statuses = [w1.status(), w2.status()].sort();
    expect(statuses).toEqual([200, 400]);

    const finalBalance = await balance(userId);
    expect(finalBalance).toBeGreaterThanOrEqual(0);
    expect([20000, 50000]).toContain(finalBalance);
  });

  test('Scénario E : simulateError → 500, aucun paiement créé', async () => {
    const userId = await createUser('PW Eve', 50000);

    const res = await pay(userId, 10000, randomUUID(), { simulateError: true });
    expect(res.status()).toBe(500);

    expect(await balance(userId)).toBe(50000);

    const history = await api.get(`/users/${userId}/payments`, {
      headers: auth(),
    });
    const items = await readJson<PaymentResponse[]>(history);
    expect(items).toHaveLength(0);
  });
});
