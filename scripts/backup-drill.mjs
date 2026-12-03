#!/usr/bin/env node
/**
 * Neon `secuflow_state` 백업/복구 훈련 스크립트 (실제 DB에 직접 실행하지 말고 훈련 환경에서 사용)
 *
 * 사용법:
 *   DATABASE_URL="postgresql://..." node scripts/backup-drill.mjs --backup  ./backup-2026-12-03.json
 *   DATABASE_URL="postgresql://..." node scripts/backup-drill.mjs --verify  ./backup-2026-12-03.json
 *   DATABASE_URL="postgresql://..." node scripts/backup-drill.mjs --restore ./backup-2026-12-03.json --force
 *
 * - --backup <path> : 원격 상태(data, version)를 읽어 JSON 파일로 저장하고 sha256 해시를 함께 기록한다.
 * - --verify  <path>: 백업 파일의 해시를 재계산해 파일 무결성과 원격 상태 일치 여부를 확인한다.
 * - --restore <path>: 해시 검증 후 원격 상태를 덮어쓴다. 반드시 `--force` 플래그가 필요하다.
 * - `--force` 없이 --restore 를 실행하면 사용자 확인 없이 DB를 변경하지 않고 중단한다.
 *
 * ⚠️ 주의: 실제 운영 DB를 건드리기 전에 반드시 승인을 받고, 최신 백업을 별도로 확보할 것.
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';

// ── 공통 유틸 ──────────────────────────────────────────────────────────────

/** DATABASE_URL 환경변수를 읽고, 없으면 명확한 한글 오류를 던진다. */
function requireDatabaseUrl() {
  const url = process.env.DATABASE_URL ?? '';
  if (!url) throw new Error('DATABASE_URL 환경변수가 필요합니다.');
  return url;
}

/** 객체를 결정적인 JSON 문자열로 직렬화한다(해시 계산 기준을 고정하기 위함). */
function canonicalJson(value) {
  return JSON.stringify(value);
}

/** 주어진 값의 SHA-256 해시(16진수)를 계산한다. */
function sha256(value) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** 해시 계산 대상이 되는 백업 본문(해시 필드는 제외)을 만든다. */
function backupBody(data, version, exportedAt) {
  return {
    schema: 'secuflow_state',
    id: 'default',
    exportedAt,
    version: Number(version),
    data,
  };
}

/** 명령행 인자를 파싱한다. 사용법: --backup|--verify|--restore <path> [--force] */
function parseArgs(argv) {
  let mode = null;
  let filePath = null;
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') {
      force = true;
    } else if (arg === '--backup' || arg === '--verify' || arg === '--restore') {
      if (mode) throw new Error('모드는 하나만 지정할 수 있습니다.');
      mode = arg.slice(2);
      filePath = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`알 수 없는 인자: ${arg}`);
    }
  }
  if (!mode || !filePath) {
    throw new Error('사용법: backup-drill.mjs --backup|--verify|--restore <path> [--force]');
  }
  return { mode, filePath, force };
}

/** 원격 Neon DB에서 'default' 행의 data/version을 읽는다. */
async function readRemote(sql) {
  const rows = await sql`SELECT data, version FROM secuflow_state WHERE id = 'default'`;
  if (!rows || rows.length === 0) throw new Error("secuflow_state에 id='default' 행이 없습니다.");
  const raw = rows[0].data;
  return { data: typeof raw === 'string' ? JSON.parse(raw) : raw, version: Number(rows[0].version) };
}

/** 백업 파일을 읽고 파싱한다. */
async function readBackup(filePath) {
  const backup = JSON.parse(await readFile(filePath, 'utf8'));
  if (!backup || !backup.data || !backup.sha256) {
    throw new Error('올바른 백업 파일이 아닙니다. (data 또는 sha256 누락)');
  }
  return backup;
}

/** 백업 파일의 sha256을 재계산해 변조 여부를 검증한다. */
function verifyChecksum(backup) {
  const expected = backup.sha256;
  const actual = sha256(backupBody(backup.data, backup.version, backup.exportedAt));
  if (expected !== actual) {
    throw new Error(`sha256 불일치: 파일=${expected} 재계산=${actual}`);
  }
}

// ── 모드별 실행 ────────────────────────────────────────────────────────────

/** --backup: 원격 상태를 JSON 파일로 저장한다. */
async function runBackup(sql, filePath) {
  const { data, version } = await readRemote(sql);
  const exportedAt = new Date().toISOString();
  const body = backupBody(data, version, exportedAt);
  const backup = { ...body, sha256: sha256(body) };
  await writeFile(filePath, `${canonicalJson(backup)}\n`, 'utf8');
  console.log(`백업 완료: ${filePath} (version=${version}, sha256=${backup.sha256})`);
}

/** --verify: 백업 해시와 원격 상태 해시를 비교한다. */
async function runVerify(sql, filePath) {
  const backup = await readBackup(filePath);
  verifyChecksum(backup);
  const remote = await readRemote(sql);
  const remoteHash = sha256(backupBody(remote.data, remote.version, backup.exportedAt));
  if (remoteHash !== backup.sha256) {
    console.error(`검증 실패: 원격 상태가 백업과 다릅니다. (remote=${remoteHash}, backup=${backup.sha256})`);
    process.exitCode = 1;
    return;
  }
  console.log(`검증 성공: 원격 상태와 백업 해시가 일치합니다. (sha256=${backup.sha256})`);
}

/** --restore: 해시 검증 후 원격 상태를 덮어쓴다. --force 가 없으면 거부한다. */
async function runRestore(sql, filePath, force) {
  const backup = await readBackup(filePath);
  verifyChecksum(backup);
  if (!force) {
    throw new Error('복구에는 --force 플래그가 필요합니다. 사용자 확인 없이 DB를 변경하지 않습니다.');
  }
  const current = await readRemote(sql);
  if (current.version > backup.version) {
    console.warn(`경고: 현재 버전(${current.version})이 백업 버전(${backup.version})보다 최신입니다. 계속 진행합니다.`);
  }
  const res = await sql`UPDATE secuflow_state
    SET data = ${canonicalJson(backup.data)}::jsonb, version = ${backup.version}, updated_at = now()
    WHERE id = 'default'
    RETURNING version`;
  if (!res || res.length === 0) throw new Error("복구 대상 행(id='default')을 찾지 못했습니다.");
  console.log(`복구 완료: version=${res[0].version}, sha256=${backup.sha256}`);
}

// ── 진입점 ────────────────────────────────────────────────────────────────

async function main() {
  const { mode, filePath, force } = parseArgs(process.argv.slice(2));
  const sql = neon(requireDatabaseUrl());
  if (mode === 'backup') return runBackup(sql, filePath);
  if (mode === 'verify') return runVerify(sql, filePath);
  if (mode === 'restore') return runRestore(sql, filePath, force);
  throw new Error(`지원하지 않는 모드: ${mode}`);
}

main().catch((err) => {
  console.error(`[backup-drill] 실패: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
