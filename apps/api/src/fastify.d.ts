import type { UserRow } from "@vgm/db";

declare module "fastify" {
  interface FastifyRequest {
    user?: UserRow;
  }
}

export {};
