# sible-miner-multi — sible.network multi-akun

Wrapper untuk `lim.js` (repo [sible-miner](https://github.com/19seniman/sible-miner)) yang menjalankan banyak
akun sekaligus: satu file env per akun, dijalankan berurutan dengan jeda, proxy opsional.

```
┌──────────────────────────────────────────────┐
│  S I B L E   multi-account                   │
│  project  sible.network · lim.js             │
│  author   19Seniman                          │
│  build    v1.0.1                             │
└──────────────────────────────────────────────┘
```

Wrapper ini **tidak menyalin kode lim.js**. Setiap akun dijalankan sebagai proses `lim.js` sendiri dengan
`SIBLE_ENV_FILE` menunjuk file env akun itu — karena `lim.js` membaca variabel tersebut saat modul dimuat
(baris 48). CLI aslinya tetap satu sumber kebenaran.

## 1) Siapkan lim.js

Repo ini hanya berisi wrapper — `lim.js` sengaja **tidak** disalin ke sini (`.gitignore`). Clone
`sible-miner` di sebelah folder ini, atau taruh `lim.js` di sini secara lokal, lalu cek:

```bash
node sible-multi.js list --cli ./lim.js
```

Bisa juga lewat env: `SIBLE_CLI=D:\sible\lim.js` (PowerShell: `$env:SIBLE_CLI="D:\sible\lim.js"`).

## 2) Buat accounts.json

```powershell
Copy-Item accounts.example.json accounts.json
notepad accounts.json
```

```json
{
  "accounts": [
    { "name": "utama", "identifier": "you@mail.com", "password": "secret" },
    { "name": "kedua", "identifier": "kedua@mail.com", "password": "secret2" }
  ]
}
```

Atau tanpa edit JSON:

```powershell
node sible-multi.js add --name utama --identifier you@mail.com --password 'secret'
```

Field opsional per akun: `proxy`, `apiBase`, `token`, `refreshToken`, `note`.

## 3) Login

```bash
node sible-multi.js login
```

Dijalankan satu akun per satu akun. Kalau `identifier` dan `password` sudah ada di `accounts.json`, login
berjalan tanpa pertanyaan; kalau tidak, `lim.js` akan menanyakannya untuk akun itu saja.

Token hasil login (dan hasil refresh) ditulis `lim.js` ke `state/<nama>.env` akun itu sendiri (mode 600),
bukan ke `.env` global.

## 4) Pakai sehari-hari

```bash
node sible-multi.js summary      # profil ringkas semua akun (lim.js me)
node sible-multi.js status       # status slot per akun (diteruskan ke lim.js)
node sible-multi.js claim
node sible-multi.js ad
node sible-multi.js auto
```

Perintah yang bukan milik wrapper diteruskan ke `lim.js` untuk setiap akun: `me`, `status`, `start`,
`claim`, `ad`, `tasks`, `claim-task`, `referral`, `apply-ref`, `get`, `post`, `env`, `logout`.

`edit` dan `setup` sengaja tidak diteruskan karena membuka editor / menulis berkas contoh — jalankan
langsung di `lim.js` untuk satu akun bila perlu.

## Opsi global

| Opsi | Arti |
|---|---|
| `--only acc1,acc2` | batasi ke akun tertentu |
| `--stagger 15` | jeda antar akun dalam detik (default 15) |
| `--dry-run` | diteruskan ke `auto` |
| `--reset` | timpa token tersimpan dengan isi `accounts.json` |
| `--cli <path>` | lokasi `lim.js` |
| `--json` | keluaran JSON untuk `list` |
| `--quiet`, `-q` | sembunyikan banner dan baris jeda |

## Proxy per akun

Butuh paket `undici`:

```bash
npm i undici
```

Isi `"proxy": "http://user:pass@host:port"` pada akun. Wrapper memasang `proxy-preload.cjs` lewat
`NODE_OPTIONS` dan menambal `fetch` agar memakai `ProxyAgent`. Tanpa `undici`, proses akun itu berhenti
dengan pesan jelas, bukan diam-diam lewat IP langsung.

## Catatan

- `accounts.json`, `state/`, dan `.env` sudah di `.gitignore` — kredensial dan token tidak ikut ter-commit.
- Kuota harian `lim.js` (ad/claim/start) dan lock proses **dipisah per akun**: wrapper menulis
  `state/<nama>.state.json` dan `state/<nama>.lock` lewat `SIBLE_STATE_FILE` / `SIBLE_LOCK_FILE`.
  Tanpa ini semua akun berbagi satu kuota dan satu lock karena `lim.js` menurunkannya dari folder `.env`.
- `lim.js` punya jeda internal 4 detik antar request tulis (`SIBLE_MIN_GAP_MS`) dengan jitter ±25%
  (`SIBLE_JITTER_PCT`); stagger 15 detik (±30%) membuat akun tidak saling menimpa ritme.
- IP publik tetap sama bila semua akun jalan dari satu jaringan. Proxy hanya mengubah lapisan itu.
- MIT License.
