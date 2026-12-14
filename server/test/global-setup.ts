import { execSync } from 'node:child_process';

// Tests need a PostgreSQL database. Default: local "adicca_test".
export default function setup() {
  process.env.TEST_DATABASE_URL ??= 'postgresql://postgres@127.0.0.1:5432/adicca_test';
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL } });
}
