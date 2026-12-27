import { z } from 'zod';

const integer = z.number().int().min(-900_000).max(900_000);
const length = z.number().int().min(1).max(100_000);
export const blenderSpec = z.strictObject({
  schemaVersion: z.literal(1), kind: z.literal('right_tetrahedron'),
  origin: z.tuple([integer, integer, integer]), dimensions: z.tuple([length, length, length]),
});

export const blenderGeneration = z.strictObject({
  profile: z.literal('blender53-original-tetra-v1'), version: z.literal('5.3.0'),
  executableDigest: z.string().regex(/^[a-f0-9]{64}$/), spec: blenderSpec,
});

export const blenderInstallation = z.strictObject({ executable: z.string(), version: z.literal('5.3.0'),
  executableDigest: z.string().regex(/^[a-f0-9]{64}$/) });
