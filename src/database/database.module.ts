import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.get<string>('DB_HOST', 'localhost'),
        port: Number(config.get('DB_PORT', 5432)),
        username: config.get<string>('DB_USER', 'payment_user'),
        password: config.get<string>('DB_PASSWORD', 'payment_password'),
        database: config.get<string>('DB_NAME', 'payment_db'),
        autoLoadEntities: true,
        synchronize: true, // dev uniquement — pas de migrations dans ce mini-projet
      }),
    }),
  ],
})
export class DatabaseModule {}
