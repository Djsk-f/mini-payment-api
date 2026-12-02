import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { PaymentStatus } from '../enums';

// entrée horodatée du journal des transitions
export interface PaymentStatusEntry {
  status: PaymentStatus;
  changedAt: string;
  reason: string | null;
}

@Entity('payments')
@Check(`"amount" > 0`)
export class Payment {
  @PrimaryColumn()
  reference: string;

  @Index('UQ_payments_idempotency_key', { unique: true })
  @Column({ name: 'idempotency_key' })
  idempotencyKey: string;

  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  // BIGINT PG → string : précision exacte au-delà de Number.MAX_SAFE_INTEGER
  @Column({ type: 'bigint' })
  amount: string;

  @Column({
    type: 'enum',
    enum: PaymentStatus,
    default: PaymentStatus.PENDING,
  })
  status: PaymentStatus;

  // journal complet { status, changedAt, reason } depuis la création
  @Column({ type: 'jsonb', default: () => "'[]'" })
  statusHistory: PaymentStatusEntry[];

  @Column({ type: 'varchar', nullable: true })
  description: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
