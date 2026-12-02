import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { isUniqueViolation } from '../common/utils/query-error.util';
import { User } from '../users/entities/user.entity';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { Payment, PaymentStatusEntry } from './entities/payment.entity';
import { PaymentStatus } from './enums';

// machine à états : cibles autorisées depuis chaque statut
const TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  [PaymentStatus.PENDING]: [
    PaymentStatus.PROCESSING,
    PaymentStatus.COMPLETED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ],
  [PaymentStatus.PROCESSING]: [
    PaymentStatus.COMPLETED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ],
  [PaymentStatus.COMPLETED]: [],
  [PaymentStatus.FAILED]: [],
  [PaymentStatus.CANCELLED]: [],
};

// un statut est final quand aucune transition n'en sort
const FINAL_STATUSES: readonly PaymentStatus[] = (
  Object.values(PaymentStatus) as PaymentStatus[]
).filter((status) => TRANSITIONS[status].length === 0);

function statusEntry(
  status: PaymentStatus,
  reason: string | null,
): PaymentStatusEntry {
  return { status, changedAt: new Date().toISOString(), reason };
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    private readonly dataSource: DataSource,
  ) {}

  // création : statut PENDING, aucun débit (le débit a lieu à COMPLETED)
  async create(
    dto: CreatePaymentDto,
    idempotencyKey: string,
  ): Promise<Payment> {
    // Idempotence : si la clé a déjà été traitée, on renvoie le paiement initial
    const existing = await this.findByIdempotencyKey(idempotencyKey);
    if (existing) {
      this.logger.log(
        `idempotence: clé déjà traitée, retour de ${existing.reference}`,
      );
      return existing;
    }

    try {
      const payment = await this.withTransaction(async (manager) => {
        const user = await manager.findOne(User, {
          where: { id: dto.userId },
        });
        if (!user) throw new NotFoundException('Utilisateur introuvable');

        const created = manager.create(Payment, {
          reference: this.generateReference(),
          idempotencyKey,
          userId: user.id,
          amount: dto.amount,
          status: PaymentStatus.PENDING,
          statusHistory: [statusEntry(PaymentStatus.PENDING, 'création')],
          description: dto.description ?? null,
        });
        await manager.save(created);

        if (dto.simulateError) {
          throw new Error('Erreur simulée (simulateError)');
        }
        return created;
      });

      this.logger.log(
        `paiement créé: ref=${payment.reference} user=${payment.userId} montant=${payment.amount} statut=PENDING`,
      );
      return payment;
    } catch (err) {
      this.logger.error(`rollback création: ${(err as Error).message}`);

      // Course sur la même clé : contrainte unique violée → on renvoie le paiement gagnant
      if (isUniqueViolation(err)) {
        const winner = await this.findByIdempotencyKey(idempotencyKey);
        if (winner) {
          this.logger.log(
            `idempotence (course): retour de ${winner.reference}`,
          );
          return winner;
        }
      }
      throw err;
    }
  }

  // machine à états : valide la transition, débite si COMPLETED, journalise
  async transition(
    reference: string,
    next: PaymentStatus,
    reason?: string,
  ): Promise<Payment> {
    try {
      return await this.withTransaction(async (manager) => {
        // verrou sur la ligne paiement : deux webhooks concurrents sont sérialisés
        const payment = await manager.findOne(Payment, {
          where: { reference },
          lock: { mode: 'pessimistic_write' },
        });
        if (!payment) throw new NotFoundException('Paiement introuvable');

        this.assertTransitionAllowed(payment.status, next);

        // le débit n'a lieu qu'au moment de la confirmation opérateur
        if (next === PaymentStatus.COMPLETED) {
          await this.debitUser(manager, payment);
        }

        const previous = payment.status;
        payment.status = next;
        payment.statusHistory = [
          ...payment.statusHistory,
          statusEntry(next, reason ?? null),
        ];
        await manager.save(payment);

        this.logger.log(
          `transition: ${reference} ${previous} → ${next}${reason ? ` (${reason})` : ''}`,
        );
        return payment;
      });
    } catch (err) {
      if (!(
        err instanceof NotFoundException || err instanceof BadRequestException
      )) {
        this.logger.error(`rollback transition: ${(err as Error).message}`);
      }
      throw err;
    }
  }

  async findByReference(reference: string): Promise<Payment> {
    const payment = await this.paymentsRepository.findOne({
      where: { reference },
    });
    if (!payment) throw new NotFoundException('Paiement introuvable');
    return payment;
  }

  async findByUser(userId: string): Promise<Payment[]> {
    return this.paymentsRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  private assertTransitionAllowed(
    from: PaymentStatus,
    to: PaymentStatus,
  ): void {
    if (TRANSITIONS[from].includes(to)) return;
    if (FINAL_STATUSES.includes(from)) {
      throw new BadRequestException(
        `Paiement déjà finalisé (${from}) : transition impossible`,
      );
    }
    throw new BadRequestException(`Transition ${from} → ${to} non autorisée`);
  }

  private async debitUser(
    manager: EntityManager,
    payment: Payment,
  ): Promise<void> {
    const user = await manager.findOne(User, {
      where: { id: payment.userId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!user) throw new NotFoundException('Utilisateur introuvable');
    if (user.balance < payment.amount) {
      this.logger.warn(
        `solde insuffisant à la confirmation: ref=${payment.reference} solde=${user.balance} montant=${payment.amount}`,
      );
      throw new BadRequestException('Solde insuffisant');
    }
    user.balance -= payment.amount;
    await manager.save(user);
  }

  // encapsule connect / startTransaction / commit / rollback / release
  private async withTransaction<T>(
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const result = await fn(runner.manager);
      await runner.commitTransaction();
      return result;
    } catch (err) {
      await runner.rollbackTransaction();
      throw err;
    } finally {
      await runner.release();
    }
  }

  private findByIdempotencyKey(key: string): Promise<Payment | null> {
    return this.paymentsRepository.findOne({ where: { idempotencyKey: key } });
  }

  private generateReference(): string {
    // PAY- + 8 hex majuscules : collision quasi impossible sur une PK
    return `PAY-${randomBytes(4).toString('hex').toUpperCase()}`;
  }
}
