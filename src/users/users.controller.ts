import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PaymentsService } from '../payments/payments.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly paymentsService: PaymentsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Créer ou initialiser un utilisateur' })
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  @Get(':id/balance')
  @ApiOperation({ summary: 'Consulter le solde disponible' })
  getBalance(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.getBalance(id);
  }

  @Get(':id/payments')
  @ApiOperation({
    summary: 'Historique des paiements (du plus récent au plus ancien)',
  })
  async listPayments(@Param('id', ParseUUIDPipe) id: string) {
    await this.usersService.findOne(id);
    return this.paymentsService.findByUser(id);
  }
}
