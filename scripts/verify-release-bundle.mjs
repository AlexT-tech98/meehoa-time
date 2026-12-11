import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  let portal = 'employee';
  let dir = 'dist_static';
  let allowCname = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--portal' && argv[i + 1]) {
      portal = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--dir' && argv[i + 1]) {
      dir = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--allow-cname') {
      allowCname = true;
    }
  }
  if (portal !== 'employee' && portal !== 'manager') {
    throw new Error(`Unsupported --portal value: ${portal}`);
  }
  return { portal, dir: path.resolve(process.cwd(), dir), allowCname };
}

const { portal, dir, allowCname } = parseArgs(process.argv.slice(2));

if (!fs.existsSync(path.join(dir, 'index.html'))) {
  throw new Error(`Missing index.html in ${dir}`);
}
for (const asset of ['manifest.webmanifest', 'favicon.svg']) {
  if (!fs.existsSync(path.join(dir, asset))) {
    throw new Error(`Missing ${asset} in ${dir}`);
  }
}
if (!allowCname && fs.existsSync(path.join(dir, 'CNAME'))) {
  throw new Error(`Unexpected CNAME in Worker bundle directory ${dir}`);
}

const metaPath = path.join(dir, 'release-meta.json');
if (!fs.existsSync(metaPath)) {
  throw new Error(`Missing release-meta.json in ${dir}`);
}
const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
if (meta.portal !== portal) {
  throw new Error(`Expected release-meta.json portal="${portal}", got "${meta.portal}"`);
}

const assetsDir = path.join(dir, 'assets');
const jsFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')) : [];
if (jsFiles.length === 0) {
  throw new Error(`No JS assets found in ${assetsDir}`);
}

const expectedReturn = portal === 'employee' ? '!0' : '!1';
const expectedUrl = process.env.VITE_SUPABASE_URL ? new URL(process.env.VITE_SUPABASE_URL).host : '.supabase.co';
let matchedSupabase = false;
let matchedPortalFlag = false;

for (const file of jsFiles) {
  const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
  if (content.includes('in import.meta')) {
    throw new Error(`Found unsupported "in import.meta" pattern in ${file}`);
  }
  if (content.includes('mock-acceptance-store') || content.includes('MOCK_EMP1_ID')) {
    throw new Error(`Found forbidden mock store symbol in ${file}`);
  }
  if (content.includes(expectedUrl)) {
    matchedSupabase = true;
  }
  const flagMatch = content.match(/function [a-zA-Z0-9_$]+\(\)\{return(![01])\}var [a-zA-Z0-9_$]+=null;/);
  if (flagMatch) {
    if (flagMatch[1] !== expectedReturn) {
      throw new Error(`Portal flag mismatch in ${file}: expected ${expectedReturn}, got ${flagMatch[1]}`);
    }
    matchedPortalFlag = true;
  }
}

if (!matchedSupabase) {
  throw new Error(`Bundle is missing configured Supabase host (${expectedUrl})`);
}
if (!matchedPortalFlag) {
  throw new Error('Could not verify compiled isEmployeePortalMode() return value in bundle');
}

console.log(
  JSON.stringify(
    {
      verified: true,
      portal,
      expectedReturn,
      supabaseHostMatched: expectedUrl,
      jsFiles,
      releaseMeta: meta,
    },
    null,
    2,
  ),
);
