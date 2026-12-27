import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { BridgeError } from './phase0-project.mjs';
import { dependencyFile } from './asset-registry.mjs';
import { confined } from './confined-path.mjs';
import { changedResources, equalInventory, inventory } from './unreal-inventory.mjs';
import { readObj, verifyObjSnapshot, writeObjSnapshot } from './obj-source.mjs';
import { importApproval, importGeometryReport, importPackage, importProposal, importRejection, meshPackage, meshReport } from '../schemas/asset-registry.mjs';
import { schemaVersion } from './production-journal.mjs';

const reject = (code, message) => { throw new BridgeError(code, message); };
const json = JSON.stringify, parse = JSON.parse;
const digest = value => createHash('sha256').update(json(value)).digest('hex');
const fileFor = packageName => 'Content/' + packageName.slice(6) + '.uasset';
const settings = Object.freeze({ profile: 'ue59-legacy-obj-v1', factory: 'FbxFactory', importAsSkeletal: false, importMaterials: false,
  importTextures: false, importAnimations: false, combineMeshes: true, autoGenerateCollision: false, generateLightmapUVs: false,
  importLODs: false, buildNanite: false, convertScene: false, convertSceneUnit: false, forceFrontXAxis: false, scale: 1,
  translation: [0, 0, 0], rotation: [0, 0, 0], units: 'centimeters', axes: 'obj-x-minus-y-z' });
const same = (a, b) => json(a) === json(b);

export class AssetImporter {
  constructor(registry) {
    this.registry = registry;
    this.unreal = registry.unreal;
    this.memory = registry.memory;
    this.db = registry.db;
  }

  authorize(projectId, write = false, proposing = false) {
    if (this.unreal.project.schemaVersion < 5 || schemaVersion(this.memory.db) !== 5) reject('ASSET_UPGRADE_REQUIRED', 'Local owner must enable both import coordination journals');
    if (write && this.memory.readOnly) reject('UNAUTHORIZED', 'Writable same-root owner memory required');
    this.memory.authorize(this.memory.grant.projectId, proposing);
    this.registry.authorize(projectId, 'read', ...(write ? ['execute', 'write'] : []));
  }

  inspectSource(projectId, sourcePath, materialPackage) {
    this.authorize(projectId);
    meshPackage.parse(materialPackage);
    return this.unreal.lockedSync(() => {
      const state = this.unreal.ready();
      const material = dependencyFile(this.unreal.project, materialPackage);
      if (parse(state.inventory)[fileFor(materialPackage)] !== material.digest) reject('ASSET_INTEGRITY', 'Material is outside the authorized baseline');
      return { source: readObj(this.unreal.project.workspace, sourcePath).source, materialPackage, materialDigest: material.digest,
        editorRevision: state.revision, bibleRevision: this.memory.current().revision };
    });
  }

  requireNoProductionAttempt() {
    if (this.memory.db.prepare("SELECT 1 FROM sqlite_master WHERE name='production_external_attempts'").get()
      && this.memory.db.prepare("SELECT 1 FROM production_external_attempts WHERE status='pending'").get()) {
      reject('RECOVERY_REQUIRED', 'Reconcile pending production attempts before import');
    }
  }

  // Verify identity/revision against the journal. Inventory equality is checked
  // separately before staging and before/after publication by the editor bridge.
  contract(request, state) {
    this.requireNoProductionAttempt();
    const approved = this.registry.canon(request.assetId), initial = this.registry.row(request.assetId);
    const active = initial ? this.registry.activeVersion(request.assetId) : 0;
    const version = initial ? this.registry.nextVersion(request.assetId) : 1;
    if (state.revision !== request.expectedEditorRevision || approved.revision !== request.expectedBibleRevision
      || active !== request.expectedActiveVersion || version !== request.version) reject('STALE_ASSET', 'Asset, Bible, editor or intended version changed');
    const packageName = importPackage(request.assetId, version), baseline = parse(state.inventory);
    const target = fileFor(packageName), stem = target.slice(0, -7).toLowerCase();
    if (this.registry.packageRegistered(packageName) || Object.keys(baseline).some(name => name.toLowerCase().startsWith(stem + '.'))) {
      reject('ASSET_CONFLICT', 'Destination package or sidecar already exists');
    }
    const material = dependencyFile(this.unreal.project, request.materialPackage);
    if (material.digest !== request.materialDigest || baseline[fileFor(request.materialPackage)] !== material.digest) reject('ASSET_INTEGRITY', 'Reviewed material dependency changed');
    const source = readObj(this.unreal.project.workspace, request.source.path);
    if (!same(source.source, request.source)) reject('SOURCE_CHANGED', 'Source bytes or geometry differ from the proposal');
    const parent = active ? this.registry.row(request.assetId, active) : null;
    if (active && !parent) reject('STALE_ASSET', 'Approved parent version is unavailable');
    return { approved, packageName, target, material, source, parent };
  }

