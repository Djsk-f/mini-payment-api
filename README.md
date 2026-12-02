# Mini Payment API

Mini-système de paiement sécurisé en **NestJS** + **PostgreSQL** (TypeORM). Les montants sont en **FCFA** (entiers, jamais de float), avec idempotence, verrouillage pessimiste et transactions atomiques.

## Architecture

Organisation **feature-first** sous `src/` :

```
src/
├── common/            # middleware, filtre, decorators, constantes, utils
│   ├── constants/     #   http.constants, crypto.constants (BCRYPT_ROUNDS)
│   ├── decorators/
│   ├── filters/
│   ├── middlewares/
│   └── utils/         #   bigint.transformer, header.util, query-error.util
├── database/          # configuration TypeORM
├── auth/              # inscription, login 2FA (OTP), tokens JWT
│   ├── enums/         #   TokenType (barrel index.ts)
│   ├── dto/
│   ├── auth.constants.ts
│   ├── otp.service.ts #   store des challenges OTP (SRP)
│   └── jwt-payload.ts
├── users/             # /users (création, solde, historique)
└── payments/          # /payments (cycle de vie, webhook)
    ├── enums/         #   PaymentStatus (barrel index.ts)
    ├── dto/
    ├── guards/        #   WebhookSecretGuard
    └── entities/
```

### Choix techniques

- **Authentification 2FA (mot de passe + OTP)** :
  1. `POST /auth/register` crée l'utilisateur avec un mot de passe haché (**bcrypt**, coût 10).
  2. `POST /auth/login` vérifie le mot de passe puis génère un **OTP à 6 chiffres** (expiration 10 min, 5 tentatives max, à usage unique). L'OTP est haché en base ; hors production il est retourné dans `devOtp` pour les tests.
  3. `POST /auth/verify-otp` échange l'OTP contre un **accessToken** (15 min) et un **refreshToken** (7 j).
  4. `POST /auth/refresh` renouvelle les tokens — un accessToken ne peut jamais servir de refreshToken (`type: 'refresh'` exigé, et inversement via la strategy JWT).
- **Cycle de vie des paiements** : `PENDING → PROCESSING → COMPLETED | FAILED | CANCELLED`. La création enregistre en `PENDING` (aucun débit) ; le **débit n'a lieu qu'au passage à `COMPLETED`**, déclenché par un webhook opérateur. Chaque transition est validée par une machine à états (les statuts finaux `COMPLETED`/`FAILED`/`CANCELLED` sont verrouillés) et horodatée dans `statusHistory` (`{ status, changedAt, reason }`).
- **Webhook simulé** : `POST /payments/webhook` reçoit `{ reference, status, reason }` et simule le retour d'un agrégateur. Route protégée uniquement par le header `x-webhook-secret` comparé à `WEBHOOK_SECRET` (défaut local `local-webhook-secret`, comparaison à temps constant) — pas de JWT.
- **BIGINT pour les montants** : `balance` et `amount` sont des `BIGINT` PostgreSQL convertis en `number` côté TypeScript. Validation stricte `@IsInt()` — aucun float ne circule.
- **Idempotence (`Idempotency-Key`)** : chaque `POST /payments` exige ce header. Si la clé a déjà été traitée, le paiement initial est renvoyé sans second débit (contrainte unique en base + re-vérification en cas de course).
- **Concurrence (`SELECT ... FOR UPDATE`)** : chaque paiement ouvre une transaction avec un verrou pessimiste sur la ligne utilisateur. Deux débits simultanés sur un solde insuffisant ne peuvent pas se chevaucher — l'un passe, l'autre échoue en 400.
- **Atomicité / rollback** : toute erreur en cours de transaction (solde insuffisant, `simulateError: true`, contrainte violée) déclenche un `rollbackTransaction()` puis un `release()` — le solde reste intact.
- **Validation globale** : `ValidationPipe` avec `whitelist`, `forbidNonWhitelisted` et `transform`.
- **Traçabilité** : chaque requête porte un `X-Request-Id` (UUID), logué avec la méthode, l'URL, le statut et la latence. Le filtre global `AllExceptionsFilter` renvoie `{ statusCode, timestamp, path, requestId, message, error }`.

## Installation

```bash
# 1. Démarrer PostgreSQL
docker-compose up -d

# 2. Configurer l'environnement
cp .env.example .env

# 3. Installer les dépendances
npm install

# 4. Lancer l'API
npm run start:dev
```

L'API écoute sur `http://localhost:3000`, la doc Swagger sur [http://localhost:3000/api/docs](http://localhost:3000/api/docs).

