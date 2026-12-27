import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, lstatSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { BridgeError } from './phase0-project.mjs';
import { confined } from './confined-path.mjs';
import { changedResources, equalInventory, inventory, fileDigest } from './unreal-inventory.mjs';
import { registerAssetRequest, registeredAssetId, meshReport, bindingForAsset, assetVersion, assetVersionProposal,
  assetVersionDecision, assetVersionActivation, compareAssetVersions } from '../schemas/asset-registry.mjs';
import { verifyObjSnapshot } from './obj-source.mjs';
import { verifyBlenderEvidence } from '../../bridges/blender/geometry.mjs';
import { schemaVersion } from './production-journal.mjs';

const reject = (code, message) => { throw new BridgeError(code, message); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const parse = JSON.parse;
const serialize = JSON.stringify;
const schema = `CREATE TABLE IF NOT EXISTS registered_assets (
  asset_id TEXT PRIMARY KEY, package TEXT UNIQUE NOT NULL, version INTEGER NOT NULL,
  request TEXT NOT NULL, record TEXT NOT NULL, digest TEXT NOT NULL
)`;
const versionSchema = `
  CREATE TABLE IF NOT EXISTS asset_version_proposals (
    id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, version INTEGER NOT NULL, request TEXT NOT NULL,
    candidate TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL, decided_at TEXT);
  CREATE TABLE IF NOT EXISTS asset_versions (
    asset_id TEXT NOT NULL, version INTEGER NOT NULL, package TEXT NOT NULL COLLATE NOCASE UNIQUE,
    proposal_id TEXT NOT NULL UNIQUE, record TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(asset_id,version));
  CREATE TABLE IF NOT EXISTS asset_activations (
    asset_id TEXT NOT NULL, version INTEGER NOT NULL, request TEXT NOT NULL, activated_at TEXT NOT NULL,
    PRIMARY KEY(asset_id,version));`;

// Existing project-local static mesh packages are immutable resources here.
// Physical package files are confined and fingerprinted; script package names
// are fixed engine-module references rather than file-backed assets.
export function dependencyFile(project, name) {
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
    const memorySchema = memory.db.prepare("SELECT 1 FROM sqlite_master WHERE name='production_meta'").get() ? schemaVersion(memory.db) : null;
    if ((unreal.project.schemaVersion >= 6 || memorySchema >= 6) && unreal.project.schemaVersion !== memorySchema) reject('ASSET_UPGRADE_REQUIRED', 'Complete explicit coordination migration of both journals');
    if (this.versionsAvailable() && unreal.project.schemaVersion < 4) reject('ASSET_UPGRADE_REQUIRED', 'Versioned registry requires its upgraded grant');
  }
  available() { return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='registered_assets'").get()); }
  versionsAvailable() { return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='asset_versions'").get()); }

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

  activeVersion(assetId) {
    registeredAssetId.parse(assetId);
    return this.versionsAvailable() ? this.db.prepare('SELECT MAX(version) AS version FROM asset_activations WHERE asset_id=?').get(assetId).version ?? 1 : 1;
  }
  nextVersion(assetId) {
    const latest = this.versionsAvailable() ? this.db.prepare('SELECT MAX(version) AS version FROM asset_versions WHERE asset_id=?').get(assetId).version : null;
    return assetVersion.parse((latest ?? 1) + 1);
  }
  row(assetId, version = 1) {
    registeredAssetId.parse(assetId);
    assetVersion.parse(version);
    if (!this.available()) return null;
    const row = version === 1 ? this.db.prepare('SELECT * FROM registered_assets WHERE asset_id=?').get(assetId)
      : this.versionsAvailable() ? this.db.prepare('SELECT * FROM asset_versions WHERE asset_id=? AND version=?').get(assetId, version) : null;
    if (!row) return null;
    const record = parse(row.record);
    if (digest(record) !== row.digest || record.assetId !== assetId || record.version !== version || row.package !== record.package) {
      reject('ASSET_INTEGRITY', 'Registry record identity or fingerprint changed');
    }
    const imported = record.source?.kind === 'local_obj';
    if (imported && this.unreal.project.schemaVersion < 5) reject('ASSET_UPGRADE_REQUIRED', 'Imported registry requires its upgraded grant');
    if (record.blender && (this.unreal.project.schemaVersion < 6 || !this.unreal.project.blender)) reject('ASSET_UPGRADE_REQUIRED', 'Generated registry requires its upgraded grant');
    if (version > 1 || imported) {
      const { ownerApprovedAt, proposalDigest, publicationOperationId, publishedEditorRevision, ...candidate } = record;
      const proposalId = version === 1 ? candidate.lineage?.proposalId : row.proposal_id;
      const review = this.db.prepare('SELECT * FROM asset_version_proposals WHERE id=?').get(proposalId);
      if (candidate.lineage?.parentVersion >= version || candidate.lineage?.proposalId !== proposalId
        || review?.status !== 'approved' || proposalDigest !== review.digest || ownerApprovedAt !== review.decided_at
        || serialize(candidate) !== review.candidate || digest({ request: parse(review.request), candidate }) !== proposalDigest
        || (version === 1 ? candidate.lineage.parentVersion !== 0 || candidate.lineage.parentRecordDigest !== null
          : this.row(assetId, candidate.lineage.parentVersion)?.digest !== candidate.lineage.parentRecordDigest)) {
        reject('ASSET_INTEGRITY', 'Version approval or parent lineage changed');
      }
      if (imported) {
        if (serialize(parse(review.request).blender) !== serialize(record.blender?.generation)) reject('ASSET_INTEGRITY', 'Generated asset contract differs from reviewed specification');
        const operation = this.db.prepare('SELECT * FROM operations WHERE id=?').get(publicationOperationId);
        const receipt = operation?.result && parse(operation.result);
        const target = 'Content/' + record.package.slice(6) + '.uasset';
        const physical = record.dependencies.find(dep => dep.package === record.package && dep.class === 'StaticMesh')?.resource;
        const before = operation?.before_inventory && parse(operation.before_inventory), after = operation?.after_inventory && parse(operation.after_inventory);
        const publication = operation?.request && parse(operation.request);
        if (operation?.status !== 'committed' || operation.expected !== record.editorRevision || operation.before_levels !== operation.after_levels
          || publishedEditorRevision !== record.editorRevision + 1 || receipt?.revision !== publishedEditorRevision
          || serialize(publication) !== serialize({ kind: 'obj_import_publish', projectId: record.projectId, operationId: publicationOperationId,
            proposalId, proposalDigest, expectedRevision: record.editorRevision })
          || receipt?.projectId !== record.projectId || receipt.operationId !== publicationOperationId || receipt.checkpointId !== operation.checkpoint
          || !physical || !before || !after || before[target] !== undefined || after[target] !== physical.digest
          || serialize(changedResources(before, after)) !== serialize([target])
          || serialize(receipt.resources) !== serialize([{ name: target, before: null, after: physical.digest }])
          || serialize(receipt.assetImport) !== serialize({ proposalId, proposalDigest, assetId, version, recordDigest: row.digest,
            sourceDigest: record.source.digest, mesh: record.mesh, geometry: record.importGeometry })
          || (version === 1 && row.request !== review.request)) {
          reject('ASSET_INTEGRITY', 'Imported asset publication receipt changed');
        }
      }
    }
    return row;
  }
  packageRegistered(packageName) {
    return (this.available() && this.db.prepare('SELECT 1 FROM registered_assets WHERE package=? COLLATE NOCASE').get(packageName))
      || (this.versionsAvailable() && this.db.prepare('SELECT 1 FROM asset_versions WHERE package=? COLLATE NOCASE').get(packageName));
  }
  verifyRecord(record) {
    if (record.projectId !== this.unreal.project.id || record.memoryProjectId !== this.memory.grant.projectId) {
      reject('UNAUTHORIZED', 'Registry belongs to another project identity');
    }
    const { asset } = this.canon(record.assetId);
    if (serialize(asset) !== serialize(record.canon)) reject('STALE_ASSET', 'Approved asset provenance or identity changed');
    if (record.source?.kind === 'local_obj') {
      const source = verifyObjSnapshot(this.unreal.project.workspace, record.operationId, record.source);
      if (record.blender && !source.equals(verifyBlenderEvidence(this.unreal.project.workspace, record.operationId, record.blender.generation, record.blender))) {
        reject('BLENDER_INTEGRITY', 'Generated asset source snapshot differs from Blender evidence');
      }
    }
    for (const entry of record.dependencies) {
      if (entry.class === 'EngineScriptModule') continue;
      const current = dependencyFile(this.unreal.project, entry.package);
      if (serialize(current) !== serialize(entry.resource)) reject('ASSET_INTEGRITY', 'Registered asset dependency changed');
    }
    return record;
  }
  read(projectId, assetId, version) {
    this.authorize(projectId, 'read');
    version ??= this.activeVersion(assetId);
    if (version > 1 && this.versionsAvailable()) this.requireVersioning();
    const row = this.row(assetId, version);
    if (!row) reject('STALE_ASSET', 'Registered asset version unavailable');
    const record = this.verifyRecord(parse(row.record));
    return { ...record, recordDigest: row.digest, validation: 'verified' };
  }
  list(projectId) {
    this.authorize(projectId, 'read');
    return parse(this.memory.current().bible).assets.map(asset => {
      const row = this.row(asset.id, this.activeVersion(asset.id));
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
      ...changes.filter(change => ['place_static_mesh', 'upgrade_static_mesh'].includes(change.kind))];
    const found = new Map();
    for (const ref of refs) {
      const key = ref.assetId + ':' + ref.assetVersion;
      if (!found.has(key)) found.set(key, this.read(projectId, ref.assetId, ref.assetVersion));
    }
    return [...found.values()].sort(compareAssetVersions);
  }
  verifyPlacementVersions(changes = []) {
    for (const change of changes) if (['place_static_mesh', 'upgrade_static_mesh'].includes(change.kind) && this.activeVersion(change.assetId) !== change.assetVersion) {
      if (!this.row(change.assetId, change.assetVersion)) reject('STALE_ASSET', 'Registered asset version unavailable');
      reject('STALE_ASSET_VERSION', 'New placement requires the currently activated asset version');
    }
  }
  verifyBindings(projectId, bindings) {
    return bindings.map(binding => {
      const record = this.read(projectId, binding.assetId, binding.version);
      if (serialize(bindingForAsset(record)) !== serialize(binding)) reject('STALE_ASSET', 'Approved registry or dependency binding differs');
      return record;
    });
  }
  verifyScope(records, bindings) {
    const ordered = [...bindings].sort(compareAssetVersions);
    if (serialize(records.map(bindingForAsset)) !== serialize(ordered)) {
      reject('ASSET_SCOPE_CHANGED', 'Approved asset bindings must match every asset in the affected levels');
    }
  }
  async inspectProduction(projectId, bindings, { signal, accept, expectedRevision, beforeStart, operationId, quality = false }) {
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
        action: quality ? 'inspect_quality_assets' : 'inspect_assets', changes: [], level_ids: [], asset_packages: records.map(record => record.package) }, signal);
      const comparable = item => {
        const report = meshReport.parse(item);
        if (!quality) return report;
        const { triangles, ...mesh } = report;
        if (triangles === undefined) reject('ASSET_VALIDATION', 'Quality inspection requires actual triangle measurement');
        return mesh;
      };
      const expected = records.map(record => {
        const { triangles, ...mesh } = record.mesh;
        return quality ? mesh : record.mesh;
      });
      if (serialize(report.meshReports?.map(comparable)) !== serialize(expected)) {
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

  // The owner reviews an already present package in the exact registered
  // baseline. The staged commandlet loads only the supported static mesh path.
  async inspectPackage(request, state, approved, version, lineage = null) {
    const source = dependencyFile(this.unreal.project, request.package);
    const baseline = parse(state.inventory);
    if (baseline['Content/' + source.file] !== source.digest) reject('ASSET_INTEGRITY', 'Package missing from registered project baseline');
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
    for (const item of dependencies) if (item.resource?.mount === 'project' && baseline['Content/' + item.resource.file] !== item.resource.digest) {
      reject('ASSET_INTEGRITY', 'Dependency differs from staged project baseline');
    }
    if (!equalInventory(inventory(staging, this.unreal.project.descriptor), baseline)
        || !equalInventory(this.unreal.observe(), baseline)) reject('EXTERNAL_CHANGE', 'Inventory changed during asset inspection');
    return { schemaVersion: lineage ? 2 : 1, projectId: this.unreal.project.id, memoryProjectId: this.memory.grant.projectId,
      assetId: request.assetId, version, package: request.package, type: 'static_mesh', canon: approved.asset,
      bibleRevision: approved.revision, editorRevision: state.revision,
      ...(lineage ? { lineage, proposedAt: new Date().toISOString() } : { ownerApprovedAt: new Date().toISOString() }), operationId,
      source: { kind: 'existing_project_package', ...source }, settings: { units: 'centimeters', orientation: 'Unreal asset axes',
        engineVersion: report.engine_version }, mesh, dependencies };
  }

  requireVersioning() {
    if (this.unreal.project.schemaVersion < 4) reject('ASSET_UPGRADE_REQUIRED', 'Local owner must enable asset version coordination');
  }
  versionProposal(projectId, proposalId) {
    this.authorize(projectId, 'read');
    registeredAssetId.parse(proposalId);
    const row = this.versionsAvailable() && this.db.prepare('SELECT * FROM asset_version_proposals WHERE id=?').get(proposalId);
    if (!row) reject('UNKNOWN_PROPOSAL', 'Asset version proposal is unavailable');
    const request = parse(row.request), candidate = parse(row.candidate);
    if (digest({ request, candidate }) !== row.digest || request.proposalId !== row.id || request.assetId !== row.asset_id || candidate.assetId !== row.asset_id
      || candidate.version !== row.version || candidate.lineage?.proposalId !== row.id) reject('ASSET_INTEGRITY', 'Asset proposal fingerprint changed');
    return { proposalId, request, candidate, proposalDigest: row.digest, status: row.status, decidedAt: row.decided_at };
  }
  proposals(projectId) {
    this.authorize(projectId, 'read');
    if (!this.versionsAvailable()) return [];
    return this.db.prepare('SELECT id FROM asset_version_proposals ORDER BY rowid').all().map(row => this.versionProposal(projectId, row.id));
  }
  history(projectId, assetId) {
    this.authorize(projectId, 'read');
    const initial = this.row(assetId);
    if (!initial) return [];
    const active = this.activeVersion(assetId);
    const versions = this.versionsAvailable() ? this.db.prepare('SELECT version FROM asset_versions WHERE asset_id=? ORDER BY version').all(assetId).map(row => row.version) : [];
    return [1, ...versions].map(version => {
      const row = this.row(assetId, version);
      const activation = this.versionsAvailable() && this.db.prepare('SELECT activated_at FROM asset_activations WHERE asset_id=? AND version=?').get(assetId, version);
      return { record: parse(row.record), recordDigest: row.digest, selection: version === active ? 'active' : version < active ? (version === 1 || activation ? 'historical' : 'superseded') : 'approved',
        activatedAt: activation?.activated_at ?? (version === 1 ? parse(row.record).ownerApprovedAt : null), validation: 'historical_record' };
    });
  }
  checkVersionCandidate(request, candidate = null) {
    const state = this.unreal.ready(), approved = this.canon(request.assetId);
    if (state.revision !== request.expectedEditorRevision || approved.revision !== request.expectedBibleRevision
      || this.activeVersion(request.assetId) !== request.expectedActiveVersion) reject('STALE_ASSET', 'Review against current approved asset, Bible and editor revision');
    const parent = this.row(request.assetId, request.expectedActiveVersion);
    if (!parent) reject('STALE_ASSET', 'Version evolution requires a registered parent');
    if (this.packageRegistered(request.package)) reject('ASSET_CONFLICT', 'Distinct package identity already registered');
    const version = this.nextVersion(request.assetId);
    if (candidate) {
      if (candidate.lineage.parentRecordDigest !== parent.digest || candidate.lineage.parentVersion !== parent.version || candidate.package !== request.package
        || candidate.version !== version || candidate.bibleRevision !== approved.revision || candidate.editorRevision !== state.revision) {
        reject('STALE_ASSET', 'Candidate differs from the reviewed version lineage');
      }
      this.verifyRecord(candidate);
    }
    return { state, approved, parent, version };
  }
  versionTransaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = callback(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  persistVersionProposal(request, candidate) {
    this.db.exec(schema);
    this.db.exec(versionSchema);
    this.db.prepare('INSERT INTO asset_version_proposals VALUES (?,?,?,?,?,?,?,NULL)').run(request.proposalId,
      request.assetId, candidate.version, serialize(request), serialize(candidate), digest({ request, candidate }), 'pending');
  }
  // Called inside the editor's publication transaction, together with its
  // state revision and committed operation receipt. No nested transaction.
  commitImportedVersion(review, record, fingerprint) {
    if (record.version === 1) this.db.prepare('INSERT INTO registered_assets VALUES (?,?,?,?,?,?)')
      .run(record.assetId, record.package, record.version, serialize(review.request), serialize(record), fingerprint);
    else this.db.prepare('INSERT INTO asset_versions VALUES (?,?,?,?,?,?)')
      .run(record.assetId, record.version, record.package, review.proposalId, serialize(record), fingerprint);
    const result = this.db.prepare("UPDATE asset_version_proposals SET status='approved',decided_at=? WHERE id=? AND status='pending' AND digest=?")
      .run(record.ownerApprovedAt, review.proposalId, review.proposalDigest);
    if (result.changes !== 1) reject('ASSET_CONFLICT', 'Import proposal decision changed');
  }
  // Preparation may be agent-initiated using the existing proposal grant. It
  // writes only a private immutable review candidate; approval is local-only.
  async proposeVersion(raw, { owner = false } = {}) {
    const request = assetVersionProposal.parse(raw), projectId = this.unreal.project.id;
    this.requireVersioning();
    if (this.memory.readOnly) reject('UNAUTHORIZED', 'Writable authorized memory required');
    this.memory.authorize(this.memory.grant.projectId, !owner);
    this.authorize(projectId, 'read', 'execute', 'write');
    return this.unreal.locked(async () => {
      const prior = this.versionsAvailable() && this.db.prepare('SELECT * FROM asset_version_proposals WHERE id=?').get(request.proposalId);
      if (prior) {
        if (prior.request !== serialize(request)) reject('ID_CONFLICT', 'Proposal ID already used');
        return { ...this.versionProposal(projectId, request.proposalId), replayed: true };
      }
      const { state, approved, parent, version } = this.checkVersionCandidate(request);
      const candidate = await this.inspectPackage(request, state, approved, version,
        { parentVersion: parent.version, parentRecordDigest: parent.digest, proposalId: request.proposalId });
      return this.unreal.grantFence(() => this.memory.transaction(() => {
        this.memory.authorize(this.memory.grant.projectId, !owner);
        this.authorize(projectId, 'read', 'execute', 'write');
        this.checkVersionCandidate(request, candidate);
        return this.versionTransaction(() => {
          this.persistVersionProposal(request, candidate);
          return { ...this.versionProposal(projectId, request.proposalId), replayed: false };
        });
      }));
    });
  }
  // Approval rehashes the exact candidate and all live resource dependencies.
  // No editor package is written here; the registry decision is one SQLite commit.
  decideVersion(raw) {
    const decision = assetVersionDecision.parse(raw), projectId = this.unreal.project.id;
    this.requireVersioning();
    if (this.memory.readOnly) reject('UNAUTHORIZED', 'Local writable owner session required');
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.memory.transaction(() => {
      this.authorize(projectId, 'read', 'write');
      const review = this.versionProposal(projectId, decision.proposalId);
      if (review.candidate.source?.kind === 'local_obj') reject('IMPORT_APPROVAL_REQUIRED', 'Use the dedicated owner import decision workflow');
      if (review.proposalDigest !== decision.proposalDigest) reject('ID_CONFLICT', 'Reviewed proposal digest differs');
      if (review.status !== 'pending') reject('DECISION_EXISTS', 'Asset proposal is already decided');
      if (decision.approve) this.checkVersionCandidate(review.request, review.candidate);
      return this.versionTransaction(() => {
        const decidedAt = new Date().toISOString();
        let recordDigest = null;
        if (decision.approve) {
          const record = { ...review.candidate, ownerApprovedAt: decidedAt, proposalDigest: review.proposalDigest };
          recordDigest = digest(record);
          this.db.prepare('INSERT INTO asset_versions VALUES (?,?,?,?,?,?)').run(record.assetId, record.version,
            record.package, review.proposalId, serialize(record), recordDigest);
        }
        this.db.prepare('UPDATE asset_version_proposals SET status=?,decided_at=? WHERE id=?')
          .run(decision.approve ? 'approved' : 'rejected', decidedAt, review.proposalId);
        return { proposalId: review.proposalId, status: decision.approve ? 'approved' : 'rejected', recordDigest, version: review.candidate.version };
      });
    })));
  }
  activateVersion(raw) {
    const request = assetVersionActivation.parse(raw), projectId = this.unreal.project.id;
    this.requireVersioning();
    if (this.memory.readOnly) reject('UNAUTHORIZED', 'Local writable owner session required');
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.memory.transaction(() => {
      this.authorize(projectId, 'read', 'write');
      const previous = this.versionsAvailable() && this.db.prepare('SELECT * FROM asset_activations WHERE asset_id=? AND version=?').get(request.assetId, request.version);
      if (previous) {
        if (previous.request !== serialize(request)) reject('ID_CONFLICT', 'Activation has already been recorded');
        if (this.activeVersion(request.assetId) !== request.version || this.read(projectId, request.assetId, request.version).recordDigest !== request.recordDigest) {
          reject('STALE_ASSET', 'Previously activated version is no longer current and verified');
        }
        return { assetId: request.assetId, version: request.version, activatedAt: previous.activated_at, replayed: true };
      }
      if (this.memory.db.prepare("SELECT 1 FROM sqlite_master WHERE name='production_external_attempts'").get()
        && this.memory.db.prepare("SELECT 1 FROM production_external_attempts WHERE status='pending'").get()) {
        reject('RECOVERY_REQUIRED', 'Reconcile pending production attempts before activation');
      }
      const state = this.unreal.ready(), approved = this.canon(request.assetId);
      if (state.revision !== request.expectedEditorRevision || approved.revision !== request.expectedBibleRevision
        || request.expectedActiveVersion !== this.activeVersion(request.assetId) || request.version <= request.expectedActiveVersion) {
        reject('STALE_ASSET', 'Activation must follow the reviewed current version and revisions');
      }
      const record = this.read(projectId, request.assetId, request.version), parent = this.row(request.assetId, request.expectedActiveVersion);
      if (record.recordDigest !== request.recordDigest || record.lineage.parentVersion !== request.expectedActiveVersion || record.lineage.parentRecordDigest !== parent?.digest) {
        reject('STALE_ASSET', 'Approved asset version or lineage differs');
      }
      return this.versionTransaction(() => {
        const activatedAt = new Date().toISOString();
        this.db.prepare('INSERT INTO asset_activations VALUES (?,?,?,?)').run(request.assetId, request.version, serialize(request), activatedAt);
        return { assetId: request.assetId, version: request.version, activatedAt, replayed: false };
      });
    })));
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
      if (this.packageRegistered(request.package)) {
        reject('ASSET_CONFLICT', 'Package already belongs to a registered asset');
      }
      const record = await this.inspectPackage(request, state, approved, 1);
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
