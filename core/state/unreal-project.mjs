import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { BridgeError } from './phase0-project.mjs';
import { confined } from './confined-path.mjs';
import { assertEditorIdle, runProductionEditor } from '../../bridges/unreal/production-editor.mjs';
import { applyRequest, rollbackRequest, unrealId, levelFile, levelPath, levelReport } from '../schemas/unreal-operation.mjs';
import { bindingForAsset } from '../schemas/asset-registry.mjs';
import { inventory, equalInventory, changedResources, copySnapshot, publishResource, fileDigest } from './unreal-inventory.mjs';
import { productionSchema, enableExternalSchema, schemaVersion } from './production-journal.mjs';
import { blenderInstallation } from '../schemas/blender-asset.mjs';
import { assertBlenderIdle, blenderInstallationFor } from '../../bridges/blender/geometry.mjs';
import { qualitySchema, hasQuality } from './quality-journal.mjs';
import { worldLayoutSchema } from './world-layout-journal.mjs';
import { runtimeLinkSchema, hasRuntimeLinks } from './runtime-link-journal.mjs';
import { prepareRuntimeRoute, playRuntimeRoute } from '../../bridges/unreal/runtime-link-editor.mjs';

const reject = (code, message) => { throw new BridgeError(code, message); };
const permissionsSchema = z.strictObject({ read: z.boolean(), write: z.boolean(), execute: z.boolean(), rollback: z.boolean() });
const grantSchema = z.strictObject({ schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7), z.literal(8), z.literal(9)]), projectId: unrealId, workspace: z.string(),
  descriptor: z.string().regex(/^[A-Za-z0-9_ -]+\.uproject$/), descriptorHash: z.string().regex(/^[0-9a-f]{64}$/),
  unrealRoot: z.string(), generation: z.number().int().nonnegative(), permissions: permissionsSchema, blender: blenderInstallation.optional() })
  .refine(grant => grant.schemaVersion >= 7 || (grant.schemaVersion === 6) === Boolean(grant.blender), 'Blender grant requires schema 6 or later');
const marshal = value => JSON.stringify(value);
const parse = value => JSON.parse(value);
const permissions = ['read', 'write', 'execute', 'rollback'];
const comparable = value => process.platform === 'win32' ? value.toLowerCase() : value;
const leaseSchema = `CREATE TABLE IF NOT EXISTS operation_leases (
  operation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, pid INTEGER, cancellation_requested INTEGER)`;

function canonical(path) {
  if (!isAbsolute(path) || (process.platform === 'win32' && !/^[A-Za-z]:\\/.test(path))) throw new Error('Local absolute path required');
  const real = realpathSync(path);
  if (comparable(real) !== comparable(resolve(path))) throw new Error('Noncanonical path');
  return real;
}