  verifyCandidateReport(request, packageName, report, reopened = false) {
    const mesh = reopened ? meshReport.parse(report) : importGeometryReport.parse(report), expected = request.source.geometry;
    const materialObject = request.materialPackage + '.' + basename(request.materialPackage);
    if (mesh.package !== packageName || mesh.object !== packageName + '.' + basename(packageName)
      || mesh.vertices !== expected.vertices || mesh.triangles !== expected.triangles || mesh.lods !== 1
      || !same(mesh.materials, [materialObject]) || ['min', 'max'].some(key => mesh.bounds[key].some((value, axis) => Math.abs(value - expected.bounds[key][axis]) > 0.001))) {
      reject('ASSET_VALIDATION', 'Imported geometry, bounds, object or material differs from approved source contract');
    }
    if (reopened) {
      const physical = mesh.dependencies.filter(dep => dep.class !== 'EngineScriptModule');
      if (physical.length !== 2 || !physical.some(dep => dep.class === 'StaticMesh' && dep.package === packageName)
        || !physical.some(dep => dep.class === 'Material' && dep.package === request.materialPackage)) {
        reject('ASSET_VALIDATION', 'Imported dependency closure exceeds approved mesh and material');
      }
    }
    return mesh;
  }

  verifyLease(operationId, signal) {
    signal?.throwIfAborted();
    const lease = this.db.prepare('SELECT * FROM operation_leases WHERE operation_id=?').get(operationId);
    if (!lease || lease.owner_id !== this.unreal.ownerId || lease.expires_at <= Date.now() || lease.cancellation_requested) {
      reject('RECOVERY_REQUIRED', 'Import attempt ownership, cancellation or deadline changed');
    }
  }

