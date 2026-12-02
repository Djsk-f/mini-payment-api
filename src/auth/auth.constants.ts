// TTL des tokens JWT
export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL = '7d';

// paramètres de l'OTP 2FA
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_DIGITS = 6;

// secret JWT par défaut (local uniquement)
export const JWT_SECRET_DEFAULT = 'dev-secret';
