import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserRole } from '../enums';

@Entity('users')
@Check(`"balance" >= 0`)
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // clé d'identité unique : login par email, jamais par name
  @Index('UQ_users_email', { unique: true })
  @Column()
  email: string;

  // pseudo d'affichage — non unique, peut se répéter
  @Column()
  name: string;

  // BIGINT PG → string : précision exacte au-delà de Number.MAX_SAFE_INTEGER
  @Column({ type: 'bigint' })
  balance: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.User })
  role: UserRole;

  // jamais chargé par défaut : seul findByEmailWithPassword le sélectionne
  @Column({ select: false })
  passwordHash?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
