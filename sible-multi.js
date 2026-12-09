#!/usr/bin/env node
// sible-multi.js — sible.network (SIBLE) multi-akun.
//
// Pendekatan: satu proses `lim.js` per akun, dengan SIBLE_ENV_FILE menunjuk file env
// masing-masing. lim.js membaca variabel itu saat modul dimuat, jadi CLI aslinya tidak
// perlu diubah dan tetap satu sumber kebenaran.
//
// Perintah wrapper: list, add, login, auto, summary, help.
// Perintah lain (me, status, start, claim, ad, tasks, claim-task, referral, apply-ref,
// get, post, env, logout, about) diteruskan apa adanya ke lim.js untuk setiap akun.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = '1.0.1';

/* ─────────────────────────── argumen ─────────────────────────── */
const argv = process.argv.slice(2);
const cmd = argv[0] || 'help';
const rest = argv.slice(1);
const arg = (k, d = null) => {
  const i = argv.indexOf(k);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const has = (k) => argv.includes(k);
const QUIET = has('--quiet') || has('-q');
const JSONOUT = has('--json');
const DRY = has('--dry-run');
const COLOR = !QUIET && !process.env.NO_COLOR && !!process.stdout.isTTY;

const ESC = (c) => (s) => (COLOR ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const dim = ESC('2'), bold = ESC('1'), cyan = ESC('36'), green = ESC('32'), yellow = ESC('33'), red = ESC('31');

/* ─────────────────────────── banner ─────────────────────────── */
function banner() {
  if (QUIET || !process.stdout.isTTY) return;
  const rows = [
    ['S I B L E', 'multi-account'],
    ['project', 'sible.network · lim.js'],
    ['author', '19Seniman'],
    ['build', `v${VERSION}`],
  ];
  const A = 7;
  const B = Math.max(...rows.map((r) => r[1].length)) + 1;
  const inner = 1 + A + 1 + B;
  const line = (l, r) => dim(l + '─'.repeat(inner) + r);
  const cells = (a, b) => dim('│') + ' ' + bold(a.padEnd(A)) + ' ' + b.padEnd(B) + dim('│');
  const head = `${rows[0][0]}  ${rows[0][1]}`.padEnd(A + 1 + B);

  console.log('');
  console.log(line('┌', '┐'));
  console.log(dim('│') + ' ' + cyan(bold(head)) + dim('│'));
  for (const [a, b] of rows.slice(1)) console.log(cells(a, b));
  console.log(line('└', '┘'));
  console.log('');
}

/* ─────────────────────────── util ─────────────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const jitter = (ms, spread = 0.25) => Math.round(ms * rnd(1 - spread, 1 + spread));
const stamp = () => new Date().toLocaleTimeString('id-ID', { hour12: false });
const die = (m) => { console.error(red('error: ') + m); process.exit(1); };

/* ─────────────────────────── config ─────────────────────────── */
const CONFIG_FILE = path.join(HERE, process.env.ACCOUNTS_FILE || 'accounts.json');
const STATE_DIR = path.join(HERE, process.env.STATE_DIR || 'state');
const STAGGER = Number(arg('--stagger', process.env.SIBLE_STAGGER_SECONDS || 15));
const POLL = Math.max(60, Number(process.env.SIBLE_POLL_SECONDS || 300));
const MAX_ROUNDS = Number(process.env.SIBLE_MAX_ROUNDS || 0);
const FORCE = has('--reset');

function readKv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v !== '') out[m[1]] = v;
  }
  return out;
}

const ORDER = ['SIBLE_IDENTIFIER', 'SIBLE_PASSWORD', 'SIBLE_TOKEN', 'SIBLE_REFRESH_TOKEN', 'SIBLE_API_BASE'];

function writeKv(file, obj) {
  const keys = [...ORDER.filter((k) => obj[k] !== undefined), ...Object.keys(obj).filter((k) => !ORDER.includes(k) && obj[k] !== undefined)];
  const quote = (v) => (/[\s#'"`$]/.test(v) || v === '' ? `"${String(v).replace(/"/g, '\\"')}"` : String(v));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, keys.map((k) => `${k}=${quote(obj[k])}`).join('\n') + '\n', { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {}
}

function loadAccounts() {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code !== 'ENOENT') die(`accounts.json tidak bisa dibaca: ${e.message}`);
  }
  let list = [];
  if (raw) {
    const arr = Array.isArray(raw) ? raw : raw.accounts || [];
    list = arr.map((a, i) => ({
      name: String(a.name || `acc${i + 1}`).replace(/[^A-Za-z0-9._-]/g, '_'),
      identifier: a.identifier || a.email || '',
      password: a.password || '',
      token: a.token || '',
      refreshToken: a.refreshToken || a.refresh_token || '',
      apiBase: a.apiBase || a.api_base || '',
      proxy: a.proxy || '',
      note: a.note || '',
    }));
  }
  const only = arg('--only');
  if (only) {
    const pick = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
    list = list.filter((a) => pick.has(a.name));
  }
  return list;
}

