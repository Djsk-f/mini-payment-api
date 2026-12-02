import { ForbiddenException } from '@nestjs/common';
import { AuthUser } from './jwt-payload';
import { UserRole } from '../users/enums';

// l'identité vient du JWT : jamais d'userId libre dans la requête
export function assertOwnerOrAdmin(actor: AuthUser, ownerId: string): void {
  if (actor.role === UserRole.Admin) return;
  if (actor.userId !== ownerId) {
    throw new ForbiddenException(
      'Accès refusé : ressource appartenant à un autre utilisateur',
    );
  }
}

export function assertAdmin(actor: AuthUser): void {
  if (actor.role !== UserRole.Admin) {
    throw new ForbiddenException('Réservé aux administrateurs');
  }
}
