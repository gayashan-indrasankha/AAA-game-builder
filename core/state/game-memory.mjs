import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gameBibleSchema, assertStableIds } from '../schemas/game-bible.mjs';
import { UUID } from '../schemas/identity.mjs';
import { confined } from './confined-path.mjs';
import { invalidateForBibleApproval, productionSchema } from './production-journal.mjs';

export class MemoryError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const reject = (code, message) => { throw new MemoryError(code, message); };
const schema = `
  CREATE TABLE project (project_id TEXT PRIMARY KEY);
  CREATE TABLE revisions (revision INTEGER PRIMARY KEY, bible TEXT NOT NULL, proposal_id TEXT UNIQUE,
    reason TEXT NOT NULL, approved_at TEXT NOT NULL);
  CREATE TABLE proposals (id TEXT PRIMARY KEY, expected INTEGER NOT NULL, reason TEXT NOT NULL,
    candidate TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT, approved_revision INTEGER);
`;

function canonicalBible(bible) {
  const validated = gameBibleSchema.parse(bible);
  const serialized = JSON.stringify(validated);
  if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) reject('SIZE_LIMIT', 'Game Bible exceeds the current document size limit');
  return serialized;
}

export function initializeMemory(workspace, bible, { allowProposals = false, allowJobs = false } = {}) {
  if (typeof allowProposals !== 'boolean' || typeof allowJobs !== 'boolean') reject('INVALID_GRANT', 'Grant permissions must be boolean');
  workspace = resolve(workspace);
  if (process.platform === 'win32' && !/^[A-Za-z]:\\/.test(workspace)) reject('INVALID_PROJECT', 'Local project drive required');
  const actual = realpathSync(workspace);
  if ((process.platform === 'win32' ? actual.toLowerCase() : actual) !== (process.platform === 'win32' ? workspace.toLowerCase() : workspace)) {
    reject('INVALID_PROJECT', 'Project workspace must be canonical');
  }
  workspace = actual;
  const serialized = canonicalBible(bible);
  const stateDirectory = confined(workspace, join(workspace, '.aaa-builder'));
  // Explicit local initialization, only in a new directory. Never replace existing memory.
  mkdirSync(stateDirectory);
  const projectId = randomUUID();
  const grantFile = join(stateDirectory, 'grant.json');
  const database = new DatabaseSync(join(stateDirectory, 'memory.sqlite'));
  try {
    database.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
    database.exec(schema);
    database.exec(productionSchema);
    database.prepare('INSERT INTO project VALUES (?)').run(projectId);
    database.prepare('INSERT INTO revisions VALUES (0,?,NULL,?,?)').run(serialized, 'Local initial approval', new Date().toISOString());
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
  finally { database.close(); }
  writeFileSync(grantFile, JSON.stringify({ projectId, workspace, allowProposals, allowJobs, grantRevision: 0 }, null, 2), { flag: 'wx' });
  return { projectId, revision: 0, grantFile };
}

function loadGrant(grantFile) {
  grantFile = resolve(grantFile);
  const workspace = dirname(dirname(grantFile));
  if (process.platform === 'win32' && !/^[A-Za-z]:\\/.test(workspace)) reject('INVALID_GRANT', 'Local project drive required');
  if (grantFile !== join(workspace, '.aaa-builder', 'grant.json')) reject('INVALID_GRANT', 'Expected a local project grant');
  const grant = JSON.parse(readFileSync(confined(workspace, grantFile, true), 'utf8'));
  const keys = grant && Object.keys(grant).sort().join(',');
  if (!grant || !['allowProposals,projectId,workspace', 'allowJobs,allowProposals,projectId,workspace',
    'allowJobs,allowProposals,grantRevision,projectId,workspace'].includes(keys) || !UUID.test(grant.projectId)
      || grant.workspace !== workspace || typeof grant.allowProposals !== 'boolean'
      || (Object.hasOwn(grant, 'allowJobs') && typeof grant.allowJobs !== 'boolean')
      || (Object.hasOwn(grant, 'grantRevision') && (!Number.isSafeInteger(grant.grantRevision) || grant.grantRevision < 0))) reject('INVALID_GRANT', 'Invalid project grant');
  return { ...grant, allowJobs: grant.allowJobs ?? false, grantRevision: grant.grantRevision ?? 0,
    grantFile, database: confined(workspace, join(workspace, '.aaa-builder', 'memory.sqlite'), true) };
}

export class GameMemory {
  constructor(grantFile, { readOnly = false } = {}) {
    this.grant = loadGrant(grantFile);
    this.readOnly = readOnly;
    this.db = new DatabaseSync(this.grant.database, { readOnly });
    this.db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000');
    if (this.db.prepare('SELECT project_id FROM project').get()?.project_id !== this.grant.projectId) {
      this.db.close(); reject('INVALID_GRANT', 'Memory database does not belong to authorized project');
    }
  }

  close() { this.db.close(); }

  authorize(projectId, propose = false) {
    const live = loadGrant(this.grant.grantFile);
    if (live.projectId !== this.grant.projectId || live.allowProposals !== this.grant.allowProposals || live.allowJobs !== this.grant.allowJobs
      || live.grantRevision !== this.grant.grantRevision
      || projectId !== this.grant.projectId || (propose && (this.readOnly || !live.allowProposals))) {
      reject('UNAUTHORIZED', 'Current local grant does not authorize this project action');
    }
  }

  authorizeJobs(projectId) {
    this.authorize(projectId);
    if (this.readOnly || !this.grant.allowJobs) reject('UNAUTHORIZED', 'Local grant does not authorize job operations');
  }

  // Explicit local owner action. Grant changes invalidate open host sessions.
  setJobAuthorization(allowJobs) {
    if (this.readOnly || typeof allowJobs !== 'boolean') reject('UNAUTHORIZED', 'Writable local owner grant change required');
    return this.transaction(() => {
      this.authorize(this.grant.projectId);
      const { projectId, workspace, allowProposals, grantFile, grantRevision } = this.grant;
      if (grantRevision >= Number.MAX_SAFE_INTEGER) reject('INVALID_GRANT', 'Grant revision limit reached');
      const next = { projectId, workspace, allowProposals, allowJobs, grantRevision: grantRevision + 1 };
      const temp = confined(workspace, join(dirname(grantFile), `grant-${randomUUID()}.tmp`));
      writeFileSync(temp, JSON.stringify(next, null, 2), { flag: 'wx' });
      renameSync(temp, grantFile);
      return next;
    });
  }

  current() { return this.db.prepare('SELECT * FROM revisions ORDER BY revision DESC LIMIT 1').get(); }

  transaction(action) {
    try { this.db.exec('BEGIN IMMEDIATE'); } catch { reject('BUSY', 'Project memory is busy'); }
    try { const result = action(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  describe() {
    this.authorize(this.grant.projectId);
    return { projectId: this.grant.projectId, revision: this.current().revision, schemaVersion: 1,
      capabilities: ['read', ...(!this.readOnly && this.grant.allowProposals ? ['propose'] : []), ...(!this.readOnly && this.grant.allowJobs ? ['jobs'] : [])] };
  }

  read(projectId, revision) {
    this.authorize(projectId);
    const row = revision === undefined ? this.current() : this.db.prepare('SELECT * FROM revisions WHERE revision=?').get(revision);
    if (!row) reject('REVISION_NOT_FOUND', 'Game Bible revision not found');
    return { projectId, revision: row.revision, bible: JSON.parse(row.bible) };
  }

  history(projectId) {
    this.authorize(projectId);
    return this.db.prepare('SELECT revision,proposal_id AS proposalId,reason,approved_at AS approvedAt FROM revisions ORDER BY revision').all();
  }

  propose({ projectId, proposalId, expectedRevision, reason, candidate }) {
    this.authorize(projectId, true);
    if (!UUID.test(proposalId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0
      || typeof reason !== 'string' || !reason.trim() || reason.length > 2000) reject('INVALID_ARGUMENT', 'Invalid proposal metadata');
    const serialized = canonicalBible(candidate);
    return this.transaction(() => {
      this.authorize(projectId, true);
      const existing = this.db.prepare('SELECT * FROM proposals WHERE id=?').get(proposalId);
      if (existing) {
        if (existing.expected !== expectedRevision || existing.reason !== reason || existing.candidate !== serialized) {
          reject('ID_CONFLICT', 'Proposal ID already used for different content');
        }
        return { projectId, proposalId, status: existing.status, replayed: true };
      }
      const current = this.current();
      if (current.revision !== expectedRevision) reject('STALE_REVISION', 'Game Bible changed since proposal planning');
      try { assertStableIds(JSON.parse(current.bible), JSON.parse(serialized)); }
      catch { reject('IDENTITY_CHANGE', 'Established entity IDs cannot be removed or reassigned in this workflow'); }
      if (serialized === current.bible) reject('NO_CHANGE', 'Proposal equals approved Game Bible');
      this.db.prepare('INSERT INTO proposals VALUES (?,?,?,?,?, ?,NULL,NULL)')
        .run(proposalId, expectedRevision, reason, serialized, 'pending', new Date().toISOString());
      return { projectId, proposalId, status: 'pending', expectedRevision, replayed: false };
    });
  }

  proposals(projectId) {
    this.authorize(projectId);
    return this.db.prepare(`SELECT id AS proposalId,expected AS expectedRevision,reason,status,
      created_at AS createdAt,approved_revision AS approvedRevision FROM proposals ORDER BY created_at,id`).all();
  }

  proposal(projectId, proposalId) {
    this.authorize(projectId);
    const row = this.db.prepare('SELECT * FROM proposals WHERE id=?').get(proposalId);
    if (!row) reject('PROPOSAL_NOT_FOUND', 'Game Bible proposal not found');
    return { projectId, proposalId, expectedRevision: row.expected, reason: row.reason,
      status: row.status, candidate: JSON.parse(row.candidate) };
  }

  // Local operator decision. This method is deliberately absent from MCP tools.
  decide(proposalId, expectedRevision, accept) {
    this.authorize(this.grant.projectId);
    if (this.readOnly) reject('UNAUTHORIZED', 'Owner decision requires local writable memory');
    if (!UUID.test(proposalId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0
        || typeof accept !== 'boolean') reject('INVALID_ARGUMENT', 'Invalid local decision');
    return this.transaction(() => {
      this.authorize(this.grant.projectId);
      const proposal = this.db.prepare('SELECT * FROM proposals WHERE id=?').get(proposalId);
      if (!proposal) reject('PROPOSAL_NOT_FOUND', 'Game Bible proposal not found');
      if (proposal.status !== 'pending') reject('DECISION_EXISTS', 'Proposal already decided');
      const current = this.current();
      if (expectedRevision !== current.revision || (accept && proposal.expected !== current.revision)) {
        reject('STALE_REVISION', 'Review against the current project revision');
      }
      const timestamp = new Date().toISOString();
      if (accept) {
        const candidate = canonicalBible(JSON.parse(proposal.candidate));
        assertStableIds(JSON.parse(current.bible), JSON.parse(candidate));
        this.db.prepare('INSERT INTO revisions VALUES (?,?,?,?,?)').run(current.revision + 1, candidate, proposalId, proposal.reason, timestamp);
        invalidateForBibleApproval(this.db, JSON.parse(candidate), current.revision + 1);
      }
      const revision = accept ? current.revision + 1 : current.revision;
      this.db.prepare('UPDATE proposals SET status=?,decided_at=?,approved_revision=? WHERE id=?')
        .run(accept ? 'approved' : 'rejected', timestamp, accept ? revision : null, proposalId);
      return { projectId: this.grant.projectId, proposalId, revision, status: accept ? 'approved' : 'rejected' };
    });
  }
}
