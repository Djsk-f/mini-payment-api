# Mini Payment API — Présentation

Mini-système de paiement sécurisé (**NestJS** + **PostgreSQL** / TypeORM). Montants en **FCFA** (entiers, jamais de float). Objectif : cycle de vie de paiement fiable, authentification 2FA, idempotence et concurrence sûres.

**Swagger** : `http://localhost:3000/api/docs` — parcours guidé (Authorize, obtention du `userId`, exemples de réponses).

## Fonctionnement général

### 1. Compte et authentification 2FA

```
register(email, name, password)
   → login(email, password)        → { challengeId, devOtp }   (hors prod)
   → verify-otp(challengeId, otp)  → { userId, accessToken, refreshToken }
   → Authorize (Swagger) / Authorization: Bearer <accessToken>
```

- **`email` = clé unique de login** (UNIQUE en base) ; `name` = pseudo d’affichage non unique.
- OTP 6 chiffres : 10 min, 5 essais, usage unique, haché en base.
- **JWT** : `userId` dans le champ `sub` (et renvoyé en clair par `verify-otp`) ; rôles `USER` / `ADMIN` (emails listés dans `ADMIN_USER_EMAILS`).
- Refresh : accessToken ≠ refreshToken (`type` distinct, jamais interchangeables).

### 2. Cycle de vie d’un paiement

```
POST /payments  (JWT + header Idempotency-Key)
   → PENDING   (aucun débit)

POST /payments/webhook  (header x-webhook-secret, body { reference, reason? })
   → solde suffisant  → COMPLETED  (débit)
   → solde insuffisant → FAILED    (sans débit)
   → déjà finalisé    → 400
```

- Le **statut n’est pas un paramètre** : il est **décidé côté serveur** (pas de champ `status` dans le webhook).
- Chaque décision est horodatée dans `statusHistory` : `{ status, changedAt, reason }`.
- Consultation : `GET /payments/{reference}` et `GET /users/{id}/payments` (propriétaire ou admin).

### 3. Identité et autorisations

- Le **payeur vient toujours du JWT** — pas de `userId` dans le body (champ inconnu → 400).
- `assertOwnerOrAdmin` sur solde, historique, détail de paiement ; `POST /users` réservé aux admin.
- Accès à la ressource d’un autre utilisateur → **403** ; sans token → **401**.

## Choix techniques

| Sujet | Choix | Pourquoi |
|---|---|---|
| **Montants** | `BIGINT` PG → `string` en JSON/TS ; arithmétique `BigInt` | Précision exacte au-delà de `Number.MAX_SAFE_INTEGER` ; aucun float monétaire |
| **Idempotence** | Header `Idempotency-Key` + contrainte unique en base | Rejeu sans double paiement ; même clé + params différents → **409** |
| **Concurrence** | `SELECT … FOR UPDATE` (paiement + ligne utilisateur) + transaction | Deux débits simultanés sérialisés ; un seul gagne |
| **Atomicité** | `withTransaction` : rollback propre, erreur originale jamais masquée | `simulateError` prouve le rollback (500 dev, refusé en prod) |
| **Webhook** | Secret header (`x-webhook-secret`), pas de JWT ; settle serveur | Simule l’agrégateur sans laisser le client choisir le statut |
| **2FA** | Mot de passe bcrypt (coût 10) + OTP à usage unique | Double facteur sans SMS ; OTP visible en dev via `devOtp` |
| **Validation** | `ValidationPipe` global : `whitelist` + `forbidNonWhitelisted` | Corps stricts, champs inconnus rejetés |
| **Erreurs** | `AllExceptionsFilter` + `X-Request-Id` | Réponses JSON uniformes, traçabilité par requête |
| **Swagger** | Tags numérotés = ordre du parcours, exemples sur chaque DTO/réponse | Doc auto-explicative pour tester sans lire le code |

## Structure

```
src/
├── common/      # decorators, filtre d'erreurs, middleware, utils
├── database/    # config TypeORM
├── auth/        # register, login 2FA, JWT, authz (assertOwnerOrAdmin)
├── users/       # solde, historique, création admin
└── payments/    # création PENDING, webhook settle, détail
```

## Tests

```bash
npm run test:e2e         # Jest — scénarios paiement, idempotence, concurrence, authz
npm run test:playwright  # Playwright — Swagger + parcours complet via l'API
```

## Aller plus loin

- Détail des routes, examples curl : **`README.md`**
- API live : `http://localhost:3000/api/docs`
