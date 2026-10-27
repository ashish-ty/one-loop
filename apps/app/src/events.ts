import { EventEmitter } from "node:events";

/** In-process domain events. Handlers that must survive a crash also enqueue a durable job. */
export interface DomainEventMap {
  "member.removed": { memberId: string; removedBy: string };
}

export class DomainEvents {
  private readonly emitter = new EventEmitter();

  on<K extends keyof DomainEventMap>(event: K, handler: (payload: DomainEventMap[K]) => void | Promise<void>): void {
    this.emitter.on(event, (payload: DomainEventMap[K]) => {
      void Promise.resolve(handler(payload)).catch((error: unknown) => console.error(`handler for ${event} failed`, error));
    });
  }

  emit<K extends keyof DomainEventMap>(event: K, payload: DomainEventMap[K]): void {
    this.emitter.emit(event, payload);
  }
}
