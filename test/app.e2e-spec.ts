import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'crypto';
import type { Server } from 'node:http';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import {
  ADMIN_NAME,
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
  // suffixe de run : le nom n'est pas unique en base, login trouverait
  // le user d'un run précédent si on réutilise la même DB
  const runId = randomUUID().slice(0, 8);
  const uname = (base: string): string => `${base} ${runId}`;

  // tokens nominatifs pour les tests d'isolation
  const tokens = new Map<string, TokenResponse>();
  const authFor = (label: string): Record<string, string> => {
    const t = tokens.get(label);
    if (!t) throw new Error(`pas de tokens pour ${label}`);
    return { Authorization: `Bearer ${t.accessToken}` };
  };

  const register = async (
    name: string,
    password: string,
    initialBalance: string | number = 0,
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

  // création publique via register (POST /users est admin)
  const createUser = async (
    base: string,
    initialBalance: string | number,
  ): Promise<RegisterResponse & { label: string }> => {
    const label = uname(base);
    const user = await register(label, TEST_PASSWORD, initialBalance);
    const t = await login(label, TEST_PASSWORD);
    tokens.set(label, t);
    return { ...user, label };
  };

  const balance = async (userId: string, actor: string): Promise<string> => {
    const res = await request(server)
      .get(`/users/${userId}/balance`)
      .set(authFor(actor))
      .expect(200);
    return (res.body as BalanceResponse).balance;
  };

  // le propriétaire vient toujours du JWT — jamais d'userId dans le body
  const pay = (
    amount: string | number,
    idempotencyKey: string,
    actor: string,
    extra: Record<string, unknown> = {},
  ) =>
    request(server)
      .post('/payments')
      .set(authFor(actor))
      .set('Idempotency-Key', idempotencyKey)
      .send({ amount, ...extra });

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

  const getPayment = async (
    reference: string,
    actor: string,
  ): Promise<PaymentResponse> => {
    const res = await request(server)
      .get(`/payments/${reference}`)
      .set(authFor(actor))
      .expect(200);
    return res.body as PaymentResponse;
  };

  beforeAll(async () => {
    // doit être posé avant la création des users (rôle resolveRole)
    process.env.ADMIN_USER_NAMES = ADMIN_NAME;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Server;

    // base propre : évite les collisions de noms entre runs Jest
    const ds = app.get(DataSource);
    await ds.query('TRUNCATE payments, users CASCADE');

    const testerLabel = uname('Tester');
    await register(testerLabel, TEST_PASSWORD, 0);
    const t = await login(testerLabel, TEST_PASSWORD);
    token = t.accessToken;
    refreshToken = t.refreshToken;
    tokens.set(testerLabel, t);

    await register(ADMIN_NAME, TEST_PASSWORD, 0);
    tokens.set(ADMIN_NAME, await login(ADMIN_NAME, TEST_PASSWORD));
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Authentification 2FA', () => {
    it('login avec mauvais mot de passe → 401', async () => {
      await request(server)
        .post('/auth/login')
        .send({ name: uname('Tester'), password: 'WrongPass1' })
        .expect(401);
    });

    it('verify-otp avec OTP incorrect → 401', async () => {
      const loginRes = await request(server)
        .post('/auth/login')
        .send({ name: uname('Tester'), password: TEST_PASSWORD })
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

      const res = await pay(30000, randomUUID(), user.label, {
        description: 'Achat produit',
      }).expect(201);
      const payment = res.body as PaymentResponse;
      expect(payment.status).toBe('PENDING');
      expect(payment.reference).toMatch(/^PAY-[A-F0-9]{8}$/);
      expect(payment.userId).toBe(user.id);
      expect(payment.amount).toBe('30000');
      expect(payment.statusHistory).toHaveLength(1);
      expect(payment.statusHistory[0]).toMatchObject({
        status: 'PENDING',
        reason: 'création',
      });
      expect(payment.statusHistory[0].changedAt).toBeDefined();

      // pas de débit tant que le webhook n'est pas venu
      expect(await balance(user.id, user.label)).toBe('100000');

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

      expect(await balance(user.id, user.label)).toBe('70000');

      // consultation : statut + historique
      const fetched = await getPayment(payment.reference, user.label);
      expect(fetched.status).toBe('COMPLETED');
      expect(fetched.statusHistory).toHaveLength(2);

      // un paiement finalisé ne peut plus changer
      await webhook(payment.reference, 'FAILED').expect(400);
      await webhook(payment.reference, 'CANCELLED').expect(400);
      await webhook(payment.reference, 'PROCESSING').expect(400);

      // l'historique n'a pas bougé après les rejets
      const after = await getPayment(payment.reference, user.label);
      expect(after.statusHistory).toHaveLength(2);
      expect(await balance(user.id, user.label)).toBe('70000');
    });

    it('transitions valides : PENDING → PROCESSING → COMPLETED', async () => {
      const user = await createUser('Proc', 50000);

      const res = await pay(10000, randomUUID(), user.label).expect(201);
      const payment = res.body as PaymentResponse;

      const processing = await webhook(payment.reference, 'PROCESSING', {
        reason: "en cours chez l'opérateur",
      }).expect(200);
      expect((processing.body as PaymentResponse).status).toBe('PROCESSING');
      expect(await balance(user.id, user.label)).toBe('50000');

      const done = await webhook(payment.reference, 'COMPLETED').expect(200);
      const doneBody = done.body as PaymentResponse;
      expect(doneBody.status).toBe('COMPLETED');
      expect(doneBody.statusHistory.map((e) => e.status)).toEqual([
        'PENDING',
        'PROCESSING',
        'COMPLETED',
      ]);
      expect(await balance(user.id, user.label)).toBe('40000');
    });

    it('FAILED est final : re-modification rejetée, pas de débit', async () => {
      const user = await createUser('Fail', 10000);

      const res = await pay(5000, randomUUID(), user.label).expect(201);
      const payment = res.body as PaymentResponse;

      await webhook(payment.reference, 'FAILED', {
        reason: 'refus opérateur',
      }).expect(200);

      expect(await balance(user.id, user.label)).toBe('10000');

      await webhook(payment.reference, 'COMPLETED').expect(400);
      await webhook(payment.reference, 'PENDING').expect(400);

      const fetched = await getPayment(payment.reference, user.label);
      expect(fetched.status).toBe('FAILED');
      expect(fetched.statusHistory).toHaveLength(2);
    });

    it('webhook COMPLETED avec solde insuffisant → 400, solde réel inchangé', async () => {
      const user = await createUser('Bob', 20000);

      const res = await pay(35000, randomUUID(), user.label).expect(201);
      const payment = res.body as PaymentResponse;
      expect(payment.status).toBe('PENDING');

      await webhook(payment.reference, 'COMPLETED').expect(400);

      // état en base via l'API (pas seulement le code HTTP)
      expect(await balance(user.id, user.label)).toBe('20000');

      const fetched = await getPayment(payment.reference, user.label);
      expect(fetched.status).toBe('PENDING');
      expect(fetched.statusHistory).toHaveLength(1);
    });

    it('webhook sur référence inconnue → 404', async () => {
      await webhook('PAY-DEADBEED', 'COMPLETED').expect(404);
    });

    it('transitions interdites depuis PROCESSING → PENDING → 400', async () => {
      const back = await createUser('Back', 10000);
      const res = await pay(1000, randomUUID(), back.label).expect(201);
      const payment = res.body as PaymentResponse;

      await webhook(payment.reference, 'PROCESSING').expect(200);
      await webhook(payment.reference, 'PENDING').expect(400);
    });
  });

  describe('Idempotence', () => {
    it('même clé + mêmes params → un seul paiement, un seul débit', async () => {
      const user = await createUser('Carl', 100000);
      const key = randomUUID();

      const first = await pay(30000, key, user.label).expect(201);
      const second = await pay(30000, key, user.label).expect(201);

      const firstPayment = first.body as PaymentResponse;
      const secondPayment = second.body as PaymentResponse;
      expect(secondPayment.reference).toBe(firstPayment.reference);
      expect(secondPayment.status).toBe('PENDING');

      expect(await balance(user.id, user.label)).toBe('100000');

      await webhook(firstPayment.reference, 'COMPLETED').expect(200);
      expect(await balance(user.id, user.label)).toBe('70000');

      await webhook(firstPayment.reference, 'COMPLETED').expect(400);
      expect(await balance(user.id, user.label)).toBe('70000');
    });

    it('même clé + montant différent → 409, aucun second paiement', async () => {
      const user = await createUser('Delta', 100000);
      const key = randomUUID();

      const first = await pay(30000, key, user.label).expect(201);
      const firstRef = (first.body as PaymentResponse).reference;

      await pay(40000, key, user.label).expect(409);

      // état réel : toujours un seul paiement, solde intact
      expect(await balance(user.id, user.label)).toBe('100000');
      const history = await request(server)
        .get(`/users/${user.id}/payments`)
        .set(authFor(user.label))
        .expect(200);
      const items = history.body as PaymentResponse[];
      expect(items).toHaveLength(1);
      expect(items[0].reference).toBe(firstRef);
    });

    it('même clé + utilisateur différent → 409', async () => {
      const e1 = await createUser('E1', 100000);
      const e2 = await createUser('E2', 100000);
      const key = randomUUID();

      await pay(30000, key, e1.label).expect(201);
      await pay(30000, key, e2.label).expect(409);

      // E2 n'a aucun paiement ni débit
      const history = await request(server)
        .get(`/users/${e2.id}/payments`)
        .set(authFor(e2.label))
        .expect(200);
      expect(history.body as PaymentResponse[]).toHaveLength(0);
      expect(await balance(e1.id, e1.label)).toBe('100000');
      expect(await balance(e2.id, e2.label)).toBe('100000');
    });

    it('créations concurrentes même clé → un seul paiement gagnant', async () => {
      const user = await createUser('Race', 100000);
      const key = randomUUID();

      const [r1, r2] = await Promise.all([
        pay(30000, key, user.label),
        pay(30000, key, user.label),
      ]);

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      const p1 = r1.body as PaymentResponse;
      const p2 = r2.body as PaymentResponse;
      expect(p1.reference).toBe(p2.reference);

      const history = await request(server)
        .get(`/users/${user.id}/payments`)
        .set(authFor(user.label))
        .expect(200);
      expect(history.body as PaymentResponse[]).toHaveLength(1);

      // un seul débit après webhook rejoué → finalisé
      await webhook(p1.reference, 'COMPLETED').expect(200);
      await webhook(p1.reference, 'COMPLETED').expect(400);
      expect(await balance(user.id, user.label)).toBe('70000');
    });
  });

  describe('Concurrence et rollback', () => {
    it('webhooks concurrents 80k + 50k → un seul débit', async () => {
      const user = await createUser('Dana', 100000);

      const [r1, r2] = await Promise.all([
        pay(80000, randomUUID(), user.label),
        pay(50000, randomUUID(), user.label),
      ]);
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(await balance(user.id, user.label)).toBe('100000');

      const p1 = r1.body as PaymentResponse;
      const p2 = r2.body as PaymentResponse;

      const [w1, w2] = await Promise.all([
        webhook(p1.reference, 'COMPLETED'),
        webhook(p2.reference, 'COMPLETED'),
      ]);

      const statuses = [w1.status, w2.status].sort();
      expect(statuses).toEqual([200, 400]);

      const finalBalance = await balance(user.id, user.label);
      // un seul débit : soit 20000 (80k passé), soit 50000 (50k passé)
      expect(['20000', '50000']).toContain(finalBalance);
    });

    it('simulateError → 500, rollback : solde et historique intacts', async () => {
      const user = await createUser('Eve', 50000);

      await pay(10000, randomUUID(), user.label, {
        simulateError: true,
      }).expect(500);

      expect(await balance(user.id, user.label)).toBe('50000');

      const history = await request(server)
        .get(`/users/${user.id}/payments`)
        .set(authFor(user.label))
        .expect(200);
      expect(history.body as PaymentResponse[]).toHaveLength(0);
    });

    it('simulateError → 400 en production (simulé)', async () => {
      const user = await createUser('Prod', 50000);
      const prev = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        await pay(10000, randomUUID(), user.label, {
          simulateError: true,
        }).expect(400);
      } finally {
        process.env.NODE_ENV = prev;
      }
      // aucun paiement créé, solde intact
      expect(await balance(user.id, user.label)).toBe('50000');
      const history = await request(server)
        .get(`/users/${user.id}/payments`)
        .set(authFor(user.label))
        .expect(200);
      expect(history.body as PaymentResponse[]).toHaveLength(0);
    });
  });

  describe('Précision financière', () => {
    it('montant au-delà de MAX_SAFE_INTEGER : solde exact après débit', async () => {
      // MAX_SAFE_INTEGER + 2 = 9007199254740993 → Number perdrait 1
      const initial = '9007199254740993';
      const user = await createUser('Precise', initial);
      expect(await balance(user.id, user.label)).toBe(initial);

      const res = await pay(100000, randomUUID(), user.label).expect(201);
      const payment = res.body as PaymentResponse;
      expect(payment.amount).toBe('100000');

      await webhook(payment.reference, 'COMPLETED').expect(200);

      // 9007199254740993 - 100000 = 9007199254640993 (exact)
      expect(await balance(user.id, user.label)).toBe('9007199254640993');
    });
  });

  describe('Autorisations', () => {
    let aliceId: string;
    let bobId: string;
    let bobPaymentRef: string;

    let aliceLabel: string;
    let bobLabel: string;

    beforeAll(async () => {
      const alice = await createUser('AuthAlice', 100000);
      const bob = await createUser('AuthBob', 50000);
      aliceId = alice.id;
      bobId = bob.id;
      aliceLabel = alice.label;
      bobLabel = bob.label;
      const res = await pay(10000, randomUUID(), bob.label).expect(201);
      bobPaymentRef = (res.body as PaymentResponse).reference;
    });

    it("solde d'un autre utilisateur → 403 (rôle USER)", async () => {
      await request(server)
        .get(`/users/${bobId}/balance`)
        .set(authFor(aliceLabel))
        .expect(403);
      await request(server)
        .get(`/users/${aliceId}/balance`)
        .set(authFor(bobLabel))
        .expect(403);
    });

    it("historique d'un autre utilisateur → 403", async () => {
      await request(server)
        .get(`/users/${bobId}/payments`)
        .set(authFor(aliceLabel))
        .expect(403);
    });

    it("paiement d'un autre utilisateur → 403", async () => {
      await request(server)
        .get(`/payments/${bobPaymentRef}`)
        .set(authFor(aliceLabel))
        .expect(403);
    });

    it('solde du propriétaire → 200', async () => {
      expect(await balance(bobId, bobLabel)).toBe('50000');
    });

    it('admin : solde et historique d un autre → 200', async () => {
      const res = await request(server)
        .get(`/users/${bobId}/balance`)
        .set(authFor(ADMIN_NAME))
        .expect(200);
      expect((res.body as BalanceResponse).balance).toBe('50000');

      await request(server)
        .get(`/users/${bobId}/payments`)
        .set(authFor(ADMIN_NAME))
        .expect(200);

      await request(server)
        .get(`/payments/${bobPaymentRef}`)
        .set(authFor(ADMIN_NAME))
        .expect(200);
    });

    it('POST /users par un USER → 403', async () => {
      await request(server)
        .post('/users')
        .set(authFor(aliceLabel))
        .send({
          name: 'Hacker',
          password: TEST_PASSWORD,
          initialBalance: 999999,
        })
        .expect(403);
    });

    it('POST /users par un ADMIN → 201', async () => {
      const res = await request(server)
        .post('/users')
        .set(authFor(ADMIN_NAME))
        .send({
          name: 'CreatedByAdmin',
          password: TEST_PASSWORD,
          initialBalance: 12345,
        })
        .expect(201);
      const body = res.body as RegisterResponse;
      expect(body.balance).toBe('12345');
      expect(body.role).toBe('USER');
    });

    it('un userId dans le body de POST /payments est rejeté (whitelist)', async () => {
      await request(server)
        .post('/payments')
        .set(authFor(aliceLabel))
        .set('Idempotency-Key', randomUUID())
        .send({ userId: bobId, amount: 1000 })
        .expect(400);
    });

    it('sans JWT → 401', async () => {
      await request(server).get(`/users/${randomUUID()}/balance`).expect(401);
    });
  });

  it('rejet : sans Idempotency-Key → 400', async () => {
    const frank = await createUser('Frank', 1000);
    await request(server)
      .post('/payments')
      .set(authFor(frank.label))
      .send({ amount: 100 })
      .expect(400);
  });
});
