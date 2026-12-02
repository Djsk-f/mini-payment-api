import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { BCRYPT_ROUNDS } from '../common/constants/crypto.constants';
import { isUniqueViolation } from '../common/utils/query-error.util';
import { CreateUserDto } from './dto/create-user.dto';
import { UserRole } from './enums';
import { User } from './entities/user.entity';

// emails listés dans ADMIN_USER_EMAILS (CSV) → rôle ADMIN à la création
function resolveRole(email: string): UserRole {
  const admins = (process.env.ADMIN_USER_EMAILS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(email.toLowerCase()) ? UserRole.Admin : UserRole.User;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  async create(dto: CreateUserDto): Promise<User> {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const email = dto.email.toLowerCase();
    const role = resolveRole(email);
    try {
      const saved = await this.usersRepository.save({
        email,
        name: dto.name,
        balance: dto.initialBalance ?? '0',
        role,
        passwordHash,
      });
      this.logger.log(
        `utilisateur créé id=${saved.id} email=${saved.email} solde=${saved.balance} role=${saved.role}`,
      );
      // jamais de passwordHash dans la réponse
      return {
        id: saved.id,
        email: saved.email,
        name: saved.name,
        balance: saved.balance,
        role: saved.role,
        createdAt: saved.createdAt,
      };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('Un compte existe déjà avec cet email');
      }
      throw err;
    }
  }

  async findOne(id: string): Promise<User> {
    const user = await this.usersRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Utilisateur introuvable');
    return user;
  }

  // seul point qui charge passwordHash (select: false sur la colonne)
  async findByEmailWithPassword(email: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { email: email.toLowerCase() },
      select: {
        id: true,
        email: true,
        name: true,
        balance: true,
        role: true,
        createdAt: true,
        passwordHash: true,
      },
    });
  }

  async verifyPassword(user: User, password: string): Promise<boolean> {
    if (!user.passwordHash) return false;
    return bcrypt.compare(password, user.passwordHash);
  }

  async getBalance(id: string): Promise<{ userId: string; balance: string }> {
    const user = await this.findOne(id);
    return { userId: user.id, balance: user.balance };
  }
}
