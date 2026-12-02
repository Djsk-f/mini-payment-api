import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'crypto';
import type { Server } from 'node:http';
import { AppModule } from '../src/app.module';
import {
  BalanceResponse,
  LoginResponse,
  PaymentResponse,
  RegisterResponse,
  TEST_PASSWORD,
  TEST_WEBHOOK_SECRET,
  TokenResponse,
} from './api-types';

jest.setTimeout(30000);

describe('Mini Payment API (e2e)', () => {
  let app: INestApplication;
  let token: string;
  let refreshToken: string;
  let server: Server;

  const auth = () => ({ Authorization: `Bearer ${token}` });

  const register = async (
    name: string,
    password: string,
    initialBalance = 0,
  ): Promise<RegisterResponse> => {
    const res = await request(server)
      .post('/auth/register')
      .send({ name, password, initialBalance })
      .expect(201);
    return res.body as RegisterResponse;
  };

  // login → OTP (devOtp) → verify → tokens
  const login = async (
    name: string,
    password: string,
  ): Promise<TokenResponse> => {
    const loginRes = await request(server)
      .post('/auth/login')
      .send({ name, password })
      .expect(200);
    const loginBody = loginRes.body as LoginResponse;
    expect(loginBody.devOtp).toBeDefined();
    const verifyRes = await request(server)
      .post('/auth/verify-otp')
      .send({ challengeId: loginBody.challengeId, otp: loginBody.devOtp })
      .expect(200);
    return verifyRes.body as TokenResponse;
  };

  const createUser = async (
    name: string,
    initialBalance: number,
  ): Promise<RegisterResponse> => {
    const res = await request(server)
      .post('/users')
      .set(auth())
      .send({ name, password: TEST_PASSWORD, initialBalance })
      .expect(201);
    return res.body as RegisterResponse;
  };

  const balance = async (userId: string): Promise<number> => {
    const res = await request(server)
      .get(`/users/${userId}/balance`)
      .set(auth())
      .expect(200);
    return (res.body as BalanceResponse).balance;
  };

  const pay = (
    userId: string,
    amount: number,
    idempotencyKey: string,
    extra: Record<string, unknown> = {},
  ) =>
    request(server)
      .post('/payments')
      .set(auth())
      .set('Idempotency-Key', idempotencyKey)
      .send({ userId, amount, ...extra });

  const webhook = (
    reference: string,
    status: string,
    options: { reason?: string; secret?: string } = {},
  ) =>
    request(server)
      .post('/payments/webhook')
      .set('x-webhook-secret', options.secret ?? TEST_WEBHOOK_SECRET)
      .send({
        reference,
        status,
        ...(options.reason !== undefined ? { reason: options.reason } : {}),
      });

  const getPayment = async (reference: string): Promise<PaymentResponse> => {
    const res = await request(server)
      .get(`/payments/${reference}`)
      .set(auth())
      .expect(200);
    return res.body as PaymentResponse;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Server;

    await register('Tester', TEST_PASSWORD, 0);
    const tokens = await login('Tester', TEST_PASSWORD);
    token = tokens.accessToken;
    refreshToken = tokens.refreshToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Authentification 2FA', () => {
    it('login avec mauvais mot de passe → 401', async () => {
      await request(server)
        .post('/auth/login')
        .send({ name: 'Tester', password: 'WrongPass1' })
        .expect(401);
    });

    it('verify-otp avec OTP incorrect → 401', async () => {
      const loginRes = await request(server)
        .post('/auth/login')
        .send({ name: 'Tester', password: TEST_PASSWORD })
        .expect(200);
      const loginBody = loginRes.body as LoginResponse;

      await request(server)
        .post('/auth/verify-otp')
        .send({ challengeId: loginBody.challengeId, otp: '000000' })
        .expect(401);
    });

    it('verify-otp avec challenge inconnu → 401', async () => {
      await request(server)
        .post('/auth/verify-otp')
        .send({ challengeId: randomUUID(), otp: '123456' })
        .expect(401);
    });

    it('refresh avec un accessToken → 401 (type=refresh exigé)', async () => {
      await request(server)
        .post('/auth/refresh')
        .send({ refreshToken: token })
        .expect(401);
    });

    it('refresh avec un refreshToken valide → nouveaux tokens', async () => {
      const res = await request(server)
        .post('/auth/refresh')
        .send({ refreshToken })
        .expect(200);
      const body = res.body as TokenResponse;
      expect(body.accessToken).toBeDefined();
      expect(body.refreshToken).toBeDefined();
      expect(body.accessToken).not.toBe(token);
    });

    it('register sans mot de passe → 400', async () => {
      await request(server)
        .post('/auth/register')
        .send({ name: 'NoPass' })
        .expect(400);
    });

    it('un refresh token ne protège pas les routes (401)', async () => {
      await request(server)
        .get(`/users/${randomUUID()}/balance`)
        .set({ Authorization: `Bearer ${refreshToken}` })
        .expect(401);
    });
  });

  describe('Cycle de vie des paiements', () => {
    it('création → PENDING, historique initial, webhook sans secret → 401', async () => {
      const user = await createUser('Alice', 100000);

      const res = await pay(user.id, 30000, randomUUID(), {
        description: 'Achat produit',
      }).expect(201);
      const payment = res.body as PaymentResponse;
      expect(payment.status).toBe('PENDING');
      expect(payment.reference).toMatch(/^PAY-[A-F0-9]{8}$/);
      expect(payment.statusHistory).toHaveLength(1);
      expect(payment.statusHistory[0]).toMatchObject({
        status: 'PENDING',
        reason: 'création',
      });
      expect(payment.statusHistory[0].changedAt).toBeDefined();

      // pas de débit tant que le webhook n'est pas venu
      expect(await balance(user.id)).toBe(100000);

      // secret absent ou incorrect → 401
      await request(server)
        .post('/payments/webhook')
        .send({ reference: payment.reference, status: 'COMPLETED' })
        .expect(401);
      await webhook(payment.reference, 'COMPLETED', {
        secret: 'mauvais-secret',
      }).expect(401);

      // webhook valide → COMPLETED + débit
      const wh = await webhook(payment.reference, 'COMPLETED', {
        reason: 'confirmation opérateur',
      }).expect(200);
      const confirmed = wh.body as PaymentResponse;
      expect(confirmed.status).toBe('COMPLETED');
      expect(confirmed.statusHistory).toHaveLength(2);
      expect(confirmed.statusHistory[1]).toMatchObject({
        status: 'COMPLETED',
        reason: 'confirmation opérateur',
      });

      expect(await balance(user.id)).toBe(70000);

      // consultation : statut + historique
      const fetched = await getPayment(payment.reference);
      expect(fetched.status).toBe('COMPLETED');
      expect(fetched.statusHistory).toHaveLength(2);

      // un paiement finalisé ne peut plus changer
      await webhook(payment.reference, 'FAILED').expect(400);
      await webhook(payment.reference, 'CANCELLED').expect(400);
      await webhook(payment.reference, 'PROCESSING').expect(400);

      // l'historique n'a pas bougé après les rejets
      const after = await getPayment(payment.reference);
      expect(after.statusHistory).toHaveLength(2);
      expect(await balance(user.id)).toBe(70000);
    });

    it('transitions valides : PENDING → PROCESSING → COMPLETED', async () => {
      const user = await createUser('Proc', 50000);

      const res = await pay(user.id, 10000, randomUUID()).expect(201);
      const payment = res.body as PaymentResponse;

      const processing = await webhook(payment.reference, 'PROCESSING', {
        reason: "en cours chez l'opérateur",
      }).expect(200);
      expect((processing.body as PaymentResponse).status).toBe('PROCESSING');
      expect(await balance(user.id)).toBe(50000);

      const done = await webhook(payment.reference, 'COMPLETED').expect(200);
      const doneBody = done.body as PaymentResponse;
      expect(doneBody.status).toBe('COMPLETED');
      expect(doneBody.statusHistory.map((e) => e.status)).toEqual([
        'PENDING',
        'PROCESSING',
        'COMPLETED',
      ]);
      expect(await balance(user.id)).toBe(40000);
    });

    it('FAILED est final : re-modification rejetée, pas de débit', async () => {
      const user = await createUser('Fail', 10000);

      const res = await pay(user.id, 5000, randomUUID()).expect(201);
      const payment = res.body as PaymentResponse;

      await webhook(payment.reference, 'FAILED', {
        reason: 'refus opérateur',
      }).expect(200);

      expect(await balance(user.id)).toBe(10000);

      await webhook(payment.reference, 'COMPLETED').expect(400);
      await webhook(payment.reference, 'PENDING').expect(400);

      const fetched = await getPayment(payment.reference);
      expect(fetched.status).toBe('FAILED');
      expect(fetched.statusHistory).toHaveLength(2);
    });

    it('webhook COMPLETED avec solde insuffisant → 400, statut inchangé', async () => {
      const user = await createUser('Bob', 20000);

      const res = await pay(user.id, 35000, randomUUID()).expect(201);
      const payment = res.body as PaymentResponse;
      expect(payment.status).toBe('PENDING');

      await webhook(payment.reference, 'COMPLETED').expect(400);

      expect(await balance(user.id)).toBe(20000);

      const fetched = await getPayment(payment.reference);
      expect(fetched.status).toBe('PENDING');
      expect(fetched.statusHistory).toHaveLength(1);
    });

    it('webhook sur référence inconnue → 404', async () => {
      await webhook('PAY-DEADBEED', 'COMPLETED').expect(404);
    });

    it('transitions interdites depuis PROCESSING → PENDING → 400', async () => {
      const user = await createUser('Back', 10000);
      const res = await pay(user.id, 1000, randomUUID()).expect(201);
      const payment = res.body as PaymentResponse;

      await webhook(payment.reference, 'PROCESSING').expect(200);
      await webhook(payment.reference, 'PENDING').expect(400);
    });
  });

  it('Scénario C : même Idempotency-Key → un seul paiement, un seul débit', async () => {
    const user = await createUser('Carl', 100000);
    const key = randomUUID();

    const first = await pay(user.id, 30000, key).expect(201);
    const second = await pay(user.id, 30000, key).expect(201);

    const firstPayment = first.body as PaymentResponse;
    const secondPayment = second.body as PaymentResponse;
    expect(secondPayment.reference).toBe(firstPayment.reference);
    expect(secondPayment.status).toBe('PENDING');

    // toujours aucun débit (aucun webhook)
    expect(await balance(user.id)).toBe(100000);

    // un seul webhook confirme → un seul débit
    await webhook(firstPayment.reference, 'COMPLETED').expect(200);
    expect(await balance(user.id)).toBe(70000);

    // rejouer le webhook sur le même paiement → finalisé
    await webhook(firstPayment.reference, 'COMPLETED').expect(400);
    expect(await balance(user.id)).toBe(70000);
  });

  it('Scénario D : concurrence 80k + 50k → webhook concurrent, un seul passe', async () => {
    const user = await createUser('Dana', 100000);

    // les deux créations passent (aucun débit en PENDING)
    const [r1, r2] = await Promise.all([
      pay(user.id, 80000, randomUUID()),
      pay(user.id, 50000, randomUUID()),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(await balance(user.id)).toBe(100000);

    const p1 = r1.body as PaymentResponse;
    const p2 = r2.body as PaymentResponse;

    // webhooks COMPLETED concurrent : verrou pessimiste → un seul débit
    const [w1, w2] = await Promise.all([
      webhook(p1.reference, 'COMPLETED'),
      webhook(p2.reference, 'COMPLETED'),
    ]);

    const statuses = [w1.status, w2.status].sort();
    expect(statuses).toEqual([200, 400]);

    const finalBalance = await balance(user.id);
    expect(finalBalance).toBeGreaterThanOrEqual(0);
    // un seul débit : soit 20000 (80k passé), soit 50000 (50k passé)
    expect([20000, 50000]).toContain(finalBalance);
  });

  it('Scénario E : simulateError → 500, aucun paiement créé', async () => {
    const user = await createUser('Eve', 50000);

    await pay(user.id, 10000, randomUUID(), { simulateError: true }).expect(
      500,
    );

    expect(await balance(user.id)).toBe(50000);

    const history = await request(server)
      .get(`/users/${user.id}/payments`)
      .set(auth())
      .expect(200);
    expect(history.body as PaymentResponse[]).toHaveLength(0);
  });

  it('rejet : sans Idempotency-Key → 400', async () => {
    const user = await createUser('Frank', 1000);
    await request(server)
      .post('/payments')
      .set(auth())
      .send({ userId: user.id, amount: 100 })
      .expect(400);
  });

  it('rejet : sans JWT → 401', async () => {
    await request(server).get(`/users/${randomUUID()}/balance`).expect(401);
  });
});
