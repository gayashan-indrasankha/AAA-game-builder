import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { runEditor } from '../../bridges/unreal/editor.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const FIXTURE_ROOT = join(ROOT, '.phase0-local');
export const PROJECT_FILE = 'AAABuilderBridgePhase0.uproject';
export const ASSET = 'Content/AAABuilder/BridgeMaterial.uasset';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CAPABILITIES = ['inspect', 'set_two_sided', 'rollback'];

export function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

// Resolve each existing ancestor, rejecting symlinks/junctions and noncanonical paths.
export function confined(root, path, requireFile = false) {
  root = resolve(root);
  path = resolve(path);
  const rel = relative(root, path);
  if (!rel || rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(rel)) {
    throw new Error('Path outside authorized fixture');
  }
  if (realpathSync(root).toLowerCase() !== root.toLowerCase()) throw new Error('Noncanonical fixture root');
  let current = root;
  for (const part of rel.split(/[\\/]/)) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink() || realpathSync(current).toLowerCase() !== current.toLowerCase()) {
        throw new Error('Links are not authorized');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (requireFile && (!existsSync(path) || !statSync(path).isFile())) throw new Error('Required fixture file missing');
  return path;
}

function exactKeys(object, keys) {
  return object && typeof object === 'object' && Object.keys(object).sort().join(',') === keys.sort().join(',');
}

