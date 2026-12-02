import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomInt, randomUUID } from 'crypto';
import { BCRYPT_ROUNDS } from '../common/constants/crypto.constants';
import { OTP_DIGITS, OTP_MAX_ATTEMPTS, OTP_TTL_MS } from './auth.constants';

interface OtpChallenge {
  userId: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
}

// store en mémoire des challenges OTP : génération, vérification, purge
@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private readonly challenges = new Map<string, OtpChallenge>();

  async create(userId: string): Promise<{ challengeId: string; otp: string }> {
    this.purgeForUser(userId);

    const otp = randomInt(0, 10 ** OTP_DIGITS)
      .toString()
      .padStart(OTP_DIGITS, '0');
    const challengeId = randomUUID();
    this.challenges.set(challengeId, {
      userId,
      otpHash: await bcrypt.hash(otp, BCRYPT_ROUNDS),
      expiresAt: Date.now() + OTP_TTL_MS,
      attempts: 0,
    });
    this.logger.log(`challenge OTP créé id=${challengeId} user=${userId}`);
    return { challengeId, otp };
  }

  // vérifie l'OTP, consomme le challenge (usage unique) et retourne l'userId
  async consume(challengeId: string, otp: string): Promise<string> {
    const challenge = this.challenges.get(challengeId);
    if (!challenge || challenge.expiresAt <= Date.now()) {
      this.challenges.delete(challengeId);
      throw new UnauthorizedException('Challenge invalide ou expiré');
    }

    challenge.attempts += 1;
    if (challenge.attempts > OTP_MAX_ATTEMPTS) {
      this.challenges.delete(challengeId);
      throw new UnauthorizedException('Trop de tentatives');
    }

    const valid = await bcrypt.compare(otp, challenge.otpHash);
    if (!valid) {
      throw new UnauthorizedException('OTP invalide');
    }

    this.challenges.delete(challengeId);
    return challenge.userId;
  }

  // un nouveau login purge les challenges expirés ou de cet utilisateur
  private purgeForUser(userId: string): void {
    for (const [id, challenge] of this.challenges) {
      if (challenge.expiresAt <= Date.now() || challenge.userId === userId) {
        this.challenges.delete(id);
      }
    }
  }
}
