// formes de réponses HTTP partagées entre les tests Jest et Playwright
export interface RegisterResponse {
  id: string;
  name: string;
  balance: number;
}

export interface LoginResponse {
  challengeId: string;
  message: string;
  devOtp?: string;
}

export interface TokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
}

export interface BalanceResponse {
  userId: string;
  balance: number;
}

export interface PaymentStatusEntry {
  status: string;
  changedAt: string;
  reason: string | null;
}

export interface PaymentResponse {
  reference: string;
  userId: string;
  amount: number;
  status: string;
  description: string | null;
  statusHistory: PaymentStatusEntry[];
}

export const TEST_PASSWORD = 'Password1';
export const TEST_WEBHOOK_SECRET = 'local-webhook-secret';
