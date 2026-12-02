# Mini Payment API

Mini-système de paiement sécurisé en **NestJS** + **PostgreSQL** (TypeORM). Les montants sont en **FCFA** (entiers, jamais de float), avec idempotence, verrouillage pessimiste et transactions atomiques.

## Architecture

Organisation **feature-first** sous `src/` :

```
src/
├── common/            # middleware, filtre, decorators, constantes, utils
│   ├── constants/     #   http.constants, crypto.constants (BCRYPT_ROUNDS)
│   ├── decorators/    #   current-user, idempotency-key, request-id
│   ├── filters/
│   ├── middlewares/
│   └── utils/         #   header.util, query-error.util
├── database/          # configuration TypeORM
├── auth/              # inscription, login 2FA (OTP), tokens JWT, authz
│   ├── enums/         #   TokenType (barrel index.ts)
│   ├── dto/
│   ├── auth.constants.ts
│   ├── authz.util.ts  #   assertOwnerOrAdmin / assertAdmin
│   ├── otp.service.ts #   store des challenges OTP (SRP)
│   └── jwt-payload.ts #   JwtPayload + AuthUser
├── users/             # /users (création admin, solde, historique)
│   └── enums/         #   UserRole USER|ADMIN (barrel index.ts)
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
  3. `POST /auth/verify-otp` échange l'OTP contre un **userId**, un **accessToken** (15 min) et un **refreshToken** (7 j).
  4. `POST /auth/refresh` renouvelle les tokens — un accessToken ne peut jamais servir de refreshToken (`type: 'refresh'` exigé, et inversement via la strategy JWT).
- **Cycle de vie des paiements** : `PENDING → PROCESSING → COMPLETED | FAILED | CANCELLED`. La création enregistre en `PENDING` (aucun débit) ; le **débit n'a lieu qu'au passage à `COMPLETED`**, déclenché par un webhook opérateur. Chaque transition est validée par une machine à états (les statuts finaux `COMPLETED`/`FAILED`/`CANCELLED` sont verrouillés) et horodatée dans `statusHistory` (`{ status, changedAt, reason }`).
- **Webhook simulé** : `POST /payments/webhook` reçoit `{ reference, status, reason }` et simule le retour d'un agrégateur. Route protégée uniquement par le header `x-webhook-secret` comparé à `WEBHOOK_SECRET` (défaut local `local-webhook-secret`, comparaison à temps constant) — pas de JWT.
- **BIGINT pour les montants** : `balance` et `amount` sont des `BIGINT` PostgreSQL représentés en **`string`** côté TypeScript/JSON — aucune perte de précision au-delà de `Number.MAX_SAFE_INTEGER`. L'arithmétique (comparaison, débit) utilise `BigInt`. Validation stricte : entiers positifs (`/^[1-9]\d*$/`), aucun float.
- **Autorisations (JWT)** : l'identité du propriétaire vient **toujours du JWT** (`userId` absent du body — un champ supplémentaire est rejeté en 400). Chaque utilisateur a un rôle `USER` ou `ADMIN` (emails dans `ADMIN_USER_EMAILS` → `ADMIN` à l'inscription). `assertOwnerOrAdmin` sur solde / historique / détail de paiement ; `POST /users` réservé aux admin. **`email` = clé unique de login** (UNIQUE en base) ; `name` = pseudo d'affichage non unique.
- **Idempotence (`Idempotency-Key`)** : chaque `POST /payments` exige ce header. Même clé + mêmes params (user, montant) → paiement initial sans second débit ; même clé + params différents → **409 Conflict**. Contrainte unique en base + re-vérification en cas de course.
- **Concurrence (`SELECT ... FOR UPDATE`)** : chaque paiement ouvre une transaction avec un verrou pessimiste sur la ligne utilisateur. Deux débits simultanés sur un solde insuffisant ne peuvent pas se chevaucher — l'un passe, l'autre échoue en 400.
- **Atomicité / rollback** : `withTransaction` connecte et démarre la transaction dans le `try` ; toute erreur → rollback si la transaction est active (erreur de rollback/release loguée sans masquer l'erreur originale) puis `release()`. `simulateError: true` déclenche ce chemin — **refusé en 400 si `NODE_ENV=production`**.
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
| `POST` | `/auth/verify-otp` | Étape 2 2FA : vérifie l'OTP, délivre userId + accessToken + refreshToken |
| `POST` | `/auth/refresh` | Échange un refreshToken contre de nouveaux tokens |
| `POST` | `/users` | Crée un utilisateur (**admin uniquement**) |
| `GET` | `/users/:id/balance` | Solde (propriétaire ou admin) |
| `GET` | `/users/:id/payments` | Historique (propriétaire ou admin) |
| `POST` | `/payments` | Crée un paiement pour l'utilisateur du JWT (header `Idempotency-Key` requis) |
| `POST` | `/payments/webhook` | Transition de statut (header `x-webhook-secret`, débit si `COMPLETED`) |
| `GET` | `/payments/:reference` | Statut actuel + `statusHistory` (propriétaire ou admin) |

Toutes les routes sauf `/auth/*` et `/payments/webhook` exigent `Authorization: Bearer <accessToken>`. Le webhook exige uniquement `x-webhook-secret`.

## Exemples curl

```bash
# 1. S'inscrire (email unique = clé de login ; name = pseudo non unique)
curl -s -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com","name":"Alice","password":"Password1","initialBalance":100000}'
# → { "id": "...", "email": "alice@example.com", "name": "Alice", "balance": "100000", "role": "USER", ... }

# 2. Login étape 1 : email + mot de passe → challengeId + OTP
#    (hors production, devOtp est renvoyé dans la réponse)
LOGIN=$(curl -s -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com","password":"Password1"}')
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
# → { "userId": "...", "balance": "100000" }

# 6. Créer un paiement → PENDING (aucun débit ; le payeur est le JWT)
PAY=$(curl -s -X POST http://localhost:3000/payments \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"amount":30000,"description":"Achat produit"}')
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
#     (même clé + montant/user différent → 409 Conflict)
curl -s -X POST http://localhost:3000/payments \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: <même_clé>" \
  -d '{"amount":30000}'

# 12. Historique des paiements
curl -s http://localhost:3000/users/$USER_ID/payments \
  -H "Authorization: Bearer $TOKEN"
```

## Swagger

Ouvrez [http://localhost:3000/api/docs](http://localhost:3000/api/docs), cliquez sur **Authorize** et collez votre token (sans le préfixe `Bearer`).
