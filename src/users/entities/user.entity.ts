import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { bigintTransformer } from '../../common/utils/bigint.transformer';

@Entity('users')
@Check(`"balance" >= 0`)
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  // BIGINT → number : FCFA entiers, aucun float
  @Column({ type: 'bigint', transformer: bigintTransformer })
  balance: number;

  // jamais chargé par défaut : seul findByNameWithPassword le sélectionne
  @Column({ select: false })
  passwordHash?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
