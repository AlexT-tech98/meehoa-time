import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  let portal = 'employee';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--portal' && argv[i + 1]) {
      portal = argv[i + 1];
      i += 1;
    }
  }
  if (portal !== 'employee' && portal !== 'manager') {
    throw new Error(`Unsupported --portal value: ${portal}`);
  }
  return { portal };
}

function readGitInfo(repoRoot) {
  const fullEnvSha = process.env.GITHUB_SHA || '';
  const envSha = fullEnvSha.slice(0, 7);
  const envRef = process.env.GITHUB_REF_NAME || '';
  try {
    const gitCommit =
      fullEnvSha || execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
    const gitSha =
      envSha || execSync('git rev-parse --short HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
    const branch = envRef || execSync('git branch --show-current', { cwd: repoRoot, encoding: 'utf8' }).trim();
    return { gitSha, gitCommit, branch };
  } catch {
    return { gitSha: envSha || 'unknown', gitCommit: fullEnvSha || 'unknown', branch: envRef || 'unknown' };
  }
}

const { portal } = parseArgs(process.argv.slice(2));
const repoRoot = process.cwd();
const outDir = path.join(repoRoot, 'dist_static');

const buildEnv = { ...process.env };
if (portal === 'employee') {
  buildEnv.VITE_PORTAL_MODE = 'employee';
} else {
  delete buildEnv.VITE_PORTAL_MODE;
}

const viteBin = path.join(repoRoot, 'node_modules', '.bin', 'vite');
execFileSync(viteBin, ['build', '--config', 'vite.static.config.ts'], {
  cwd: repoRoot,
  env: buildEnv,
  stdio: 'inherit',
});

for (const asset of ['manifest.webmanifest', 'favicon.svg']) {
  const src = path.join(repoRoot, 'public', asset);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, asset));
  }
}

if (process.env.VITE_NOINDEX === '1') {
  fs.writeFileSync(path.join(outDir, '_headers'), '/*\n  X-Robots-Tag: noindex, nofollow\n', 'utf8');
}

const { gitSha, gitCommit, branch } = readGitInfo(repoRoot);
const releaseMeta = {
  portal,
  releaseStandard: portal === 'employee' ? 'cloudflare-worker-employee-portal' : 'cloudflare-worker-manager-portal',
  workerConfig:
    portal === 'employee'
      ? 'workers/employee-portal/wrangler.json'
      : 'workers/manager-portal/wrangler.json',
  branch,
  gitSha,
  gitCommit,
  builtAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(outDir, 'release-meta.json'), JSON.stringify(releaseMeta, null, 2) + '\n', 'utf8');

console.log(`Built ${portal} release bundle into dist_static (gitSha=${gitSha}, branch=${branch})`);
