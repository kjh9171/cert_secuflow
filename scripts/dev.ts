// 로컬 개발 전용 진입점: .env.local → .env 순서로 환경변수를 로드한 뒤 서버를 기동한다.
// - 이미 설정된(셸·테스트·Vercel) 환경변수는 절대 덮어쓰지 않는다.
// - Vite와 동일하게 .env.local이 .env보다 우선한다(먼저 로드된 값이 유지됨).
// - 테스트(`tsx --test`)와 운영(`api/[...path].ts`)은 이 파일을 사용하지 않는다.
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';

const envFile = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
config({ path: envFile('.env.local'), quiet: true });
config({ path: envFile('.env'), quiet: true });

await import('../server.ts');