  async propose(raw, { owner = false, signal } = {}) {
    const request = importProposal.parse(raw), projectId = this.unreal.project.id;
    this.authorize(projectId, true, !owner);
    const operation = { kind: 'obj_import_review', projectId, operationId: request.proposalId, expectedRevision: request.expectedEditorRevision, proposal: request };
    return this.unreal.locked(async () => {
      const prior = this.db.prepare('SELECT * FROM operations WHERE id=?').get(request.proposalId);
      if (prior) {
        if (prior.request !== json(operation)) reject('ID_CONFLICT', 'Operation ID already used');
        if (prior.status === 'reviewed') return { ...this.registry.versionProposal(projectId, request.proposalId), replayed: true };
        reject(prior.status === 'failed' ? 'TERMINAL_OPERATION' : 'RECOVERY_REQUIRED', 'Import review requires a new ID after reconciliation');
      }
      if (this.registry.versionsAvailable() && this.db.prepare('SELECT 1 FROM asset_version_proposals WHERE id=?').get(request.proposalId)) reject('ID_CONFLICT', 'Proposal ID already used');
      const state = this.unreal.ready(), baseline = parse(state.inventory), contract = this.contract(request, state);
      signal?.throwIfAborted();
      const directory = this.unreal.begin(operation, state);
      const controller = new AbortController(), abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      this.unreal.active.set(request.proposalId, controller);
      const poll = setInterval(() => {
        try { this.authorize(projectId, true, !owner); } catch { controller.abort(); }
      }, 250);
      try {
        if (signal?.aborted) abort();
        writeObjSnapshot(join(directory, 'source.obj'), contract.source.bytes);
        const stage = await this.unreal.stage(state, directory);
        const sourceDirectory = confined(stage, join(stage, 'SourceAssets'));
        mkdirSync(sourceDirectory);
        const stagedSourcePath = 'SourceAssets/' + basename(contract.packageName) + '.obj';
        writeObjSnapshot(confined(stage, join(stage, stagedSourcePath)), verifyObjSnapshot(this.unreal.project.workspace, request.proposalId, request.source));
        const first = await this.unreal.invoke(stage, directory, 'import', { operation_id: request.proposalId, action: 'import_obj',
          changes: [], level_ids: [], asset_package: contract.packageName, material_package: request.materialPackage, source_digest: request.source.digest }, controller.signal, true);
        if (first.importReports?.length !== 1) reject('ASSET_VALIDATION', 'Expected one imported package report');
        const expected = this.verifyCandidateReport(request, contract.packageName, first.importReports[0]);
        this.authorize(projectId, true, !owner);
        this.verifyLease(request.proposalId, controller.signal);
        if (!same(readObj(this.unreal.project.workspace, request.source.path).source, request.source)) reject('SOURCE_CHANGED', 'Source changed during staged import');
        const after = inventory(stage, this.unreal.project.descriptor);
        if (!same(changedResources(baseline, after), [contract.target]) || !after[contract.target]) reject('ASSET_VALIDATION', 'Import changed resources outside the unique package');
        const reopened = await this.unreal.invoke(stage, directory, 'reopen', { operation_id: request.proposalId, action: 'inspect_import',
          changes: [], level_ids: [], asset_packages: [contract.packageName] }, controller.signal, true);
        if (reopened.meshReports?.length !== 1) reject('ASSET_VALIDATION', 'Expected one reopened package report');
        const verified = this.verifyCandidateReport(request, contract.packageName, reopened.meshReports[0], true);
        const { dependencies: reportedDependencies, ...geometry } = verified;
        if (!same(expected, geometry)
          || !equalInventory(after, inventory(stage, this.unreal.project.descriptor))) reject('ASSET_VALIDATION', 'Saved import differs on independent reopen');
        const { triangles, ...mesh } = verified;
        const dependencies = reportedDependencies.map(dep => ({ ...dep, resource: dep.class === 'EngineScriptModule' ? null
          : dependencyFile({ ...this.unreal.project, workspace: stage }, dep.package) }));
        const candidate = { schemaVersion: 2, projectId, memoryProjectId: this.memory.grant.projectId,
          assetId: request.assetId, version: request.version, package: contract.packageName, type: 'static_mesh', canon: contract.approved.asset,
          bibleRevision: contract.approved.revision,
          editorRevision: state.revision, lineage: { parentVersion: request.expectedActiveVersion, parentRecordDigest: contract.parent?.digest ?? null, proposalId: request.proposalId },
          proposedAt: new Date().toISOString(), operationId: request.proposalId, source: { kind: 'local_obj', ...request.source },
          settings: { ...settings, engineVersion: reopened.engine_version }, mesh, dependencies, importGeometry: { triangles, vertices: mesh.vertices, bounds: mesh.bounds } };
        return this.unreal.grantFence(() => this.memory.transaction(() => {
          this.authorize(projectId, true, !owner);
          this.verifyLease(request.proposalId, controller.signal);
          this.contract(request, this.unreal.state());
          verifyObjSnapshot(this.unreal.project.workspace, request.proposalId, request.source);
          if (readObj(stage, stagedSourcePath).source.digest !== request.source.digest || !equalInventory(baseline, this.unreal.observe())
            || !equalInventory(after, inventory(stage, this.unreal.project.descriptor))) reject('SOURCE_CHANGED', 'Source or stage changed before review');
          this.verifyLease(request.proposalId, controller.signal);
          return this.registry.versionTransaction(() => {
            this.registry.persistVersionProposal(request, candidate);
            const review = this.registry.versionProposal(projectId, request.proposalId);
            this.db.prepare("UPDATE operations SET status='reviewed',after_inventory=?,after_levels=?,evidence=?,result=?,pid=NULL WHERE id=?")
              .run(json(after), state.levels, json({ proposalDigest: review.proposalDigest, mesh, triangles, resources: [{ name: contract.target, before: null, after: after[contract.target] }] }),
                json({ projectId, operationId: request.proposalId, revision: state.revision, status: 'reviewed', proposalDigest: review.proposalDigest }), request.proposalId);
            return { ...review, replayed: false };
          });
        }));
      } catch (error) {
        this.unreal.fail(request.proposalId, baseline);
        if (error instanceof BridgeError) throw error;
        reject('OPERATION_FAILED', 'Staged OBJ review failed; inspect durable operation evidence');
      } finally { clearInterval(poll); signal?.removeEventListener('abort', abort); this.unreal.active.delete(request.proposalId); }
    });
  }

  reviewForDecision(decision) {
    const review = this.registry.versionProposal(this.unreal.project.id, decision.proposalId);
    if (review.proposalDigest !== decision.proposalDigest) reject('ID_CONFLICT', 'Reviewed proposal digest differs');
    if (review.candidate.source?.kind !== 'local_obj') reject('INVALID_PROPOSAL', 'Expected an OBJ import proposal');
    if (review.status !== 'pending') reject('DECISION_EXISTS', 'Import proposal already decided');
    return review;
  }

