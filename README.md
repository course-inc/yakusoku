# yakusoku

TACHYON Field のキャンセル料徴収を、TACHYON のアカウントで使うための小さなアプリです。
[courseboard](https://github.com/quantum-box/courseboard) のキャンセル料機能と認証を、
ゴルフ固有の部分を外して切り出しました。

## 構成

| 場所 | 内容 |
| --- | --- |
| `src/` | Rust + axum の API。認証、`/v1/me`、Field キャンセル料 API への中継 |
| `ui/` | React + Vite の画面。ログイン、テナント選択、キャンセル料の一覧・作成・詳細 |

### 認証

1. 画面は Cognito public client（client secret なし）に `USER_PASSWORD_AUTH` でログインし、
   access token を受け取ります。期限が近づくと refresh token で更新します。
2. API は `OIDC_ISSUER_URL` の discovery と JWKS で access token を検証します
   （`src/auth.rs`、courseboard と同じ実装）。署名・`iss`・`aud`/`client_id`・`exp`・`nbf`・`iat`
   を確認し、Cognito の ID token は拒否します。
3. 検証を通った bearer をそのまま Field に渡します。権限判断は Field 側
   （`field:ListCancellationFees` / `field:ManageCancellationFees`）で行うため、
   yakusoku はサービス用の token を持ちません。

### キャンセル料

Field の専用 API `/v1/cancellation-fees` を使います。請求書の作成、Stripe の支払いリンク発行、
SMS・メール送付、入金の反映はすべて Field が行います。

| 画面の操作 | Field API |
| --- | --- |
| 一覧（状態で絞り込み） | `GET /v1/cancellation-fees` |
| 新規作成（SMS / メールで支払いリンクを送付） | `POST /v1/cancellation-fees` |
| 詳細 | `GET /v1/cancellation-fees/{id}` |
| SMS / メールを再送 | `POST /v1/cancellation-fees/{id}/send` |
| 支払い済みにする（現金・振込） | `POST /v1/cancellation-fees/{id}/fulfill` |
| 取り消す | `POST /v1/cancellation-fees/{id}/void` |

API の `/field-api/*` はこれらのパスだけを中継し、それ以外（`/v1/invoices` など）は 404 を返します。
作成時の `idempotencyKey` はフォームごとに 1 つなので、応答が返らず押し直しても二重請求になりません。

## ローカルで動かす

1. 設定ファイルを作る

   ```bash
   cp .env.example .env
   ```

   ```bash
   cp ui/.env.example ui/.env.local
   ```

2. `.env` の `EXPECTED_AUDIENCE` と `ui/.env.local` の `VITE_COGNITO_CLIENT_ID` に、
   同じ Cognito public client id を入れる（courseboard の browser client を使い回せます）

3. API を起動する（:8080）

   ```bash
   cargo run
   ```

4. 画面を起動する（:5173、`/v1` と `/field-api` は :8080 に転送されます）

   ```bash
   npm --prefix ui install && npm --prefix ui run dev
   ```

5. http://localhost:5173 を開き、TACHYON のアカウントでログインする

### 本番相当の配信

`npm --prefix ui run build` で `ui/dist` を作ると、API が `/` で画面も配信します。

### テスト

```bash
cargo test
```

```bash
npm --prefix ui test
```

## デプロイ（Tachyon Cloud Apps）

`tachyon.yaml` で course 社テナント（`tn_01m71hyn06c1mpz8y22ywn8qq3`）に 2 つのアプリを置いています。
main に push すると、変更があった方のアプリだけが再ビルドされます。

| アプリ | 種類 | URL |
| --- | --- | --- |
| `yakusoku` | Cloudflare Worker（画面） | https://yakusoku.txcloud.app |
| `yakusoku-api` | Lambda（API） | https://yakusoku-api.txcloud.app |

manifest を変えたときの反映方法:

```bash
tachyon manifest apply -f tachyon.yaml --profile admin --tenant-id tn_01m71hyn06c1mpz8y22ywn8qq3
```
