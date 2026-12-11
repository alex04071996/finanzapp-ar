import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { InvitationService } from './invitation.service';

// Gestión de códigos de invitación. Solo el usuario autenticado de la app puede
// generarlos/listarlos.
@UseGuards(JwtAuthGuard)
@Controller('admin/invitation-codes')
export class InvitationController {
  constructor(private readonly invitations: InvitationService) {}

  @Post()
  create() {
    return this.invitations.createCode();
  }

  @Get()
  list() {
    return this.invitations.listCodes();
  }
}
