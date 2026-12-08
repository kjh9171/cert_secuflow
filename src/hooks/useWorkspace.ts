// 워크스페이스 스냅샷과 로딩·오류 상태를 App에서 분리한 훅.
// 인증 훅(useAuthForm)과 화면들이 같은 상태에 접근하도록 setter까지 그대로 노출한다.
import { useCallback, useState } from 'react';
import { fetchWorkspace } from '../lib/api';
import type { WorkspaceSnapshot } from '../shared/types';

export function useWorkspace() {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // P1~P5 화면 공통: 서버 상태 재조회 후 워크스페이스 동기화
  const refreshWorkspace = useCallback(async () => {
    setWorkspace(await fetchWorkspace());
  }, []);

  return {
    workspace,
    setWorkspace,
    loading,
    loadError,
    setLoadError,
    refreshWorkspace,
  };
}
