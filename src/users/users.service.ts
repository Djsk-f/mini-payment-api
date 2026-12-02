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
import { User } from './entities/user.entity';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  async create(dto: CreateUserDto): Promise<User> {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    try {
      const saved = await this.usersRepository.save({
        id: dto.id,
        name: dto.name,
        balance: dto.initialBalance ?? 0,
        passwordHash,
      });
      this.logger.log(`utilisateur créé id=${saved.id} solde=${saved.balance}`);
      // jamais de passwordHash dans la réponse
      return {
        id: saved.id,
        name: saved.name,
        balance: saved.balance,
        createdAt: saved.createdAt,
      };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('Un utilisateur avec cet id existe déjà');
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
  async findByNameWithPassword(name: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { name },
      select: {
        id: true,
        name: true,
        balance: true,
        createdAt: true,
        passwordHash: true,
      },
    });
  }

  async verifyPassword(user: User, password: string): Promise<boolean> {
    if (!user.passwordHash) return false;
    return bcrypt.compare(password, user.passwordHash);
  }

  async getBalance(id: string): Promise<{ userId: string; balance: number }> {
    const user = await this.findOne(id);
    return { userId: user.id, balance: user.balance };
  }
}
