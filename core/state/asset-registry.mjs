import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, lstatSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { BridgeError } from './phase0-project.mjs';
import { confined } from './confined-path.mjs';
import { equalInventory, inventory, fileDigest } from './unreal-inventory.mjs';
import { registerAssetRequest, registeredAssetId, meshReport, bindingForAsset } from '../schemas/asset-registry.mjs';

const reject = (code, message) => { throw new BridgeError(code, message); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const parse = JSON.parse;
const serialize = JSON.stringify;
const schema = `CREATE TABLE IF NOT EXISTS registered_assets (
  asset_id TEXT PRIMARY KEY, package TEXT UNIQUE NOT NULL, version INTEGER NOT NULL,
  request TEXT NOT NULL, record TEXT NOT NULL, digest TEXT NOT NULL
)`;

// Existing project-local static mesh packages are immutable resources here.
// Physical package files are confined and fingerprinted; script package names
// are fixed engine-module references rather than file-backed assets.
function dependencyFile(project, name) {
  const root = join(project.workspace, 'Content');
  const prefix = '/Game/';
  if (!name.startsWith(prefix)) reject('UNSUPPORTED_PACKAGE', 'Dependency has no supported package mount');
  const relative = name.slice(prefix.length) + '.uasset';
  const file = confined(root, join(root, relative), true);
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.nlink !== 1 || metadata.size > 512 * 1024 ** 2) {
    reject('UNSUPPORTED_PACKAGE', 'Unsupported linked or oversized asset package');
  }
  const stem = basename(file, '.uasset').toLowerCase();
  if (readdirSync(dirname(file)).some(entry => entry.toLowerCase().startsWith(stem + '.') && entry.toLowerCase() !== stem + '.uasset')) {
    reject('UNSUPPORTED_PACKAGE', 'Asset package sidecars are not supported');
  }
  return { name, mount: 'project', file: relative, size: metadata.size, digest: fileDigest(file) };
}

