import type { AuthenticatedSession } from '../modules/identity/service.ts'

/** Server-trusted identity facts resolved from the opaque cookie and PostgreSQL Session. */
export type AuthContext = { actorId: string; userId: string; sessionId: string; email: string }
export type AuthResolver = (session: AuthenticatedSession | null) => AuthContext | null

export const resolveAuthContext: AuthResolver = session => session ? {
  actorId: session.userId,
  userId: session.userId,
  sessionId: session.id,
  email: session.user.email,
} : null