export function loadProject(grantFile) {
  grantFile = confined(FIXTURE_ROOT, grantFile, true);
  const privateDirectory = dirname(grantFile);
  const directory = dirname(privateDirectory);
  const grant = JSON.parse(readFileSync(grantFile, 'utf8'));
  if (!exactKeys(grant, ['projectId', 'projectHash', 'unrealRoot', 'capabilities'])
      || !UUID.test(grant.projectId) || typeof grant.unrealRoot !== 'string'
      || !isAbsolute(grant.unrealRoot) || !Array.isArray(grant.capabilities)
      || grant.capabilities.some(capability => !CAPABILITIES.includes(capability))
      || !grant.capabilities.includes('inspect') || grantFile !== join(FIXTURE_ROOT, `bridge-${grant.projectId}`, '.aaa', 'grant.json')) {
    throw new Error('Invalid local fixture authorization');
  }
  const projectFile = confined(directory, join(directory, PROJECT_FILE), true);
  if (digest(projectFile) !== grant.projectHash) throw new Error('Authorized project descriptor changed');
  const engine = JSON.parse(readFileSync(join(grant.unrealRoot, 'Engine/Build/Build.version'), 'utf8'));
  if (engine.MajorVersion !== 5 || engine.MinorVersion !== 9 || engine.PatchVersion !== 0 || engine.Changelist !== 61469031) {
    throw new Error('Unverified Unreal engine build');
  }
  const editor = realpathSync(join(grant.unrealRoot, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'));
  const asset = confined(directory, join(directory, ASSET));
  confined(directory, join(privateDirectory, 'invocations'));
  return { id: grant.projectId, directory, privateDirectory, projectFile, editor, asset,
    grantFile, projectHash: grant.projectHash, capabilities: grant.capabilities };
}

export class BridgeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const reject = (code, message) => { throw new BridgeError(code, message); };

export class Phase0Project {
  constructor(grantFile, { editor = runEditor, readOnly = false } = {}) {
    this.project = loadProject(grantFile);
    this.editor = editor;
    this.readOnly = readOnly;
    this.db = new DatabaseSync(confined(this.project.directory, join(this.project.privateDirectory, 'state.sqlite')));
    this.db.exec(`PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS state (singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL,
        two_sided INTEGER NOT NULL, hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, kind TEXT NOT NULL, expected INTEGER NOT NULL,
        target INTEGER NOT NULL, source_checkpoint TEXT, checkpoint TEXT UNIQUE NOT NULL, before_value INTEGER NOT NULL,
        before_hash TEXT NOT NULL, status TEXT NOT NULL, result TEXT, error TEXT);`);
    this.lockDb = new DatabaseSync(confined(this.project.directory, join(this.project.privateDirectory, 'lock.sqlite')));
    this.lockDb.exec('PRAGMA busy_timeout=1000');
  }

  close() { this.db.close(); this.lockDb.close(); }

  locked(callback) {
    try { this.lockDb.exec('BEGIN IMMEDIATE'); }
    catch { reject('BUSY', 'Another operation owns the fixture'); }
    try {
      const current = loadProject(this.project.grantFile);
      if (current.editor !== this.project.editor || current.projectHash !== this.project.projectHash
          || JSON.stringify(current.capabilities) !== JSON.stringify(this.project.capabilities)) {
        reject('GRANT_CHANGED', 'Restart with the current local grant');
      }
      return callback();
    } finally { this.lockDb.exec('ROLLBACK'); }
  }

  authorize(projectId, capability) {
    if (projectId !== this.project.id || !this.project.capabilities.includes(capability)
        || (this.readOnly && capability !== 'inspect')) reject('UNAUTHORIZED', 'Local grant does not authorize operation');
  }

  current() {
    const state = this.db.prepare('SELECT * FROM state WHERE singleton=1').get();
    if (!state) reject('NOT_INITIALIZED', 'Initialize the disposable fixture locally');
    return state;
  }

  pending() { return this.db.prepare("SELECT * FROM operations WHERE status='pending'").get(); }

  assetHash() {
    // This Phase 0 mutation supports a single material package with no sidecars.
    for (const suffix of ['.uexp', '.ubulk', '.uptnl']) {
      const sidecar = confined(this.project.directory, this.project.asset.replace(/\.uasset$/, suffix));
      if (existsSync(sidecar)) reject('UNSUPPORTED_PACKAGE', 'Fixture material has an unexpected sidecar');
    }
    return digest(confined(this.project.directory, this.project.asset, true));
  }

  ensureReady(state) {
    if (this.pending()) reject('RECOVERY_REQUIRED', 'A prior operation requires local reconciliation');
    if (this.assetHash() !== state.hash) reject('EXTERNAL_CHANGE', 'Fixture asset changed beyond the bridge revision');
  }

  initialize() {
    return this.locked(() => {
      if (this.db.prepare('SELECT * FROM state').get() || existsSync(this.project.asset)) {
        reject('ALREADY_INITIALIZED', 'Fixture initialization is one-time');
      }
      // Local fixture creation only; this is never registered as an MCP tool.
      const result = this.editor(this.project, randomUUID(), 'initialize');
      if (result.twoSided !== false) reject('INVALID_INITIAL_STATE', 'Unexpected initial material');
      this.db.prepare('INSERT INTO state VALUES (1,0,0,?)').run(this.assetHash());
      return { projectId: this.project.id, revision: 0, twoSided: false, engineVersion: result.engineVersion };
    });
  }

  inspect(projectId) {
    this.authorize(projectId, 'inspect');
    return this.locked(() => {
      const state = this.current();
      this.ensureReady(state);
      const result = this.editor(this.project, randomUUID(), 'inspect');
      if (result.twoSided !== Boolean(state.two_sided) || this.assetHash() !== state.hash) {
        reject('EXTERNAL_CHANGE', 'Editor inspection differs from saved state');
      }
      return { projectId, revision: state.revision, ...result, capabilities: this.readOnly ? ['inspect'] : this.project.capabilities };
    });
  }

  set(projectId, operationId, expectedRevision, twoSided) {
    this.authorize(projectId, 'set_two_sided');
    if (typeof twoSided !== 'boolean') reject('INVALID_ARGUMENT', 'Expected boolean material property');
    return this.mutate(projectId, operationId, expectedRevision, 'set_two_sided', twoSided, null);
  }

  rollback(projectId, operationId, expectedRevision, checkpointId) {
    this.authorize(projectId, 'rollback');
    if (!UUID.test(checkpointId)) reject('INVALID_ARGUMENT', 'Invalid checkpoint ID');
    return this.mutate(projectId, operationId, expectedRevision, 'rollback', null, checkpointId);
  }

  mutate(projectId, operationId, expected, kind, target, sourceCheckpoint) {
    if (!UUID.test(operationId) || !Number.isSafeInteger(expected) || expected < 0) {
      reject('INVALID_ARGUMENT', 'Invalid operation ID or revision');
    }
    return this.locked(() => {
      const existing = this.db.prepare('SELECT * FROM operations WHERE id=?').get(operationId);
      if (existing) {
        if (existing.kind !== kind || existing.expected !== expected || existing.source_checkpoint !== sourceCheckpoint
          || (kind === 'set_two_sided' && Boolean(existing.target) !== target)) reject('ID_CONFLICT', 'Operation ID already used');
        if (existing.status === 'failed') reject('OPERATION_FAILED', 'Operation failed without changing the fixture; use a new operation ID');
        if (existing.status !== 'committed') reject('RECOVERY_REQUIRED', 'Operation did not commit');
        return { ...JSON.parse(existing.result), replayed: true };
      }
      const state = this.current();
      this.ensureReady(state);
      if (state.revision !== expected) reject('STALE_REVISION', 'Expected revision does not match current revision');
      if (kind === 'rollback') {
        const checkpoint = this.db.prepare("SELECT * FROM operations WHERE checkpoint=? AND status='committed'").get(sourceCheckpoint);
        if (!checkpoint || checkpoint.expected + 1 !== state.revision) reject('INVALID_CHECKPOINT', 'Only latest committed checkpoint can be restored');
        target = Boolean(checkpoint.before_value);
      }
      if (target === Boolean(state.two_sided)) reject('NO_CHANGE', 'Material already has the requested value');
      const checkpoint = randomUUID();
      this.db.prepare(`INSERT INTO operations (id,kind,expected,target,source_checkpoint,checkpoint,before_value,before_hash,status)
        VALUES (?,?,?,?,?,?,?,?,'pending')`).run(operationId, kind, expected, Number(target), sourceCheckpoint,
        checkpoint, state.two_sided, state.hash);
      try {
        const result = this.editor(this.project, operationId, 'set_two_sided', target);
        if (result.twoSided !== target) throw new Error('Editor returned unexpected material value');
        return this.commit(projectId, this.pending(), this.assetHash(), result.engineVersion);
      } catch {
        this.db.prepare('UPDATE operations SET error=? WHERE id=?').run('Editor outcome uncertain', operationId);
        reject('RECOVERY_REQUIRED', 'Editor outcome uncertain; local reconciliation required');
      }
    });
  }

  commit(projectId, operation, hash, engineVersion) {
    const result = { projectId, operationId: operation.id, checkpointId: operation.checkpoint,
      revision: operation.expected + 1, twoSided: Boolean(operation.target), engineVersion, replayed: false };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE state SET revision=?,two_sided=?,hash=? WHERE singleton=1').run(result.revision, operation.target, hash);
      this.db.prepare("UPDATE operations SET status='committed',result=?,error=NULL WHERE id=?").run(JSON.stringify(result), operation.id);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return result;
  }

  // Local operator entry point, not exposed through MCP. Caller must verify no
  // prior editor process is still working on this fixture before reconciliation.
  recover() {
    return this.locked(() => {
      const operation = this.pending();
      if (!operation) reject('NO_PENDING_OPERATION', 'Nothing to reconcile');
      const state = this.current();
      if (state.revision !== operation.expected || state.hash !== operation.before_hash) {
        reject('RECOVERY_CONFLICT', 'Journal checkpoint differs from current state');
      }
      const observedHash = this.assetHash();
      const result = this.editor(this.project, randomUUID(), 'inspect');
      const hash = this.assetHash();
      if (observedHash !== hash) reject('RECOVERY_CONFLICT', 'Package changed during recovery inspection');
      if (result.twoSided === Boolean(operation.target) && hash !== operation.before_hash) {
        return { ...this.commit(this.project.id, operation, hash, result.engineVersion), recovered: true };
      }
      if (result.twoSided === Boolean(operation.before_value) && hash === operation.before_hash) {
        this.db.prepare("UPDATE operations SET status='failed',error='Editor left checkpoint unchanged' WHERE id=?").run(operation.id);
        return { operationId: operation.id, revision: state.revision, recovered: true, failed: true };
      }
      reject('RECOVERY_CONFLICT', 'Editor state is neither the saved checkpoint nor verified target');
    });
  }
}
