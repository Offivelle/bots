import { z } from 'zod';

/**
 * People in the company besides the owner. Each has a role; what a role may do is decided in
 * one place (the daemon's access table), and approvals go to whoever is allowed to decide them.
 *
 * - viewer: watches everything, changes nothing
 * - member: also talks to agents and gives them tasks
 * - manager: also decides the everyday approvals of their departments' agents (commands, app
 *   actions, memories), stops agents, pauses, and can pull the kill switch
 * - admin: everything except people, keys, billing and backups (those stay the owner's)
 */
export const ROLES = ['viewer', 'member', 'manager', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleLevel = (r: Role) => ROLES.indexOf(r) + 1;

export const Member = z.object({
  id: z.string(),
  name: z.string().min(1).max(40),
  role: z.enum(['viewer', 'member', 'manager', 'admin']),
  /** For managers: the departments whose approvals come to them (empty = all). */
  departments: z.array(z.string()).max(30).optional(),
  /** How they appear in the world (a look id). */
  look: z.string().max(140).optional(),
  status: z.enum(['invited', 'active', 'removed']),
  /** Connected to the world right now (how many windows). */
  online: z.number().int().min(0).default(0),
  invitedAt: z.number(),
  joinedAt: z.number().optional(),
  lastSeenAt: z.number().optional(),
});
export type Member = z.infer<typeof Member>;

/** POST /v1/members — the owner invites someone. */
export const InviteMember = z.object({
  name: z.string().trim().min(1).max(40),
  role: z.enum(['viewer', 'member', 'manager', 'admin']),
  departments: z.array(z.string()).max(30).optional(),
});
export type InviteMember = z.infer<typeof InviteMember>;

/** PATCH /v1/members/:id */
export const UpdateMember = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  role: z.enum(['viewer', 'member', 'manager', 'admin']).optional(),
  departments: z.array(z.string()).max(30).optional(),
  look: z.string().max(140).optional(),
});
export type UpdateMember = z.infer<typeof UpdateMember>;
