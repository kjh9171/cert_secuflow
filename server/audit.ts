// 감사 로그 무결성 체인: SHA-256 해시로 행을 연결해 삭제·삽입·수정 변조를 검출한다.
import { createHash } from 'node:crypto';
import type { AuditLogEntry, AuditVerificationResult } from '../src/shared/types.ts';
import type { PersistedDatabase } from './store.ts';

export function computeAuditHash(entry: Omit<AuditLogEntry, 'hash'>): string {
  const payload = [
    entry.seq,
    entry.ts,
    entry.actorId,
    entry.type,
    entry.detail,
    entry.prevHash,
  ].join('|');
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function verifyAuditChain(rows: ReadonlyArray<AuditLogEntry>): AuditVerificationResult {
  const sorted = [...rows].sort((a, b) => a.seq - a.seq);
  let prev = '0'.repeat(64);
  let expectedSeq = 1;
  for (const row of sorted) {
    // seq 공백·중복은 삭제·삽입 변조이므로 해시와 무관하게 즉시 실패 처리
    if (row.seq !== expectedSeq) {
      return {
        ok: false,
        totalRows: sorted.length,
        brokenAt: row.seq,
        latestHash: prev,
        verifiedAt: new Date().toISOString(),
      };
    }
    expectedSeq += 1;
    if (row.prevHash !== prev) {
      return {
        ok: false,
        totalRows: sorted.length,
        brokenAt: row.seq,
        latestHash: prev,
        verifiedAt: new Date().toISOString(),
      };
    }
    const expected = computeAuditHash({
      seq: row.seq,
      ts: row.ts,
      actorId: row.actorId,
      actorName: row.actorName,
      type: row.type,
      detail: row.detail,
      prevHash: row.prevHash,
    });
    if (expected !== row.hash) {
      return {
        ok: false,
        totalRows: sorted.length,
        brokenAt: row.seq,
        latestHash: prev,
        verifiedAt: new Date().toISOString(),
      };
    }
    prev = row.hash;
  }

  return {
    ok: true,
    totalRows: sorted.length,
    latestHash: prev,
    verifiedAt: new Date().toISOString(),
  };
}

export function appendAuditRow(
  db: PersistedDatabase,
  actorId: string,
  actorName: string,
  type: string,
  detail: string,
  tsOverride?: string
): AuditLogEntry {
  const sorted = [...db.auditLogs].sort((a, b) => a.seq - a.seq);
  const last = sorted[sorted.length - 1];
  const nextSeq = last ? last.seq + 1 : 1;
  const prevHash = last ? last.hash : '0'.repeat(64);
  const ts = tsOverride ?? new Date().toISOString();

  const unsigned: Omit<AuditLogEntry, 'hash'> = {
    seq: nextSeq,
    ts,
    actorId,
    actorName,
    type,
    detail,
    prevHash,
  };
  const entry: AuditLogEntry = {
    ...unsigned,
    hash: computeAuditHash(unsigned),
  };
  db.auditLogs.push(entry);
  return entry;
}