/* ─────────────────────────── state ─────────────────────────── */
const envPath = (name) => path.join(STATE_DIR, `${name}.env`);

function materialize(def) {
  const file = envPath(def.name);
  const existing = readKv(file);
  const next = { ...existing };
  const set = (k, v) => { if (v) next[k] = v; };

  set('SIBLE_IDENTIFIER', def.identifier);
  set('SIBLE_PASSWORD', def.password);
  set('SIBLE_API_BASE', def.apiBase);
  if (def.token || !existing.SIBLE_TOKEN || FORCE) set('SIBLE_TOKEN', def.token);
  if (def.refreshToken || !existing.SIBLE_REFRESH_TOKEN || FORCE) set('SIBLE_REFRESH_TOKEN', def.refreshToken);

  writeKv(file, next);
  return file;
}

/* ─────────────────────────── CLI resolution ─────────────────────────── */
function resolveCli(explicit) {
  const cands = [
    explicit,
    process.env.SIBLE_CLI,
    path.join(HERE, 'lim.js'),
    path.join(HERE, '..', 'sible', 'lim.js'),
    path.join(HERE, '..', 'sible-miner', 'lim.js'),
  ].filter(Boolean);
  for (const c of cands) {
    const p = path.resolve(c);
    if (fs.existsSync(p)) return p;
  }
  die(
    'lim.js tidak ditemukan.\n' +
      '  Taruh lim.js di folder ini, atau set SIBLE_CLI ke path-nya:\n' +
      '    PowerShell: $env:SIBLE_CLI="D:\\sible\\lim.js"\n' +
      '    node sible-multi.js list --cli D:\\sible\\lim.js'
  );
}
const CLI_PATH = resolveCli(arg('--cli'));
const PRELOAD = path.join(HERE, 'proxy-preload.cjs');
const NAME_W = 12;

// Flag wrapper tidak boleh ikut ke lim.js.
const WRAPPER_VALUED = new Set(['--cli', '--only', '--stagger']);
const WRAPPER_BOOL = new Set(['--quiet', '-q', '--json', '--reset']);
function sanitize(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (WRAPPER_VALUED.has(a)) { i++; continue; }
    if (WRAPPER_BOOL.has(a)) continue;
    out.push(a);
  }
  return out;
}

