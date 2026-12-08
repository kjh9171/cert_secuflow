// 운영 데이터의 데모(예시) 데이터를 정리하는 스크립트.
// 안전 장치: 기본은 미리보기(dry-run)이며, 실제 반영은 `--apply`를 명시해야 한다.
// 반영 전 현재 상태를 JSON 파일로 백업하고, 버전 낙관적 잠금으로 동시 변경을 감지한다.
//
// 사용:
//   npx tsx scripts/cleanup-demo-data.ts            # 미리보기
//   npx tsx scripts/cleanup-demo-data.ts --apply    # 실제 반영(백업 후 저장)
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { appendAuditRow } from '../server/audit.ts';
import { deleteDesignPartner } from '../server/repositories.ts';
import { stripDemoData } from '../server/seed.ts';
import { loadLatest, saveIfUnchanged } from '../server/state-sync.ts';
import type { PersistedDatabase } from '../server/store.ts';

const apply = process.argv.includes('--apply');

function summarize(db: PersistedDatabase): Record<string, number> {
  return {
    assets: db.assets.length,
    shadowIts: db.shadowIts.length,
    vulnerabilities: db.vulnerabilities.length,
    offboardings: db.offboardings.length,
    opsReports: db.opsReports.length,
    periodRecords: db.periodRecords.length,
    soaControls: db.soaControls.length,
    complianceItems: db.complianceItems.length,
    designPartners: db.designPartners.length,
    departments: db.departments.length,
    members: db.members.length,
    auditLogs: db.auditLogs.length,
  };
}

async function main(): Promise<void> {
  const latest = await loadLatest();
  if (!latest) {
    console.log('[cleanup] 원격 상태가 없습니다. 종료합니다.');
    return;
  }
  const { db, version } = latest;
  console.log(`[cleanup] 현재 상태 v${version}`);
  console.log('[cleanup] 정리 전:', JSON.stringify(summarize(db)));

  if (!apply) {
    console.log('[cleanup] 미리보기 모드입니다. 실제 반영하려면 --apply 를 붙여 실행하세요.');
    return;
  }

  // 1) 원격 상태 백업(복구용). 민감정보가 있으므로 저장소 밖 임시 경로에 둔다.
  const backupDir = process.env.SECUFLOW_DATA_DIR ?? process.env.TMPDIR ?? '/tmp';
  const backupPath = path.join(
    backupDir,
    `secuflow-state-v${version}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  );
  fs.writeFileSync(backupPath, JSON.stringify(db, null, 2));
  console.log(`[cleanup] 백업 저장: ${backupPath}`);

  // 2) Prisma CRM 원장의 설계 파트너(데모)도 함께 정리한다.
  for (const partner of db.designPartners) {
    try {
      await deleteDesignPartner(partner.id);
    } catch (err) {
      console.warn(`[cleanup] 설계 파트너 ${partner.id} 삭제 실패(계속):`, err);
    }
  }

  // 3) 데모 컬렉션 제거(멤버·감사 로그·카탈로그는 보존).
  stripDemoData(db);
  const owner = db.members.find((m) => m.rbacRole === 'OWNER') ?? db.members[0];
  appendAuditRow(
    db,
    owner?.id ?? 'SYSTEM',
    owner ? `${owner.name} (${owner.dept})` : '운영 정리',
    '데모데이터정리',
    '운영 전환: 예시 자산·취약점·SoA·파트너 등 데모 데이터를 제거'
  );

  // 4) 읽어 온 버전과 같을 때만 저장(동시 변경 시 실패).
  const saved = await saveIfUnchanged(db, version);
  if (!saved) {
    console.error('[cleanup] 다른 요청이 먼저 상태를 변경했습니다. 다시 실행하세요(백업은 유지됨).');
    process.exit(1);
  }
  console.log('[cleanup] 완료. 정리 후:', JSON.stringify(summarize(db)));
}

main().catch((err: unknown) => {
  console.error('[cleanup] 실패:', err);
  process.exit(1);
});
