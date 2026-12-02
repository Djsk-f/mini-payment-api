import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

// ordre imposé des tags = parcours de test du recruteur
const TAG_ORDER = [
  '1. Compte',
  '2. Authentification',
  '3. Profil et solde',
  '4. Paiement',
  '5. Détail du paiement',
  '6. Historique',
];

// shape minimal du document OpenAPI généré par Nest (évite les types flous)
interface SwaggerParam {
  name?: unknown;
  in?: unknown;
  example?: unknown;
  schema?: Record<string, unknown>;
}

interface SwaggerOp {
  tags?: string[];
  parameters?: SwaggerParam[];
}

interface SwaggerDoc {
  tags?: Array<{ name: string; description?: string }>;
  paths: Record<string, Record<string, SwaggerOp | undefined> | undefined>;
}

function asDoc(document: unknown): SwaggerDoc {
  return document as SwaggerDoc;
}

// ne garde que les tags du parcours ; les tags auto (Auth/Users/…) partent
function normalizeTags(document: SwaggerDoc): void {
  for (const item of Object.values(document.paths)) {
    for (const op of Object.values(item ?? {})) {
      if (!op?.tags) continue;
      const journey = op.tags.filter((t) => TAG_ORDER.includes(t));
      if (journey.length > 0) op.tags = journey;
    }
  }
  const used = new Set<string>();
  for (const item of Object.values(document.paths)) {
    for (const op of Object.values(item ?? {})) {
      for (const t of op?.tags ?? []) used.add(t);
    }
  }
  document.tags = TAG_ORDER.filter((name) => used.has(name)).map((name) => ({
    name,
  }));
}

// ApiHeader/ApiParam : l'example racine n'apparaît pas toujours → schema.example
function ensureExamples(document: SwaggerDoc): void {
  const pathExamples: Record<string, string> = {
    id: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
    reference: 'PAY-A1B2C3D4',
  };
  const headerExamples: Record<string, string> = {
    'Idempotency-Key': 'c0a8012e-1b3d-4e5f-8a7b-9c0d1e2f3a4b',
    'x-webhook-secret': 'local-webhook-secret',
  };

  for (const item of Object.values(document.paths)) {
    for (const op of Object.values(item ?? {})) {
      for (const param of op?.parameters ?? []) {
        const name = typeof param.name === 'string' ? param.name : '';
        const location = typeof param.in === 'string' ? param.in : '';
        const example =
          location === 'path'
            ? pathExamples[name]
            : location === 'header'
              ? headerExamples[name]
              : undefined;
        if (!example) continue;
        const schema = param.schema ?? {};
        if (schema.example === undefined) {
          schema.example = example;
          param.schema = schema;
        }
        if (param.example === undefined) param.example = example;
      }
    }
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const config = new DocumentBuilder()
    .setTitle('Mini Payment API')
    .setDescription(
      [
        'API de paiement sécurisée (NestJS + PostgreSQL) — montants en FCFA.',
        '',
        '### Avant tout : le bouton Authorize',
        'Les routes marquées 🔒 exigent un JWT. Cliquez **Authorize** (haut de page),',
        'collez le **accessToken** renvoyé par `POST /auth/verify-otp` (sans le mot Bearer),',
        'puis Authorize. Sans cela → **401 Unauthorized**.',
        '',
        '### Parcours de test (dans l’ordre des sections)',
        '1. **`POST /auth/register`** — body : `email` (unique, clé de login) + `name` + `password`.',
        '   **Copiez le champ `id`** de la réponse pour `/users/{id}/…`.',
        '   Ex. `alice@example.com` / `Password1`.',
        '2. **`POST /auth/login`** — body : **`email`** + `password` → `{ challengeId, devOtp }` (hors prod).',
        '3. **`POST /auth/verify-otp`** — body : challengeId + devOtp → `{ userId, accessToken, refreshToken }`.',
        '   Prenez **userId** pour `/users/{id}/…` et **accessToken** → bouton Authorize.',
        '4. **`GET /users/{id}/balance`** — mettez **votre** `id` (celui du register) dans le path,',
        '   Authorize activé. On ne lit que **son propre solde** (ou admin) : 403 sinon.',
        '5. **`POST /payments`** — header `Idempotency-Key` requis ; aucun débit en PENDING.',
        '6. **`POST /payments/webhook`** — header `x-webhook-secret` (`local-webhook-secret`) ;',
        '   body : `{ reference, reason? }` — **pas de status** : solde suffisant → `COMPLETED` (débit),',
        '   sinon → `FAILED`. Puis **`GET /payments/{reference}`** et **`GET /users/{id}/payments`**.',
        '',
        '### Identité',
        '- **`email` = clé unique de login** (UNIQUE en base). Deux comptes peuvent partager le même `name`.',
        '- `name` est un simple pseudo d’affichage.',
        '- Doublon d’email à l’inscription → **409**.',
        '',
        '### Scénarios utiles',
        '- Solde insuffisant : montant > solde → webhook → **FAILED** (200), solde intact.',
        '- Idempotence : même clé + même corps → même référence ; params différents → **409**.',
        '- `simulateError: true` → rollback **500** (refusé en 400 si `NODE_ENV=production`).',
        '- Soldes ≥ 2^53 en **string** pour la précision exacte.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          "Collez l'accessToken de /auth/verify-otp (sans « Bearer »)",
      },
      'bearer',
    )
    .build();

  const document = asDoc(SwaggerModule.createDocument(app, config));
  normalizeTags(document);
  ensureExamples(document);

  // setup attend OpenAPIObject complet ; on repasse le document typé localement
  SwaggerModule.setup(
    'api/docs',
    app,
    document as unknown as Parameters<typeof SwaggerModule.setup>[2],
  );

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
