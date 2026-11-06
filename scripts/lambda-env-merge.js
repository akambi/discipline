#!/usr/bin/env node
'use strict';

// Ajoute ou modifie des variables d'environnement d'une Lambda SANS écraser
// les autres (`aws lambda update-function-configuration --environment`
// remplace l'ensemble des variables). N'affiche jamais les valeurs.
//
// Usage :
//   node scripts/lambda-env-merge.js <function-name> KEY=VALUE [KEY=VALUE...]
//   node scripts/lambda-env-merge.js <function-name> --unset KEY [--unset KEY...]

const { execFileSync } = require('child_process');
const fs   = require('fs');
const os   = require('os');
const path = require('path');

const REGION = process.env.AWS_REGION || 'us-east-1';

function aws(args) {
  return execFileSync('aws', [...args, '--region', REGION, '--output', 'json'], { encoding: 'utf8' });
}

function main() {
  const [fn, ...rest] = process.argv.slice(2);
  if (!fn || rest.length === 0) {
    console.error('Usage: node scripts/lambda-env-merge.js <function-name> KEY=VALUE [...] [--unset KEY]');
    process.exit(1);
  }

  const set = {};
  const unset = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--unset') { unset.push(rest[++i]); continue; }
    const eq = rest[i].indexOf('=');
    if (eq <= 0) { console.error(`Argument invalide : ${rest[i].split('=')[0]}`); process.exit(1); }
    set[rest[i].slice(0, eq)] = rest[i].slice(eq + 1);
  }

  const current = JSON.parse(aws(['lambda', 'get-function-configuration', '--function-name', fn]));
  const vars = { ...(current.Environment?.Variables || {}) };
  for (const [k, v] of Object.entries(set)) vars[k] = v;
  for (const k of unset) delete vars[k];

  // Fichier temporaire (mode 600) plutôt qu'argument : les valeurs
  // n'apparaissent ni dans `ps` ni dans l'historique du shell.
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-env-')), 'env.json');
  fs.writeFileSync(tmp, JSON.stringify({ Variables: vars }), { mode: 0o600 });
  try {
    aws(['lambda', 'update-function-configuration', '--function-name', fn, '--environment', `file://${tmp}`]);
    execFileSync('aws', ['lambda', 'wait', 'function-updated', '--function-name', fn, '--region', REGION]);
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }

  console.log(`${fn} : variables ${Object.keys(vars).sort().join(', ')}`);
  console.log(`  modifiées : ${Object.keys(set).join(', ') || '—'} ; supprimées : ${unset.join(', ') || '—'}`);
}

main();
