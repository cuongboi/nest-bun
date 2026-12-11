import { Logger, UseFilters, UsePipes } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import { Type } from '@sinclair/typebox';
import { BunWsExceptionFilter, type BunWsClient, type BunWsServer, type BunWsUpgradeInfo } from 'nest-bun/platform-bun';
import { TypeBoxDto, TypeBoxValidationPipe } from 'nest-bun/typebox';
import { UsersService } from '../users/users.service';

class ChatMessageDto extends TypeBoxDto(
  Type.Object({ room: Type.String({ minLength: 1, maxLength: 50 }), text: Type.String({ minLength: 1, maxLength: 500 }) }),
) {}

class JoinDto extends TypeBoxDto(Type.Object({ room: Type.String({ minLength: 1, maxLength: 50 }) })) {}

/**
 * Shares the HTTP port: ws://localhost:3000/ws
 * Messages: { "event": "ping" } | { "event": "join", "data": { "room": "a" } } | { "event": "chat", "data": {...} }
 */
@UseFilters(new BunWsExceptionFilter())
@UsePipes(new TypeBoxValidationPipe({ coerceSources: [] }))
@WebSocketGateway({ path: '/ws' })
export class EventsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(EventsGateway.name);

  @WebSocketServer()
  server!: BunWsServer;

  constructor(private readonly users: UsersService) {}

  afterInit(server: BunWsServer): void {
    // forward user changes to every connected socket
    this.users.events$.subscribe((e) => server.broadcast('user', e));
  }

  handleConnection(client: BunWsClient, info: BunWsUpgradeInfo): void {
    this.logger.log(`connected ${client.id} from ${info.remoteAddress ?? 'unknown'}`);
    client.sendEvent('welcome', { id: client.id });
  }

  handleDisconnect(client: BunWsClient): void {
    this.logger.log(`disconnected ${client.id}`);
  }

  @SubscribeMessage('ping')
  ping() {
    return { event: 'pong', data: { at: Date.now() } };
  }

  @SubscribeMessage('echo')
  echo(@MessageBody() data: unknown) {
    return data; // sent back as { event: 'echo', data }
  }

  @SubscribeMessage('join')
  join(@ConnectedSocket() client: BunWsClient, @MessageBody() body: JoinDto) {
    client.subscribe(`room:${body.room}`);
    return { event: 'joined', data: { room: body.room } };
  }

  @SubscribeMessage('chat')
  chat(@ConnectedSocket() client: BunWsClient, @MessageBody() body: ChatMessageDto) {
    if (!client.isSubscribed(`room:${body.room}`)) throw new WsException('Join the room first');
    const sent = client.publish(`room:${body.room}`, 'chat', { from: client.id, text: body.text });
    return { event: 'chat:ack', data: { room: body.room, delivered: sent } };
  }
}