/* ─────────────────────────── runner ─────────────────────────── */
function runAccount(def, args, { inherit = false } = {}) {
  const file = materialize(def);
  const env = { ...process.env, SIBLE_ENV_FILE: file };
  // lim.js menurunkan state/lock dari dirname(ENV_FILE); tanpa override semua akun
  // akan berbagi satu kuota harian + satu lock. Paksa per akun.
  env.SIBLE_STATE_FILE = path.join(STATE_DIR, `${def.name}.state.json`);
  env.SIBLE_LOCK_FILE = path.join(STATE_DIR, `${def.name}.lock`);
  if (def.proxy) {
    env.HTTP_PROXY = def.proxy;
    env.HTTPS_PROXY = def.proxy;
    env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(PRELOAD)}`.trim();
  }
  const child = spawn(process.execPath, [CLI_PATH, ...args], {
    cwd: HERE,
    env,
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });

  if (inherit) return new Promise((res) => child.on('close', (code) => res({ code, out: '' })));

  const label = dim(`[${def.name.padEnd(NAME_W)}]`);
  const stripAnsi = (t) => (!process.stdout.isTTY || process.env.NO_COLOR ? t.replace(/\x1b\[[0-9;]*m/g, '') : t);
  const out = [];
  let buf = '';
  const feed = (stream, sink) => {
    stream.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) {
        const clean = stripAnsi(l);
        out.push(clean);
        if (!QUIET) sink(`${label} ${clean}`);
      }
    });
  };
  feed(child.stdout, (s) => console.log(s));
  feed(child.stderr, (s) => console.error(s));

  return new Promise((res) => {
    child.on('close', (code) => {
      if (buf.trim()) { const clean = stripAnsi(buf); out.push(clean); if (!QUIET) console.log(`${label} ${clean}`); }
      res({ code, out: out.join('\n') });
    });
  });
}

async function forEachAccount(fn, opts = {}) {
  const list = loadAccounts();
  if (!list.length) die('belum ada akun — salin accounts.example.json → accounts.json lalu isi identifier/password');
  const results = [];
  for (let i = 0; i < list.length; i++) {
    const def = list[i];
    if (!QUIET && !JSONOUT) console.log(`\n${dim('──')} ${bold(def.name)}${def.proxy ? dim(' via proxy') : ''}`);
    try { results.push({ name: def.name, ...(await fn(def)) }); }
    catch (e) {
      results.push({ name: def.name, code: 1, out: '', error: e.message });
      if (!QUIET) console.error(`${dim(`[${def.name}]`)} ${red(e.message)}`);
    }
    if (i < list.length - 1 && STAGGER > 0) {
      const wait = jitter(STAGGER * 1000, 0.3);
      if (!QUIET && !JSONOUT) console.log(dim(`   … jeda ${Math.round(wait / 1000)}s`));
      await sleep(wait);
    }
  }
  return results;
}

/* ─────────────────────────── perintah lokal ─────────────────────────── */
function cmdList() {
  const list = loadAccounts();
  if (!list.length) return console.log('belum ada akun di accounts.json');
  const rows = list.map((d) => {
    const kv = readKv(envPath(d.name));
    return {
      name: d.name,
      akun: kv.SIBLE_IDENTIFIER || d.identifier || '-',
      token: kv.SIBLE_TOKEN ? 'ada' : 'belum',
      refresh: kv.SIBLE_REFRESH_TOKEN ? 'ada' : '-',
      proxy: d.proxy ? 'ya' : '-',
      note: d.note || '',
    };
  });
  if (JSONOUT) return console.log(JSON.stringify(rows, null, 2));

  const wName = Math.max(4, ...rows.map((r) => r.name.length));
  const wAkun = Math.max(5, ...rows.map((r) => r.akun.length));
  const pad = (s, w) => s + ' '.repeat(Math.max(0, w - s.length));
  const head = `${pad('AKUN', wName)}  ${pad('IDENTIFIER', wAkun)}  TOKEN  REFRESH  PROXY  CATATAN`;
  console.log(dim('─'.repeat(head.length)));
  console.log(bold(head));
  console.log(dim('─'.repeat(head.length)));
  for (const r of rows) {
    console.log(`${pad(r.name, wName)}  ${pad(r.akun, wAkun)}  ${pad(r.token, 5)}  ${pad(r.refresh, 7)}  ${pad(r.proxy, 5)}  ${r.note}`);
  }
  console.log(dim('─'.repeat(head.length)));
  console.log(dim(`${rows.length} akun · CLI ${path.basename(CLI_PATH)} · state di ${path.basename(STATE_DIR)}/`));
}

function cmdAdd() {
  const name = arg('--name');
  if (!name) die('pemakaian: node sible-multi.js add --name akun1 --identifier you@mail.com --password ... [--proxy ...]');
  const clean = String(name).replace(/[^A-Za-z0-9._-]/g, '_');
  let cfg = { accounts: [] };
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  if (!Array.isArray(cfg.accounts)) cfg.accounts = [];

  const patch = {
    name: clean,
    identifier: arg('--identifier', '') || arg('--email', ''),
    password: arg('--password', ''),
    token: arg('--token', ''),
    refreshToken: arg('--refresh-token', ''),
    proxy: arg('--proxy', ''),
    note: arg('--note', ''),
  };

  const found = cfg.accounts.find((a) => a.name === clean);
  if (found) {
    for (const [k, v] of Object.entries(patch)) if (v) found[k] = v;
    console.log(`akun ${clean} diperbarui`);
  } else {
    cfg.accounts.push(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== '')));
    console.log(`akun ${clean} ditambahkan (${cfg.accounts.length} total)`);
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch {}
}

async function cmdLogin() {
  // lim.js login bisa meminta kredensial kalau env kosong → biarkan interaktif.
  const fwd = ['login'];
  if (has('--debug')) fwd.push('--debug');
  await forEachAccount((def) => runAccount(def, fwd, { inherit: true }));
  console.log(dim('\nselesai. cek dengan: node sible-multi.js list'));
}

async function cmdSummary() {
  const res = await forEachAccount((def) => runAccount(def, ['me']));
  const ok = res.filter((r) => r.code === 0).length;
  if (!QUIET) console.log(dim(`\n${ok}/${res.length} akun berhasil`));
  if (res.some((r) => r.code !== 0)) process.exitCode = 1;
}

async function cmdAuto() {
  const list = loadAccounts();
  if (!list.length) die('belum ada akun');
  const passArgs = ['auto', '--once'];
  if (DRY) passArgs.push('--dry-run');
  if (has('--json')) passArgs.push('--json');

  console.log(dim(`auto · poll ${POLL}s · stagger ${STAGGER}s · ${MAX_ROUNDS ? MAX_ROUNDS + ' putaran' : 'tanpa batas'} · Ctrl+C stop`));
  let round = 0;
  for (;;) {
    round += 1;
    if (MAX_ROUNDS && round > MAX_ROUNDS) { console.log(dim(`batas ${MAX_ROUNDS} putaran — selesai`)); break; }
    if (!QUIET) console.log(dim(`\n— putaran ${round} · ${stamp()} —`));
    for (let i = 0; i < list.length; i++) {
      const def = list[i];
      try { await runAccount(def, passArgs); }
      catch (e) { console.error(`${dim(`[${def.name}]`)} ${red(e.message)}`); }
      if (i < list.length - 1 && STAGGER > 0) await sleep(jitter(STAGGER * 1000, 0.3));
    }
    if (MAX_ROUNDS && round >= MAX_ROUNDS) break;
    const wait = jitter(POLL * 1000, 0.2);
    if (!QUIET) console.log(dim(`   … putaran berikutnya dalam ${Math.round(wait / 1000)}s`));
    await sleep(wait);
  }
}

function help() {
  console.log(`sible-multi.js — sible.network multi-akun (wrapper untuk lim.js)

  node sible-multi.js list                     daftar akun, token, refresh, proxy
  node sible-multi.js add --name a --identifier you@mail.com --password ... [--proxy ...]
  node sible-multi.js login                    login tiap akun (interaktif bila env kosong)
  node sible-multi.js summary                  ringkasan profil semua akun (lim.js me)
  node sible-multi.js auto [--dry-run]         auto tiap akun satu putaran, berulang

Perintah lain diteruskan ke lim.js untuk setiap akun:
  me, status, start, claim, ad, tasks, claim-task, referral, apply-ref, get, post,
  env, logout, about, version
  (edit dan setup tidak diteruskan karena membuka editor/berkas)

Opsi global
  --only a,b        batasi ke akun tertentu
  --stagger 15      jeda antar akun (detik, default 15)
  --dry-run         diteruskan ke auto
  --reset           timpa token tersimpan dengan isi accounts.json
  --cli <path>      lokasi lim.js (atau env SIBLE_CLI)
  --json            keluaran JSON untuk list
  --quiet, -q       sembunyikan banner dan baris jeda

File
  accounts.json       daftar akun: [{ name, identifier, password, proxy? }]
  state/<nama>.env    env per akun (mode 600) — token disimpan lim.js di sini
  lim.js              CLI asli; taruh di folder ini atau set SIBLE_CLI`);
}

/* ─────────────────────────── main ─────────────────────────── */
banner();
const LOCAL = ['list', 'add', 'login', 'summary', 'auto'];
try {
  if (cmd === 'list') cmdList();
  else if (cmd === 'add') cmdAdd();
  else if (cmd === 'login') await cmdLogin();
  else if (cmd === 'summary') await cmdSummary();
  else if (cmd === 'auto') await cmdAuto();
  else if (cmd === 'help' || has('--help')) help();
  else if (['edit', 'setup'].includes(cmd)) {
    die(`${cmd} tidak diteruskan ke multi-akun — jalankan langsung di lim.js untuk satu akun:\n  SIBLE_ENV_FILE=state/<nama>.env node lim.js ${cmd}`);
  } else {
    const fwd = sanitize([cmd, ...rest]);
    const res = await forEachAccount((def) => runAccount(def, fwd));
    if (res.some((r) => r.code !== 0)) process.exitCode = 1;
  }
} catch (e) {
  console.error(red('error: '), e.message);
  process.exit(1);
}