function validateProject(workspace, descriptor) {
  const file = confined(workspace, join(workspace, descriptor), true);
  if (readdirSync(workspace).filter(name => name.toLowerCase().endsWith('.uproject')).length !== 1) {
    throw new Error('Exactly one project descriptor is required in the registered root');
  }
  const value = parse(readFileSync(file, 'utf8'));
  if (value.Modules?.length || existsSync(join(workspace, 'Source')) || existsSync(join(workspace, 'Plugins'))
      || existsSync(join(workspace, 'Content', 'Python'))) throw new Error('Only trusted content-only projects without custom startup code are currently supported');
  const enabled = new Set((value.Plugins ?? []).filter(item => item.Enabled).map(item => item.Name));
  if (!enabled.has('PythonScriptPlugin') || !enabled.has('EditorScriptingUtilities')
      || [...enabled].some(name => !['PythonScriptPlugin', 'EditorScriptingUtilities'].includes(name))) {
    throw new Error('Explicit Python and editor scripting only are required in the project descriptor');
  }
  const disabled = new Set((value.Plugins ?? []).filter(item => item.Enabled === false).map(item => item.Name));
  for (const name of ['ModelContextProtocol', 'AllToolsets', 'EditorToolset', 'FileSystemToolset', 'ShellToolset', 'AndroidFileServer']) {
    if (!disabled.has(name)) throw new Error('Native MCP toolsets and Android File Server must be explicitly disabled');
  }
  if (existsSync(join(workspace, 'Config'))) {
    confined(workspace, join(workspace, 'Config'));
    for (const entry of readdirSync(join(workspace, 'Config'), { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      if (entry.isSymbolicLink()) throw new Error('Linked configuration is unsupported');
      const config = confined(workspace, join(entry.parentPath, entry.name), true);
      if (/startupscript|additionalpaths|python|defaulteditorstartupmap|editorstartupmap/i.test(readFileSync(config, 'utf8'))) {
        throw new Error('Project startup configuration requires independent approval and is currently unsupported');
      }
    }
  }
  return file;
}

function engine(unrealRoot) {
  const root = canonical(unrealRoot);
  const v = parse(readFileSync(join(root, 'Engine/Build/Build.version'), 'utf8'));
  if (v.MajorVersion !== 5 || v.MinorVersion !== 9 || v.PatchVersion !== 0 || v.Changelist !== 61469031) throw new Error('Unverified Unreal engine build');
  return canonical(join(root, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'));
}

function loadGrant(grantFile) {
  const file = canonical(grantFile), workspace = canonical(dirname(dirname(file)));
  if (file !== join(workspace, '.aaa-unreal', 'grant.json')) throw new Error('Expected registered local Unreal grant');
  const grant = grantSchema.parse(parse(readFileSync(confined(workspace, file, true), 'utf8')));
  if (grant.workspace !== workspace) throw new Error('Grant project mismatch');
  const projectFile = validateProject(workspace, grant.descriptor);
  if (fileDigest(projectFile) !== grant.descriptorHash) throw new Error('Authorized project descriptor changed');
  return { ...grant, id: grant.projectId, projectFile, grantFile: file, editor: engine(grant.unrealRoot),
    privateDirectory: join(workspace, '.aaa-unreal') };
}

export function registerUnrealProject(projectFile, unrealRoot, approvedPermissions) {
  projectFile = canonical(projectFile);
  const workspace = dirname(projectFile), descriptor = basename(projectFile);
  const grant = grantSchema.parse({ schemaVersion: 2, projectId: randomUUID(), workspace, descriptor,
    descriptorHash: fileDigest(projectFile), unrealRoot: canonical(unrealRoot), generation: 0,
    permissions: approvedPermissions });
  validateProject(workspace, descriptor);
  engine(grant.unrealRoot);
  assertEditorIdle();
  const initial = inventory(workspace, descriptor);
  const privateDirectory = confined(workspace, join(workspace, '.aaa-unreal'));
  mkdirSync(privateDirectory);
  mkdirSync(join(privateDirectory, 'operations'));
  const db = new DatabaseSync(join(privateDirectory, 'state.sqlite'));
  try {
    db.exec(`PRAGMA synchronous=FULL;
      CREATE TABLE state (project_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, inventory TEXT NOT NULL, levels TEXT NOT NULL);
      CREATE TABLE operations (id TEXT PRIMARY KEY, request TEXT NOT NULL, checkpoint TEXT NOT NULL UNIQUE,
        expected INTEGER NOT NULL, status TEXT NOT NULL, before_inventory TEXT NOT NULL, before_levels TEXT NOT NULL,
        after_inventory TEXT, after_levels TEXT, evidence TEXT, pid INTEGER, result TEXT, error TEXT);`);
    db.exec(leaseSchema);
    db.prepare('INSERT INTO state VALUES (?,0,?,?)').run(grant.projectId, marshal(initial), '{}');
  } finally { db.close(); }
  const lock = new DatabaseSync(join(privateDirectory, 'lock.sqlite')); lock.close();
  const grantFile = join(privateDirectory, 'grant.json');
  writeFileSync(grantFile, marshal(grant), { flag: 'wx' });
  return { projectId: grant.projectId, revision: 0, grantFile, permissions: grant.permissions };
}

export function updateUnrealPermissions(grantFile, next) {
  const original = loadGrant(grantFile);
  return withGrantLock(original, () => {
    const project = loadGrant(grantFile);
    const permissions = permissionsSchema.parse(next);
    const grant = grantSchema.parse({ schemaVersion: project.schemaVersion, projectId: project.id, workspace: project.workspace,
      descriptor: project.descriptor, descriptorHash: project.descriptorHash, unrealRoot: project.unrealRoot,
      generation: project.generation + 1, permissions, ...(project.blender ? { blender: project.blender } : {}) });
    const temp = confined(project.workspace, join(project.privateDirectory, 'grant-' + randomUUID() + '.tmp'));
    writeFileSync(temp, marshal(grant), { flag: 'wx' });
    renameSync(temp, project.grantFile);
    return { projectId: project.id, generation: grant.generation, permissions };
  });
}

// Owner-only protocol upgrade. Version 0.1.2 rejects this grant format, so an
// older CLI cannot bypass the new short grant/publication lock.
export function enableUnrealProduction(grantFile) {
  return upgradeUnrealProtocol(grantFile, 2);
}

export function enableUnrealAssets(grantFile) {
  return upgradeUnrealProtocol(grantFile, 3);
}

export function enableUnrealAssetVersions(grantFile, memory) {
  return enableAssetProtocol(grantFile, memory, 4);
}

export function enableUnrealAssetImports(grantFile, memory) {
  return enableAssetProtocol(grantFile, memory, 5);
}

export function enableBlenderAssets(grantFile, memory, executable) {
  const blender = blenderInstallationFor(executable);
  assertBlenderIdle();
  return enableAssetProtocol(grantFile, memory, 6, blender);
}

export function enableQualityValidation(grantFile, memory) {
  return enableAssetProtocol(grantFile, memory, 7);
}

export function enableWorldLayout(grantFile, memory) {
  return enableAssetProtocol(grantFile, memory, 8);
}

export function enableRuntimeLinks(grantFile, memory) {
  return enableAssetProtocol(grantFile, memory, 9);
}

function enableAssetProtocol(grantFile, memory, version, blender) {
  if (!memory || memory.readOnly) reject('UNAUTHORIZED', 'Version coordination requires both local writable owner grants');
  return upgradeUnrealProtocol(grantFile, version, project => {
    if (memory.grant.workspace !== project.workspace) reject('UNAUTHORIZED', 'Memory and Unreal roots must match');
    if (blender && project.blender && marshal(project.blender) !== marshal(blender)) reject('BLENDER_CONFIGURATION', 'Existing Blender grant differs; reviewed migration is required');
    // Fence an old memory-only runtime first. If updating the editor grant is
    // interrupted, repeating the explicit upgrade is safe and monotonic.
    const needsMemoryFence = memory.transaction(() => {
      memory.authorize(memory.grant.projectId);
      memory.db.exec(productionSchema);
      const prior = schemaVersion(memory.db);
      if (![1, 2, 3, 4, 5, 6, 7, 8, 9].includes(prior)) reject('UNSUPPORTED_SCHEMA', 'Production journal version is not supported');
      if (version === 8 && (prior < 7 || project.schemaVersion < 7)) reject('WORLD_LAYOUT_UPGRADE_REQUIRED', 'Enable quality coordination before world layout migration');
      if (version === 9 && (prior < 8 || project.schemaVersion < 8)) reject('RUNTIME_LINK_UPGRADE_REQUIRED', 'Enable world layout coordination before runtime link migration');
      if (memory.db.prepare("SELECT 1 FROM sqlite_master WHERE name='production_external_attempts'").get()
        && memory.db.prepare("SELECT 1 FROM production_external_attempts WHERE status='pending'").get()) {
        reject('RECOVERY_REQUIRED', 'Reconcile pending production attempts before upgrading the grant');
      }
      enableExternalSchema(memory.db, version);
      if (version === 7) memory.db.exec(qualitySchema);
      if (version === 8) memory.db.exec(worldLayoutSchema);
      if (version === 9) memory.db.exec(runtimeLinkSchema);
      if (hasQuality(memory.db) && memory.db.prepare("SELECT 1 FROM quality_runs WHERE status='running'").get()) reject('RECOVERY_REQUIRED', 'Reconcile pending quality runs before upgrading the grant');
      if (hasRuntimeLinks(memory.db) && memory.db.prepare("SELECT 1 FROM runtime_link_runs WHERE status='running'").get()) reject('RECOVERY_REQUIRED', 'Reconcile pending runtime runs before upgrading the grant');
      return project.schemaVersion < version || prior < version || Boolean(blender && !project.blender);
    });
    // Existing open memory-only sessions must also reauthorize after upgrade.
    // Preserve both permission flags while advancing the grant revision.
    if (needsMemoryFence) memory.setJobAuthorization(memory.grant.allowJobs);
  }, blender);
}

function upgradeUnrealProtocol(grantFile, version, prepare, blender) {
  const bridge = new UnrealProject(grantFile);
  try {
    return bridge.lockedSync(() => bridge.grantFence(() => {
      const project = loadGrant(grantFile);
      assertEditorIdle();
      bridge.ready();
      prepare?.(project);
      if (project.schemaVersion >= version && !(blender && !project.blender)) return { projectId: project.id, schemaVersion: project.schemaVersion, generation: project.generation };
      const installation = blender ?? project.blender;
      const grant = grantSchema.parse({ schemaVersion: Math.max(version, project.schemaVersion), projectId: project.id, workspace: project.workspace,
        descriptor: project.descriptor, descriptorHash: project.descriptorHash, unrealRoot: project.unrealRoot,
        generation: project.generation + 1, permissions: project.permissions, ...(installation ? { blender: installation } : {}) });
      const temp = confined(project.workspace, join(project.privateDirectory, 'grant-' + randomUUID() + '.tmp'));
      writeFileSync(temp, marshal(grant), { flag: 'wx' });
      renameSync(temp, project.grantFile);
      return { projectId: project.id, schemaVersion: grant.schemaVersion, generation: grant.generation };
    }));
  } finally { bridge.close(); }
}

// The short grant lock permits owner revocation during staging but serializes
// supported grant changes with live publication and production acceptance.
function withGrantLock(project, callback) {
  const lock = new DatabaseSync(confined(project.workspace, join(project.privateDirectory, 'grant-lock.sqlite')));
  try {
    lock.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
    try { return callback(); } finally { lock.exec('ROLLBACK'); }
  } finally { lock.close(); }
}

function sameTransform(a, b) {
  return ['position', 'rotation', 'scale'].every(key => a[key].every((v, i) => Math.abs(v - b[key][i]) < 0.001));
}

function expectedLevels(prior, changes, assets = []) {
  const expected = structuredClone(prior);
  for (const change of changes) {
    if (change.kind === 'create_level') {
      if (expected[change.levelId]) reject('RESOURCE_EXISTS', 'Level ID already registered');
      expected[change.levelId] = { levelId: change.levelId, package: levelPath(change.levelId), actors: [] };
      continue;
    }
    if (change.kind === 'create_runtime_route') {
      if (change.levelId !== change.spec.routeId || expected[change.levelId]) reject('RESOURCE_EXISTS', 'Runtime route map identity is unavailable');
      expected[change.levelId] = { levelId: change.levelId, package: levelPath(change.levelId), actors: [], runtimeRoute: { spec: change.spec } };
      continue;
    }
    const level = expected[change.levelId];
    if (!level) reject('UNKNOWN_RESOURCE', 'Level is not builder managed');
    if (level.runtimeRoute) reject('RUNTIME_ROUTE_IMMUTABLE', 'Runtime route maps require an explicit new approved link version');
    const found = level.actors.find(actor => actor.actorId === change.actorId);
    if (change.kind === 'place_cube' || change.kind === 'place_static_mesh') {
      if (Object.values(expected).some(report => report.actors.some(actor => actor.actorId === change.actorId))) {
        reject('RESOURCE_EXISTS', 'Actor ID is already registered');
      }
      if (change.kind === 'place_cube') level.actors.push({ actorId: change.actorId, mesh: '/Engine/BasicShapes/Cube.Cube', transform: change.transform });
      else {
        const asset = assets.find(item => item.assetId === change.assetId && item.version === change.assetVersion);
        if (!asset) reject('STALE_ASSET', 'Registered asset version unavailable');
        level.actors.push({ actorId: change.actorId, mesh: asset.mesh.object, assetId: asset.assetId,
          assetVersion: asset.version, materials: asset.mesh.materials, transform: change.transform });
      }
    } else if (change.kind === 'upgrade_static_mesh') {
      if (!found || found.assetId !== change.assetId || found.assetVersion !== change.fromAssetVersion || change.fromAssetVersion >= change.assetVersion) {
        reject('STALE_ASSET_VERSION', 'Actor does not reference the reviewed prior version');
      }
      const asset = assets.find(item => item.assetId === change.assetId && item.version === change.assetVersion);
      if (!asset) reject('STALE_ASSET', 'Registered destination version unavailable');
      Object.assign(found, { assetVersion: asset.version, mesh: asset.mesh.object, materials: asset.mesh.materials });
    } else {
      if (!found) reject('UNKNOWN_RESOURCE', 'Actor is not registered in this level');
      found.transform = change.transform;
    }
  }
  return expected;
}

function validateReports(expected, actual, ids) {
  if (actual.length !== ids.length) throw new Error('Editor reports missing level');
  const result = structuredClone(expected);
  for (const id of ids) {
    const target = expected[id], observed = actual.find(row => row.levelId === id);
    if (target?.runtimeRoute) {
      const report = levelReport.parse(observed), route = report.runtimeRoute, spec = target.runtimeRoute.spec;
      const streams = [spec.source, spec.destination].map(endpoint => ({ levelId: endpoint.levelId, origin: endpoint.origin, kind: 'always_loaded' }));
      const ordered = items => [...items].sort((a, b) => a.levelId.localeCompare(b.levelId));
      if (!route || report.package !== levelPath(id) || report.actors.length || report.totalActors < 3 || marshal(route.spec) !== marshal(spec) ||
        marshal(ordered(route.streams)) !== marshal(ordered(streams)) || new Set([route.characterGuid, route.navGuid, route.playerStartGuid]).size !== 3 ||
        (target.runtimeRoute.characterGuid && (marshal(target.runtimeRoute) !== marshal(route) || target.totalActors !== report.totalActors))) reject('RUNTIME_LINK_INTEGRITY', 'Saved runtime route differs from the approved independent reopen');
      result[id] = report;
      continue;
    }
    if (!observed || observed.package !== levelPath(id) || observed.actors.length !== target.actors.length
        || observed.totalActors !== (target.totalActors === undefined ? target.actors.length
          : target.totalActors + target.actors.filter(a => !a.engineGuid).length)) {
      throw new Error('Level composition differs from expected state');
    }
    for (const actor of target.actors) {
      const verified = observed.actors.find(row => row.actorId === actor.actorId);
      if (!verified || (actor.engineGuid && verified.engineGuid !== actor.engineGuid)
          || actor.mesh !== verified.mesh || actor.assetId !== verified.assetId || actor.assetVersion !== verified.assetVersion
          || marshal(actor.materials) !== marshal(verified.materials) || !sameTransform(actor.transform, verified.transform)) {
        throw new Error('Actor identity, mesh or transform differs');
      }
    }
    if (new Set(observed.actors.map(a => a.engineGuid)).size !== observed.actors.length) throw new Error('Duplicate actor GUID');
    result[id] = observed;
  }
  return result;
}

export class UnrealProject {
  constructor(grantFile, { readOnly = false, timeoutMs = 180_000, publisher = publishResource } = {}) {
    this.project = loadGrant(grantFile);
    this.readOnly = readOnly;
    this.timeoutMs = timeoutMs;
    this.publisher = publisher;
    this.active = new Map();
    this.ownerId = randomUUID();
    this.db = new DatabaseSync(confined(this.project.workspace, join(this.project.privateDirectory, 'state.sqlite'), true));
    this.lock = new DatabaseSync(confined(this.project.workspace, join(this.project.privateDirectory, 'lock.sqlite'), true));
    this.db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000');
    if (!this.db.prepare('SELECT 1 FROM state WHERE project_id=?').get(this.project.id)) throw new Error('Unreal journal identity mismatch');
  }

  close() { this.db.close(); this.lock.close(); }
  state() { return this.db.prepare('SELECT * FROM state WHERE project_id=?').get(this.project.id); }
  pending() { return this.db.prepare("SELECT * FROM operations WHERE status IN ('staging','publishing')").get(); }
  authorize(projectId, ...required) {
    const live = loadGrant(this.project.grantFile);
    if (projectId !== this.project.id || live.id !== this.project.id || live.schemaVersion !== this.project.schemaVersion
        || live.generation !== this.project.generation
        || marshal(live.permissions) !== marshal(this.project.permissions) || marshal(live.blender) !== marshal(this.project.blender)
        || required.some(key => !live.permissions[key] || (this.readOnly && ['write', 'rollback'].includes(key)))) {
      reject('UNAUTHORIZED', 'Local Unreal grant does not authorize this action');
    }
  }
  async locked(callback) {
    if (this.busy) reject('BUSY', 'Project operation is active');
    try { this.lock.exec('BEGIN IMMEDIATE'); } catch { reject('BUSY', 'Another process owns the project'); }
    this.busy = true;
    try { return await callback(); } finally { this.busy = false; this.lock.exec('ROLLBACK'); }
  }
  lockedSync(callback) {
    if (this.busy) reject('BUSY', 'Project operation is active');
    try { this.lock.exec('BEGIN IMMEDIATE'); } catch { reject('BUSY', 'Another process owns the project'); }
    this.busy = true;
    try { return callback(); } finally { this.busy = false; this.lock.exec('ROLLBACK'); }
  }
  grantFence(callback) { return withGrantLock(this.project, callback); }
  assetScope(projectId, levels, changes = [], production = null) {
    const route = changes.find(change => change.kind === 'create_runtime_route');
    if (route) {
      if (this.project.schemaVersion < 9 || production?.schemaVersion !== 4) reject('RUNTIME_LINK_APPROVAL_REQUIRED', 'Runtime route assembly requires the exact approved production contract');
      const managed = parse(this.state().levels);
      for (const endpoint of [route.spec.source, route.spec.destination]) {
        const level = managed[endpoint.levelId];
        if (!level || level.runtimeRoute) reject('RUNTIME_LINK_INTEGRITY', 'Runtime route sources must be managed location maps');
        levels = [...levels, level];
      }
    }
    if (changes.some(change => change.kind === 'upgrade_static_mesh') && (this.project.schemaVersion < 4 || !production?.assets)) {
      reject('ASSET_UPGRADE_APPROVAL_REQUIRED', 'Actor version upgrade requires an approved version-aware production task');
    }
    const scoped = levels.some(level => level.actors.some(actor => actor.assetId)) || changes.some(change => ['place_static_mesh', 'upgrade_static_mesh'].includes(change.kind));
    if (!scoped && !production?.assets) return [];
    if (this.project.schemaVersion < 3) reject('ASSET_UPGRADE_REQUIRED', 'Local owner must enable the asset coordination grant');
    if (production && !production.assets) reject('ASSET_SCOPE_REQUIRED', 'Asset-bearing production requires an exact approved asset contract');
    if (!this.assetRegistry) reject('UNAUTHORIZED', 'Registered asset operations require the same-root memory binding');
    this.assetRegistry.verifyPlacementVersions(changes);
    const records = this.assetRegistry.resolveActors(projectId, levels, changes);
    if (production) this.assetRegistry.verifyScope(records, production.assets);
    return records;
  }
  assetWorkerFields(records) {
    return records.length ? { registered_assets: records.map(record => ({ assetId: record.assetId, assetVersion: record.version,
      object: record.mesh.object, materials: record.mesh.materials })) } : {};
  }
  // Internal coordination snapshot; no filesystem path or callbacks exposed by MCP.
  verifiedState() {
    this.authorize(this.project.id, 'read');
    assertEditorIdle();
    const state = this.ready();
    return { revision: state.revision, inventory: parse(state.inventory) };
  }
  observe() { return inventory(this.project.workspace, this.project.descriptor); }
  ready() {
    if (this.pending()) reject('RECOVERY_REQUIRED', 'Prior operation requires local reconciliation');
    const state = this.state();
    if (!equalInventory(this.observe(), parse(state.inventory))) reject('EXTERNAL_CHANGE', 'Authorized resource inventory changed');
    return state;
  }
  directory(id) {
    return confined(this.project.workspace, join(this.project.privateDirectory, 'operations', id));
  }
  describe(projectId) {
    this.authorize(projectId, 'read');
    const state = this.state();
    return { projectId, revision: state.revision, engineVersion: '5.9.0-61469031', pending: Boolean(this.pending()),
      capabilities: permissions.filter(key => this.project.permissions[key] && !(this.readOnly && ['write', 'rollback'].includes(key))),
      levels: Object.keys(parse(state.levels)).sort() };
  }
  evidence(projectId, operationId) {
    this.authorize(projectId, 'read');
    const row = this.db.prepare('SELECT status,checkpoint,expected,evidence,error,result FROM operations WHERE id=?').get(operationId);
    if (!row) reject('NOT_FOUND', 'Operation is unknown');
    const hasLeases = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='operation_leases'").get();
    const lease = hasLeases ? this.db.prepare('SELECT started_at,expires_at,pid,cancellation_requested FROM operation_leases WHERE operation_id=?').get(operationId) : null;
    return { status: row.status, checkpointId: row.checkpoint, expectedRevision: row.expected, lease: lease ?? null,
      evidence: row.evidence ? parse(row.evidence) : null, result: row.result ? parse(row.result) : null, error: row.error };
  }
  async stage(state, directory) {
    const stage = join(directory, 'stage');
    mkdirSync(stage);
    copySnapshot(this.project.workspace, stage, parse(state.inventory));
    if (!equalInventory(this.observe(), parse(state.inventory))) reject('EXTERNAL_CHANGE', 'Project changed while staging');
    return stage;
  }
  async invoke(stage, directory, label, request, signal, track = false) {
    return runProductionEditor(this.project, join(stage, this.project.descriptor), join(directory, label), request,
      { signal, timeoutMs: this.timeoutMs, onProcess: track ? pid => {
        this.db.prepare('UPDATE operations SET pid=? WHERE id=?').run(pid, request.operation_id);
        this.db.prepare('UPDATE operation_leases SET pid=?,expires_at=? WHERE operation_id=? AND owner_id=?')
          .run(pid, Date.now() + this.timeoutMs + 60_000, request.operation_id, this.ownerId);
      } : undefined });
  }
  async inspect(projectId, levelIds = [], { signal, accept, expectedRevision, beforeStart, operationId, binding, spatial = false } = {}) {
    this.authorize(projectId, 'read', 'execute');
    return this.locked(async () => {
      beforeStart?.();
      const state = this.ready();
      if (expectedRevision !== undefined && state.revision !== expectedRevision) reject('STALE_REVISION', 'Project revision changed');
      const prior = parse(state.levels);
      if (levelIds.some(id => !prior[id])) reject('UNKNOWN_RESOURCE', 'Level is not builder managed');
      if (levelIds.some(id => prior[id].runtimeRoute)) reject('RUNTIME_ROUTE_INSPECTION_REQUIRED', 'Use an approved runtime-link validation job for route maps');
      const records = this.assetScope(projectId, levelIds.map(id => prior[id]), [], accept ? binding?.external ?? {} : null);
      const id = operationId ?? randomUUID(), directory = this.directory(id);
      mkdirSync(directory);
      const stage = await this.stage(state, directory);
      if (spatial && this.project.schemaVersion < 8) reject('WORLD_LAYOUT_UPGRADE_REQUIRED', 'Spatial inspection requires explicit world layout coordination');
      const report = await this.invoke(stage, directory, 'inspect', { operation_id: id, action: spatial ? 'inspect_spatial' : 'inspect', changes: [], level_ids: levelIds,
        ...this.assetWorkerFields(records) }, signal);
      if (!equalInventory(inventory(stage, this.project.descriptor), parse(state.inventory))
          || !equalInventory(this.observe(), parse(state.inventory))) reject('EXTERNAL_CHANGE', 'Inventory changed during inspection');
      this.authorize(projectId, 'read', 'execute');
      validateReports(prior, report.levels, levelIds);
      if (spatial && report.levels.some(level => !level.actorBounds || level.actorBounds.length !== level.actors.length || new Set(level.actorBounds.map(item => item.actorId)).size !== level.actors.length ||
        level.actorBounds.some(item => !level.actors.some(actor => actor.actorId === item.actorId) || item.min.some((value, axis) => value > item.max[axis])))) reject('WORLD_LAYOUT_INTEGRITY', 'Spatial measurement is incomplete or invalid');
      for (const record of records) {
        if (this.assetRegistry.read(projectId, record.assetId, record.version).recordDigest !== record.recordDigest) {
          reject('STALE_ASSET', 'Registered asset changed during inspection');
        }
      }
      const result = { ...this.describe(projectId), assets: report.assets, levels: report.levels };
      if (records.length) result.registeredAssets = records.map(bindingForAsset);
      if (accept) return this.grantFence(() => {
        signal?.throwIfAborted();
        this.authorize(projectId, 'read', 'execute');
        if (!equalInventory(this.observe(), parse(state.inventory))) reject('EXTERNAL_CHANGE', 'Live inventory changed before acceptance');
        return accept(result, parse(state.inventory));
      });
      return result;
    });
  }
  cancel(projectId, operationId) {
    this.authorize(projectId, 'write', 'execute');
    const controller = this.active.get(operationId);
    if (!controller) reject('NOT_ACTIVE', 'Operation is not active in this server');
    this.db.prepare('UPDATE operation_leases SET cancellation_requested=? WHERE operation_id=? AND owner_id=?')
      .run(Date.now(), operationId, this.ownerId);
    controller.abort();
    return { operationId, cancellationRequested: true };
  }
  async apply(raw, { signal, binding, coordinate, beforeStart } = {}) {
    const request = applyRequest.parse(raw);
    const recorded = binding ? { ...request, productionBinding: binding } : request;
    this.authorize(request.projectId, 'read', 'write', 'execute');
    const route = request.changes.find(change => change.kind === 'create_runtime_route');
    if (route && (this.project.schemaVersion !== 9 || binding?.external.schemaVersion !== 4 || !coordinate || request.changes.length !== 1)) reject('RUNTIME_LINK_APPROVAL_REQUIRED', 'Only a coordinated exact owner-approved route job may create a runtime map');
    return this.locked(async () => {
      beforeStart?.();
      const replay = this.replay(request.operationId, recorded);
      if (replay) return replay;
      const state = this.ready();
      if (state.revision !== request.expectedRevision) reject('STALE_REVISION', 'Project revision changed');
      const before = parse(state.inventory), prior = parse(state.levels);
      const ids = [...new Set(request.changes.map(change => change.levelId))].sort();
      const records = this.assetScope(request.projectId, ids.map(id => prior[id]).filter(Boolean), request.changes, binding?.external ?? null);
      const expected = expectedLevels(prior, request.changes, records);
      for (const change of request.changes) if (['create_level','create_runtime_route'].includes(change.kind) && before[levelFile(change.levelId)]) {
        reject('RESOURCE_EXISTS', 'Unmanaged package already occupies the target');
      }
      const allowed = ids.map(levelFile);
      for (const file of allowed) {
        const stem = file.slice(0, -5).toLowerCase();
        const external = stem.replace('content/', 'content/__externalactors__/');
        const objects = stem.replace('content/', 'content/__externalobjects__/');
        if (Object.keys(before).some(name => {
          const path = name.toLowerCase();
          return (path.startsWith(stem + '.') && path !== file.toLowerCase())
            || path.startsWith(external + '/') || path.startsWith(objects + '/');
        })) reject('UNSUPPORTED_PACKAGE', 'External actor/object packages or sidecars are unsupported');
      }
      signal?.throwIfAborted();
      const directory = this.begin(recorded, state);
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      this.active.set(request.operationId, controller);
      try {
        const backup = join(directory, 'before'); mkdirSync(backup);
        copySnapshot(this.project.workspace, backup, Object.fromEntries(allowed.filter(name => before[name]).map(name => [name, before[name]])));
        const stage = await this.stage(state, directory);
        const runtimeWorker = async (label, inspect) => {
          const result = await prepareRuntimeRoute(this.project, join(stage, this.project.descriptor), join(directory, label), route.spec, request.operationId,
            { signal: controller.signal, timeoutMs: this.timeoutMs, inspect, onProcess: pid => {
              this.db.prepare('UPDATE operations SET pid=? WHERE id=?').run(pid, request.operationId);
              this.db.prepare('UPDATE operation_leases SET pid=?,expires_at=? WHERE operation_id=? AND owner_id=?').run(pid, Date.now() + this.timeoutMs + 60_000, request.operationId, this.ownerId);
            } });
          return { engine_version: result.engine_version, levels: [levelReport.parse(result.route)] };
        };
        const report = route ? await runtimeWorker('apply', false) : await this.invoke(stage, directory, 'apply', { operation_id: request.operationId, action: 'apply',
          changes: request.changes, level_ids: [], ...this.assetWorkerFields(records) }, controller.signal, true);
        const candidate = inventory(stage, this.project.descriptor);
        const delta = changedResources(before, candidate);
        if (!delta.length || delta.some(name => !allowed.includes(name)) || allowed.some(name => !candidate[name])) {
          throw new Error('Editor modified resources outside the approved package set');
        }
        const first = validateReports(expected, report.levels, ids);
        const reopened = route ? await runtimeWorker('reopen', true) : await this.invoke(stage, directory, 'reopen', { operation_id: request.operationId, action: 'inspect',
          changes: [], level_ids: ids, ...this.assetWorkerFields(records) }, controller.signal, true);
        const verified = validateReports(first, reopened.levels, ids);
        if (!equalInventory(candidate, inventory(stage, this.project.descriptor))) throw new Error('Candidate changed on reopening');
        controller.signal.throwIfAborted();
        this.authorize(request.projectId, 'read', 'write', 'execute');
        const evidence = { engineVersion: reopened.engine_version,
          levels: reopened.levels, resources: delta.map(name => ({ name, before: before[name] ?? null, after: candidate[name] ?? null })) };
        if (records.length) evidence.registeredAssets = records.map(bindingForAsset);
        return this.grantFence(() => {
          controller.signal.throwIfAborted();
          this.authorize(request.projectId, 'read', 'write', 'execute');
          const receipt = this.prospectiveReceipt(request, state, evidence);
          const publish = fence => this.publish(request, state, stage, candidate, verified, evidence, ['read', 'write', 'execute'], fence);
          return coordinate ? coordinate(receipt, candidate, publish) : records.length ? this.assetRegistry.fence(records, () => publish()) : publish();
        });
      } catch (error) { this.fail(request.operationId, before); throw error instanceof BridgeError ? error : new BridgeError('OPERATION_FAILED', 'Staged editor operation failed; inspect durable evidence'); }
      finally { signal?.removeEventListener('abort', abort); this.active.delete(request.operationId); }
    });
  }
  async inspectRuntime(projectId, spec, { signal, accept, expectedRevision, beforeStart, operationId, binding } = {}) {
    this.authorize(projectId, 'read', 'execute');
    if (this.project.schemaVersion !== 9 || binding?.external.schemaVersion !== 4 || binding.external.operation.kind !== 'inspect_runtime' || !accept) reject('RUNTIME_LINK_APPROVAL_REQUIRED', 'Only a coordinated approved runtime validation job may launch PIE');
    return this.locked(async () => {
      beforeStart?.();
      const state = this.ready(), prior = parse(state.levels), before = parse(state.inventory), route = prior[spec.routeId];
      if (expectedRevision !== state.revision) reject('STALE_REVISION', 'Runtime validation targets a stale editor revision');
      if (!route?.runtimeRoute || marshal(route.runtimeRoute.spec) !== marshal(spec) || !prior[spec.source.levelId] || !prior[spec.destination.levelId]) reject('RUNTIME_LINK_NOT_REALIZED', 'Exact approved route map is unavailable');
      const records = this.assetScope(projectId, [prior[spec.source.levelId], prior[spec.destination.levelId]], [], binding.external);
      const directory = this.directory(operationId); mkdirSync(directory);
      const stage = await this.stage(state, directory);
      const response = await playRuntimeRoute(this.project, join(stage, this.project.descriptor), join(directory, 'play'), spec, operationId,
        { signal, timeoutMs: this.timeoutMs });
      const after = inventory(stage, this.project.descriptor), changes = changedResources(before, after);
      // A full editor can create its built-in DefaultInput.ini in a private
      // stage when absent. Record that hash; never publish it or accept changes
      // to an existing configuration, source map, asset or route package.
      if (changes.some(name => name !== 'Config/DefaultInput.ini' || before[name] !== undefined || after[name] === undefined) || !equalInventory(before, this.observe())) reject('EXTERNAL_CHANGE', 'Runtime inspection altered staged or live authorized project resources');
      const receipt = { projectId, operationId, revision: state.revision, engineVersion: response.engine_version, runtime: response.runtime,
        ...(changes.length ? { generatedConfig: { name: changes[0], digest: after[changes[0]] } } : {}), ...(records.length ? { registeredAssets: records.map(bindingForAsset) } : {}) };
      return this.grantFence(() => {
        signal?.throwIfAborted(); this.authorize(projectId, 'read', 'execute');
        assertEditorIdle();
        if (!equalInventory(before, this.observe())) reject('EXTERNAL_CHANGE', 'Live project changed before runtime acceptance');
        this.assetScope(projectId, [prior[spec.source.levelId], prior[spec.destination.levelId]], [], binding.external);
        return accept(receipt, before);
      });
    });
  }
  replay(id, request) {
    const row = this.db.prepare('SELECT * FROM operations WHERE id=?').get(id);
    if (!row) return null;
    if (row.request !== marshal(request)) reject('ID_CONFLICT', 'Operation ID is already used');
    if (row.status === 'committed') return { ...parse(row.result), replayed: true };
    reject(row.status === 'failed' ? 'TERMINAL_OPERATION' : 'RECOVERY_REQUIRED', 'Operation requires a new ID after local reconciliation');
  }
  begin(request, state) {
    assertEditorIdle();
    const directory = this.directory(request.operationId);
    mkdirSync(directory);
    this.db.prepare(`INSERT INTO operations (id,request,checkpoint,expected,status,before_inventory,before_levels)
      VALUES (?,?,?,?,'staging',?,?)`).run(request.operationId, marshal(request), randomUUID(), state.revision, state.inventory, state.levels);
    this.db.exec(leaseSchema);
    const now = Date.now();
    this.db.prepare('INSERT INTO operation_leases(operation_id,owner_id,started_at,expires_at) VALUES (?,?,?,?)')
      .run(request.operationId, this.ownerId, now, now + 2 * this.timeoutMs + 60_000);
    return directory;
  }
  prospectiveReceipt(request, state, evidence) {
    const row = this.db.prepare('SELECT checkpoint FROM operations WHERE id=?').get(request.operationId);
    return { projectId: request.projectId, operationId: request.operationId, revision: state.revision + 1,
      checkpointId: row.checkpoint, replayed: false, ...evidence };
  }
  publish(request, state, candidateRoot, after, levels, evidence, required = ['read', 'write', 'execute'], fence, commitRegistry) {
    const before = parse(state.inventory);
    assertEditorIdle();
    this.authorize(request.projectId, ...required);
    const lease = this.db.prepare('SELECT * FROM operation_leases WHERE operation_id=?').get(request.operationId);
    if (!lease || lease.owner_id !== this.ownerId || lease.expires_at <= Date.now() || lease.cancellation_requested) {
      reject('RECOVERY_REQUIRED', 'Operation ownership or publication lease is no longer valid');
    }
    if (!equalInventory(before, this.observe())) reject('EXTERNAL_CHANGE', 'Live project changed before publication');
    this.db.prepare("UPDATE operations SET status='publishing',after_inventory=?,after_levels=?,evidence=?,pid=NULL WHERE id=?")
      .run(marshal(after), marshal(levels), marshal(evidence), request.operationId);
    for (const name of changedResources(before, after)) {
      this.authorize(request.projectId, ...required);
      assertEditorIdle();
      fence?.();
      this.publisher(this.project.workspace, this.project.privateDirectory, candidateRoot, name, before[name], after[name]);
    }
    assertEditorIdle();
    if (!equalInventory(after, this.observe())) reject('RECOVERY_REQUIRED', 'Live inventory differs from verified candidate');
    fence?.();
    if (commitRegistry && !equalInventory(after, this.observe())) reject('RECOVERY_REQUIRED', 'Live inventory changed during registry publication fence');
    const result = this.prospectiveReceipt(request, state, evidence);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      commitRegistry?.(result);
      this.db.prepare('UPDATE state SET revision=?,inventory=?,levels=? WHERE project_id=?')
        .run(result.revision, marshal(after), marshal(levels), request.projectId);
      this.db.prepare("UPDATE operations SET status='committed',result=?,error=NULL WHERE id=?").run(marshal(result), request.operationId);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return result;
  }
  fail(id, before) {
    const row = this.db.prepare('SELECT status,request FROM operations WHERE id=?').get(id);
    if (row?.status === 'committed' || row?.status === 'reviewed') return;
    // Only an unchanged live inventory with no surviving editor may become terminal.
    try {
      assertEditorIdle();
      if (parse(row.request).proposal?.blender) assertBlenderIdle();
      if (row.status === 'staging' && equalInventory(before, this.observe())) {
        this.db.prepare("UPDATE operations SET status='failed',pid=NULL,error='Staged invocation failed; live resources unchanged' WHERE id=?").run(id);
        return;
      }
    } catch { /* leave the fence intact */ }
    this.db.prepare("UPDATE operations SET error='Local recovery required' WHERE id=?").run(id);
  }
  async rollback(raw) {
    const request = rollbackRequest.parse(raw);
    this.authorize(request.projectId, 'read', 'rollback');
    return this.locked(async () => {
      const replay = this.replay(request.operationId, request);
      if (replay) return replay;
      const state = this.ready();
      if (state.revision !== request.expectedRevision) reject('STALE_REVISION', 'Project revision changed');
      const target = this.db.prepare("SELECT * FROM operations WHERE checkpoint=? AND status='committed'").get(request.checkpointId);
      if (!target || target.expected + 1 !== state.revision || !equalInventory(parse(target.after_inventory), parse(state.inventory))) {
        reject('INVALID_CHECKPOINT', 'Only latest verified checkpoint may be restored');
      }
      const before = parse(state.inventory), after = parse(target.before_inventory), delta = changedResources(before, after);
      const restoredLevels = parse(target.before_levels);
      const mapFiles = new Set([...Object.keys(parse(state.levels)), ...Object.keys(restoredLevels)].map(levelFile));
      if (!delta.length || delta.some(name => !mapFiles.has(name))) reject('INVALID_CHECKPOINT', 'Only managed map packages may be rolled back; registered asset packages are immutable');
      const records = this.assetScope(request.projectId, Object.values(restoredLevels).filter(level => delta.includes(levelFile(level.levelId))));
      const directory = this.begin(request, state);
      try {
        const backup = join(directory, 'before'); mkdirSync(backup);
        copySnapshot(this.project.workspace, backup, Object.fromEntries(delta.filter(name => before[name]).map(name => [name, before[name]])));
        const candidate = join(directory, 'candidate'); mkdirSync(candidate);
        copySnapshot(join(this.directory(target.id), 'before'), candidate, Object.fromEntries(delta.filter(name => after[name]).map(name => [name, after[name]])));
        return this.grantFence(() => {
          const publish = () => this.publish(request, state, candidate, after, restoredLevels,
            { restoredCheckpointId: request.checkpointId, resources: delta.map(name => ({ name, before: before[name] ?? null, after: after[name] ?? null })) },
            ['read', 'rollback']);
          return records.length ? this.assetRegistry.fence(records, publish) : publish();
        });
      } catch { this.fail(request.operationId, before); reject('RECOVERY_REQUIRED', 'Rollback requires local reconciliation'); }
    });
  }
  async recover() {
    this.authorize(this.project.id, 'read', 'rollback');
    return this.locked(() => this.grantFence(() => {
      this.authorize(this.project.id, 'read', 'rollback');
      assertEditorIdle();
      const row = this.pending();
      if (!row) reject('NO_PENDING_OPERATION', 'No operation needs reconciliation');
      if (parse(row.request).proposal?.blender) assertBlenderIdle();
      const state = this.state(), before = parse(row.before_inventory), observed = this.observe();
      if (state.revision !== row.expected || !equalInventory(before, parse(state.inventory))) reject('RECOVERY_CONFLICT', 'Journal baseline changed');
      if (!equalInventory(before, observed)) {
        if (!row.after_inventory) reject('RECOVERY_CONFLICT', 'No verified candidate exists');
        const after = parse(row.after_inventory);
        for (const name of changedResources(before, observed)) {
          if (after[name] !== observed[name] || before[name] === after[name]) reject('RECOVERY_CONFLICT', 'Unknown resource change');
        }
        const backup = join(this.directory(row.id), 'before');
        for (const name of changedResources(before, observed)) {
          if (before[name] && fileDigest(confined(backup, join(backup, name), true)) !== before[name]) {
            reject('RECOVERY_CONFLICT', 'Checkpoint backup differs from recorded digest');
          }
        }
        for (const name of changedResources(before, observed)) {
          this.authorize(this.project.id, 'read', 'rollback');
          publishResource(this.project.workspace, this.project.privateDirectory, backup, name, observed[name], before[name]);
        }
      }
      if (!equalInventory(before, this.observe())) reject('RECOVERY_CONFLICT', 'Restored inventory differs from baseline');
      this.db.prepare("UPDATE operations SET status='failed',pid=NULL,error='Locally reconciled to prior inventory' WHERE id=?").run(row.id);
      return { operationId: row.id, revision: state.revision, restored: true };
    }));
  }
}