> Note : le port hôte du container est `5433` (le `5432` étant susceptible d'être occupé par un PostgreSQL local). Ajustez `DB_PORT` dans `.env` si besoin.

## Tests

```bash
# Tests Jest e2e (scénarios A → E)
npm run test:e2e

# Tests Playwright (Swagger + parcours complet via l'API)
npm run test:playwright
```

## Endpoints

| Méthode | Route | Description |
|---|---|---|
| `POST` | `/auth/register` | Inscription : crée un utilisateur avec son mot de passe |
| `POST` | `/auth/login` | Étape 1 2FA : vérifie le mot de passe, génère un OTP |
| `POST` | `/auth/verify-otp` | Étape 2 2FA : vérifie l'OTP, délivre accessToken + refreshToken |
| `POST` | `/auth/refresh` | Échange un refreshToken contre de nouveaux tokens |
| `POST` | `/users` | Crée/initialise un utilisateur (mot de passe requis) |
| `GET` | `/users/:id/balance` | Solde disponible |
| `GET` | `/users/:id/payments` | Historique (du plus récent au plus ancien) |
| `POST` | `/payments` | Crée un paiement en `PENDING` (header `Idempotency-Key` requis) |
| `POST` | `/payments/webhook` | Transition de statut (header `x-webhook-secret`, débit si `COMPLETED`) |
| `GET` | `/payments/:reference` | Statut actuel + `statusHistory` |

Toutes les routes sauf `/auth/*` et `/payments/webhook` exigent `Authorization: Bearer <accessToken>`. Le webhook exige uniquement `x-webhook-secret`.

## Exemples curl

```bash
# 1. S'inscrire (mot de passe : min. 8 caractères, au moins 1 lettre + 1 chiffre)
curl -s -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Alice","password":"Password1","initialBalance":100000}'
# → { "id": "...", "name": "Alice", "balance": 100000, ... }

# 2. Login étape 1 : mot de passe → challengeId + OTP
#    (hors production, devOtp est renvoyé dans la réponse)
LOGIN=$(curl -s -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"name":"Alice","password":"Password1"}')
CHALLENGE=$(echo "$LOGIN" | jq -r .challengeId)
OTP=$(echo "$LOGIN" | jq -r .devOtp)

# 3. Login étape 2 : OTP → tokens
TOKENS=$(curl -s -X POST http://localhost:3000/auth/verify-otp \
  -H "Content-Type: application/json" \
  -d "{\"challengeId\":\"$CHALLENGE\",\"otp\":\"$OTP\"}")
TOKEN=$(echo "$TOKENS" | jq -r .accessToken)
REFRESH=$(echo "$TOKENS" | jq -r .refreshToken)

# 4. Renouveler les tokens (plus tard)
curl -s -X POST http://localhost:3000/auth/refresh \
  -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"$REFRESH\"}"

USER_ID="<id_retourné à l'inscription>"

# 5. Consulter le solde
curl -s http://localhost:3000/users/$USER_ID/balance \
  -H "Authorization: Bearer $TOKEN"
# → { "userId": "...", "balance": 100000 }

# 6. Créer un paiement → PENDING (aucun débit)
PAY=$(curl -s -X POST http://localhost:3000/payments \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d "{\"userId\":\"$USER_ID\",\"amount\":30000,\"description\":\"Achat produit\"}")
REF=$(echo "$PAY" | jq -r .reference)
echo "$PAY" | jq '{reference, status, statusHistory}'
# → { "reference": "PAY-A1B2C3D4", "status": "PENDING", "statusHistory": [{...}] }

# 7. Webhook opérateur (sans secret → 401)
curl -s -X POST http://localhost:3000/payments/webhook \
  -H "Content-Type: application/json" \
  -d "{\"reference\":\"$REF\",\"status\":\"COMPLETED\"}"
# → 401 { "message": "Secret webhook invalide" }

# 8. Webhook avec le secret → COMPLETED + débit
curl -s -X POST http://localhost:3000/payments/webhook \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: local-webhook-secret" \
  -d "{\"reference\":\"$REF\",\"status\":\"COMPLETED\",\"reason\":\"confirmation opérateur\"}"
# → { "status": "COMPLETED", "statusHistory": [PENDING, COMPLETED] }

# 9. Rejouer le webhook → 400 (paiement finalisé)
curl -s -X POST http://localhost:3000/payments/webhook \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: local-webhook-secret" \
  -d "{\"reference\":\"$REF\",\"status\":\"FAILED\"}"

# 10. Consulter le paiement : statut + historique
curl -s http://localhost:3000/payments/$REF \
  -H "Authorization: Bearer $TOKEN"

# 11. Rejouer la création avec la même clé → même référence, aucun second paiement
curl -s -X POST http://localhost:3000/payments \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: <même_clé>" \
  -d "{\"userId\":\"$USER_ID\",\"amount\":30000}"

# 12. Historique des paiements
curl -s http://localhost:3000/users/$USER_ID/payments \
  -H "Authorization: Bearer $TOKEN"
```

## Swagger

Ouvrez [http://localhost:3000/api/docs](http://localhost:3000/api/docs), cliquez sur **Authorize** et collez votre token (sans le préfixe `Bearer`).
