import { z } from 'zod';

/** How much an agent may do on its own (enforced by the policy engine from Milestone 4). */
export const Tier = z.enum(['observer', 'worker', 'trusted']);
export type Tier = z.infer<typeof Tier>;

export const Position = z.object({
  id: z.string(),
  title: z.string(),
  /** One line for the Hire dialog. */
  summary: z.string(),
  tier: Tier,
  /** The role's standing instructions (becomes part of the agent's persona). */
  instructions: z.string(),
});
export type Position = z.infer<typeof Position>;

export const CatalogDepartment = z.object({
  id: z.string(),
  name: z.string(),
  accent: z.string(),
  charter: z.string(),
  positions: z.array(Position).min(1),
});
export type CatalogDepartment = z.infer<typeof CatalogDepartment>;

/** Every department and position you can hire into (world/catalog.json). */
export const Catalog = z.object({
  version: z.literal(1),
  departments: z.array(CatalogDepartment),
});
export type Catalog = z.infer<typeof Catalog>;

export function findPosition(
  catalog: Catalog,
  departmentId: string,
  positionId: string,
): { department: CatalogDepartment; position: Position } | undefined {
  const department = catalog.departments.find((d) => d.id === departmentId);
  const position = department?.positions.find((p) => p.id === positionId);
  return department && position ? { department, position } : undefined;
}

/** The working styles you can give your CEO during onboarding. */
export const CEO_STYLES = {
  operator: { label: 'Decisive operator', blurb: 'Fast, direct, action first. Short updates.' },
  coach: { label: 'Friendly coach', blurb: 'Warm and clear. Explains decisions and checks in often.' },
  analyst: { label: 'Careful analyst', blurb: 'Thorough and cautious. Data first, flags every risk.' },
} as const;
export type CeoStyle = keyof typeof CEO_STYLES;
