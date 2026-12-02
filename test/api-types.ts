// formes de réponses HTTP partagées entre les tests Jest et Playwright
export interface RegisterResponse {
  id: string;
  email: string;
  name: string;
  balance: string;
  role?: string;
}

export interface LoginResponse {
  challengeId: string;
  message: string;
  devOtp?: string;
}

export interface TokenResponse {
  userId?: string;
  accessToken: string;
  refreshToken: string;
  tokenType: string;
}

export interface BalanceResponse {
  userId: string;
  balance: string;
}

export interface PaymentStatusEntry {
  status: string;
  changedAt: string;
  reason: string | null;
}

export interface PaymentResponse {
  reference: string;
  userId: string;
  amount: string;
  status: string;
  description: string | null;
  statusHistory: PaymentStatusEntry[];
}

export const TEST_PASSWORD = 'Password1';
export const TEST_WEBHOOK_SECRET = 'local-webhook-secret';
// email admin stable via ADMIN_USER_EMAILS (le name reste un pseudo)
export const ADMIN_NAME = 'RootAdmin';
export const ADMIN_EMAIL = 'root@admin.local';