export class AssetRegistry {
  constructor(unreal, memory) {
    if (!memory || memory.grant.workspace !== unreal.project.workspace) reject('UNAUTHORIZED', 'Asset registration requires the same-root Bible grant');
    this.unreal = unreal;
    this.memory = memory;
    this.db = unreal.db;
  }
  available() { return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='registered_assets'").get()); }

  authorize(projectId, ...permissions) {
    this.memory.authorize(this.memory.grant.projectId);
    this.unreal.authorize(projectId, ...permissions);
  }

  canon(assetId) {
    const row = this.memory.current();
    const asset = parse(row.bible).assets.find(item => item.id === assetId);
    if (!asset || asset.provenance.status === 'planned') reject('ASSET_NOT_APPROVED', 'Asset requires approved Bible provenance');
    return { revision: row.revision, asset };
  }

  row(assetId) {
    registeredAssetId.parse(assetId);
    if (!this.available()) return null;
    const row = this.db.prepare('SELECT * FROM registered_assets WHERE asset_id=?').get(assetId);
    if (!row) return null;
    if (digest(parse(row.record)) !== row.digest) reject('ASSET_INTEGRITY', 'Registry record fingerprint changed');
    return row;
  }
  verifyRecord(record) {
    if (record.projectId !== this.unreal.project.id || record.memoryProjectId !== this.memory.grant.projectId) {
      reject('UNAUTHORIZED', 'Registry belongs to another project identity');
    }
    const { asset } = this.canon(record.assetId);
    if (serialize(asset) !== serialize(record.canon)) reject('STALE_ASSET', 'Approved asset provenance or identity changed');
    for (const entry of record.dependencies) {
      if (entry.class === 'EngineScriptModule') continue;
      const current = dependencyFile(this.unreal.project, entry.package);
      if (serialize(current) !== serialize(entry.resource)) reject('ASSET_INTEGRITY', 'Registered asset dependency changed');
    }
    return record;
  }
  read(projectId, assetId, version = 1) {
    this.authorize(projectId, 'read');
    const row = this.row(assetId);
    if (!row || row.version !== version) reject('STALE_ASSET', 'Registered asset version unavailable');
    const record = this.verifyRecord(parse(row.record));
    return { ...record, recordDigest: row.digest, validation: 'verified' };
  }
  list(projectId) {
    this.authorize(projectId, 'read');
    return parse(this.memory.current().bible).assets.map(asset => {
      const row = this.row(asset.id);
      if (!row) return { assetId: asset.id, name: asset.name, validation: 'unregistered', provenance: asset.provenance.status };
      try {
        const record = this.read(projectId, asset.id, row.version);
        return { assetId: asset.id, name: asset.name, version: row.version, package: record.package, validation: 'verified' };
      } catch {
        return { assetId: asset.id, name: asset.name, version: row.version, package: row.package, validation: 'invalidated' };
      }
    });
  }
  resolveActors(projectId, levels, changes = []) {
    const refs = [...levels.flatMap(level => level.actors.filter(actor => actor.assetId)),
      ...changes.filter(change => change.kind === 'place_static_mesh')];
    const found = new Map();
    for (const ref of refs) {
      const key = ref.assetId + ':' + ref.assetVersion;
      if (!found.has(key)) found.set(key, this.read(projectId, ref.assetId, ref.assetVersion));
    }
    return [...found.values()].sort((a, b) => a.assetId.localeCompare(b.assetId));
  }
  verifyBindings(projectId, bindings) {
    return bindings.map(binding => {
      const record = this.read(projectId, binding.assetId, binding.version);
      if (serialize(bindingForAsset(record)) !== serialize(binding)) reject('STALE_ASSET', 'Approved registry or dependency binding differs');
      return record;
    });
  }
  verifyScope(records, bindings) {
    const ordered = [...bindings].sort((a, b) => a.assetId.localeCompare(b.assetId));
    if (serialize(records.map(bindingForAsset)) !== serialize(ordered)) {
      reject('ASSET_SCOPE_CHANGED', 'Approved asset bindings must match every asset in the affected levels');
    }
  }
  async inspectProduction(projectId, bindings, { signal, accept, expectedRevision, beforeStart, operationId }) {
    this.authorize(projectId, 'read', 'execute');
    return this.unreal.locked(async () => {
      beforeStart();
      const state = this.unreal.ready(), baseline = parse(state.inventory);
      if (state.revision !== expectedRevision) reject('STALE_REVISION', 'Project revision changed');
      const records = this.verifyBindings(projectId, bindings);
      const directory = this.unreal.directory(operationId);
      mkdirSync(directory);
      const staging = await this.unreal.stage(state, directory);
      const report = await this.unreal.invoke(staging, directory, 'inspect-assets', { operation_id: operationId,
        action: 'inspect_assets', changes: [], level_ids: [], asset_packages: records.map(record => record.package) }, signal);
      if (serialize(report.meshReports?.map(item => meshReport.parse(item))) !== serialize(records.map(record => record.mesh))) {
        reject('ASSET_VALIDATION', 'Reopened registered asset reports differ from approved registry records');
      }
      if (!equalInventory(inventory(staging, this.unreal.project.descriptor), baseline)) reject('EXTERNAL_CHANGE', 'Staged inventory changed');
      return this.unreal.grantFence(() => {
        signal?.throwIfAborted();
        this.authorize(projectId, 'read', 'execute');
        this.verifyBindings(projectId, bindings);
        if (!equalInventory(this.unreal.observe(), baseline)) reject('EXTERNAL_CHANGE', 'Live inventory changed during inspection');
        return accept({ projectId, operationId, revision: state.revision, engineVersion: report.engine_version,
          registeredAssets: bindings, meshReports: report.meshReports }, baseline);
      });
    });
  }
  fence(records, callback) {
    if (this.memory.readOnly) reject('UNAUTHORIZED', 'Asset publication requires a writable same-root memory binding');
    return this.memory.transaction(() => {
      for (const record of records) {
        const current = this.read(this.unreal.project.id, record.assetId, record.version);
        if (current.recordDigest !== record.recordDigest) reject('STALE_ASSET', 'Registered asset changed before publication');
      }
      return callback();
    });
  }

  // Local owner entry point only. Existing packages are inspected on a staged
  // copy. No live package bytes are created, imported, changed or removed.
  async register(raw) {
    const request = registerAssetRequest.parse(raw), projectId = this.unreal.project.id;
    if (this.unreal.project.schemaVersion < 3) reject('ASSET_UPGRADE_REQUIRED', 'Local owner must enable the asset coordination grant');
    if (this.memory.readOnly) reject('UNAUTHORIZED', 'Local writable owner session required');
    this.authorize(projectId, 'read', 'execute', 'write');
    return this.unreal.locked(async () => {
      const existing = this.row(request.assetId);
      if (existing) {
        if (existing.request !== serialize(request)) reject('ASSET_CONFLICT', 'Stable asset identity already registered');
        return { ...this.read(projectId, request.assetId, existing.version), replayed: true };
      }
      const state = this.unreal.ready(), approved = this.canon(request.assetId);
      if (state.revision !== request.expectedEditorRevision || approved.revision !== request.expectedBibleRevision) {
        reject('STALE_ASSET', 'Review against current approved Bible and editor revision');
      }
      if (this.available() && this.db.prepare('SELECT 1 FROM registered_assets WHERE package=?').get(request.package)) {
        reject('ASSET_CONFLICT', 'Package already belongs to a registered asset');
      }
      // Confine and validate the exact project-local source before loading it.
      const source = dependencyFile(this.unreal.project, request.package);
      if (parse(state.inventory)['Content/' + source.file] !== source.digest) reject('ASSET_INTEGRITY', 'Package missing from registered project baseline');
      const operationId = randomUUID(), directory = this.unreal.directory(operationId);
      mkdirSync(directory);
      const staging = await this.unreal.stage(state, directory);
      const report = await this.unreal.invoke(staging, directory, 'inspect-asset', { operation_id: operationId,
        action: 'inspect_assets', changes: [], level_ids: [], asset_packages: [request.package] });
      if (report.meshReports?.length !== 1) reject('ASSET_VALIDATION', 'Expected one static mesh inspection result');
      const mesh = meshReport.parse(report.meshReports[0]);
      if (mesh.package !== request.package || mesh.object !== request.package + '.' + basename(request.package)) {
        reject('ASSET_VALIDATION', 'Inspected package identity differs from requested asset');
      }
      const dependencies = mesh.dependencies.map(dep => ({ ...dep, resource: dep.class === 'EngineScriptModule'
        ? null : dependencyFile(this.unreal.project, dep.package) }));
      if (!dependencies.some(dep => dep.package === request.package && dep.class === 'StaticMesh')
        || dependencies.some(dep => !['StaticMesh', 'Material', 'EngineScriptModule'].includes(dep.class))
        || mesh.materials.some(material => !dependencies.some(dep => dep.package === material.split('.')[0] && dep.class === 'Material'))) {
        reject('ASSET_VALIDATION', 'Incomplete or unsupported material dependency graph');
      }
      for (const item of dependencies) if (item.resource?.mount === 'project' &&
        parse(state.inventory)['Content/' + item.resource.file] !== item.resource.digest) {
        reject('ASSET_INTEGRITY', 'Dependency differs from staged project baseline');
      }
      if (!equalInventory(inventory(staging, this.unreal.project.descriptor), parse(state.inventory))
          || !equalInventory(this.unreal.observe(), parse(state.inventory))) reject('EXTERNAL_CHANGE', 'Inventory changed during asset inspection');
      const record = { schemaVersion: 1, projectId, memoryProjectId: this.memory.grant.projectId, assetId: request.assetId,
        version: 1, package: request.package, type: 'static_mesh', canon: approved.asset, bibleRevision: approved.revision,
        editorRevision: state.revision, ownerApprovedAt: new Date().toISOString(), operationId,
        source: { kind: 'existing_project_package', ...source }, settings: { units: 'centimeters', orientation: 'Unreal asset axes',
          engineVersion: report.engine_version }, mesh, dependencies };
      return this.unreal.grantFence(() => this.memory.transaction(() => {
        this.authorize(projectId, 'read', 'execute', 'write');
        if (this.memory.current().revision !== approved.revision || !equalInventory(this.unreal.observe(), parse(state.inventory))) {
          reject('STALE_ASSET', 'Approval or project inventory changed before registration');
        }
        this.verifyRecord(record);
        const fingerprint = digest(record);
        this.db.exec('BEGIN IMMEDIATE');
        try {
          this.db.exec(schema);
          this.db.prepare('INSERT INTO registered_assets VALUES (?,?,?,?,?,?)')
            .run(request.assetId, request.package, 1, serialize(request), serialize(record), fingerprint);
          this.db.exec('COMMIT');
        } catch (error) { this.db.exec('ROLLBACK'); throw error; }
        return { ...record, recordDigest: fingerprint, validation: 'verified', replayed: false };
      }));
    });
  }
}