  approve(raw) {
    const decision = importApproval.parse(raw), projectId = this.unreal.project.id;
    this.authorize(projectId, true);
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.memory.transaction(() => {
      this.authorize(projectId, true);
      const prior = this.db.prepare('SELECT request,status FROM operations WHERE id=?').get(decision.operationId);
      const operation = { kind: 'obj_import_publish', projectId, operationId: decision.operationId, proposalId: decision.proposalId, proposalDigest: decision.proposalDigest };
      if (prior) {
        const previous = parse(prior.request);
        if (!same(previous, { ...operation, expectedRevision: previous.expectedRevision })) reject('ID_CONFLICT', 'Operation ID already used');
        const receipt = this.unreal.replay(decision.operationId, previous);
        const review = this.registry.versionProposal(projectId, decision.proposalId);
        const row = this.registry.row(review.candidate.assetId, review.candidate.version);
        if (review.status !== 'approved' || review.proposalDigest !== decision.proposalDigest || !row || parse(row.record).publicationOperationId !== decision.operationId
          || row.digest !== receipt.assetImport?.recordDigest) reject('ASSET_INTEGRITY', 'Committed import registry linkage is unavailable');
        return receipt;
      }
      const review = this.reviewForDecision(decision), request = importProposal.parse(review.request), candidate = review.candidate;
      operation.expectedRevision = request.expectedEditorRevision;
      const state = this.unreal.ready(), baseline = parse(state.inventory), contract = this.contract(request, state);
      const staged = this.db.prepare('SELECT * FROM operations WHERE id=?').get(review.proposalId);
      if (staged?.status !== 'reviewed' || !same(parse(staged.request).proposal, request) || parse(staged.evidence).proposalDigest !== review.proposalDigest
        || staged.expected !== state.revision || staged.before_inventory !== state.inventory || staged.before_levels !== state.levels) {
        reject('STALE_ASSET', 'Verified import review baseline changed');
      }
      const after = parse(staged.after_inventory), stage = confined(this.unreal.project.workspace, join(this.unreal.directory(review.proposalId), 'stage'));
      const checkStage = () => {
        verifyObjSnapshot(this.unreal.project.workspace, review.proposalId, request.source);
        if (readObj(stage, 'SourceAssets/' + basename(contract.packageName) + '.obj').source.digest !== request.source.digest
          || !equalInventory(after, inventory(stage, this.unreal.project.descriptor)) || !same(changedResources(baseline, after), [contract.target]) || !after[contract.target]) {
          reject('ASSET_INTEGRITY', 'Reviewed staged import or source snapshot differs');
        }
      if (candidate.projectId !== projectId || candidate.memoryProjectId !== this.memory.grant.projectId || candidate.package !== contract.packageName
        || candidate.version !== request.version || candidate.lineage.parentRecordDigest !== (contract.parent?.digest ?? null)
          || !same(candidate.canon, contract.approved.asset) || candidate.dependencies.some(dep => dep.resource &&
            !same(dep.resource, dependencyFile({ ...this.unreal.project, workspace: stage }, dep.package)))) reject('STALE_ASSET', 'Reviewed candidate lineage or package fingerprints differ');
      };
      checkStage();
      const directory = this.unreal.begin(operation, state);
      mkdirSync(join(directory, 'before'));
      const record = { ...candidate, ownerApprovedAt: new Date().toISOString(), proposalDigest: review.proposalDigest,
        publicationOperationId: decision.operationId, publishedEditorRevision: state.revision + 1 };
      const recordDigest = digest(record);
      const evidence = { engineVersion: candidate.settings.engineVersion, levels: [], resources: [{ name: contract.target, before: null, after: after[contract.target] }],
        assetImport: { proposalId: review.proposalId, proposalDigest: review.proposalDigest, assetId: request.assetId, version: request.version,
          recordDigest, sourceDigest: request.source.digest, mesh: candidate.mesh, geometry: candidate.importGeometry } };
      try {
        const fence = () => {
          this.authorize(projectId, true);
          checkStage();
          this.contract(request, this.unreal.state());
          this.reviewForDecision(decision);
          this.verifyLease(decision.operationId);
        };
        return this.unreal.publish(operation, state, stage, after, parse(state.levels), evidence, ['read', 'write', 'execute'], fence,
          () => {
            this.authorize(projectId, true);
            this.contract(request, this.unreal.state());
            verifyObjSnapshot(this.unreal.project.workspace, review.proposalId, request.source);
            this.verifyLease(decision.operationId);
            this.registry.commitImportedVersion(review, record, recordDigest);
          });
      } catch (error) {
        this.unreal.fail(decision.operationId, baseline);
        if (error instanceof BridgeError) throw error;
        reject('RECOVERY_REQUIRED', 'Import publication interrupted; reconcile the editor journal');
      }
    })));
  }

  reject(raw) {
    const decision = importRejection.parse(raw), projectId = this.unreal.project.id;
    this.authorize(projectId, true);
    return this.unreal.lockedSync(() => this.unreal.grantFence(() => this.memory.transaction(() => {
      this.authorize(projectId, true);
      if (this.unreal.pending()) reject('RECOVERY_REQUIRED', 'Reconcile pending editor work before rejecting');
      const review = this.reviewForDecision(decision);
      return this.registry.versionTransaction(() => {
        this.db.prepare("UPDATE asset_version_proposals SET status='rejected',decided_at=? WHERE id=? AND status='pending'").run(new Date().toISOString(), review.proposalId);
        return { proposalId: review.proposalId, status: 'rejected' };
      });
    })));
  }
}
